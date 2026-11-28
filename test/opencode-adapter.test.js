import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { startOpenCodeAdapter } from '../src/adapters/opencode.mjs';

async function fixture(t, { input = { command: 'pwd' }, failReply = false } = {}) {
  const calls = [];
  let pending = true;
  const permission = {
    id: 'per_1', sessionID: 'ses_1', action: 'shell', resources: ['pwd'],
    source: { type: 'tool', messageID: 'msg_1', callID: 'call_1' }
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET' && req.url === '/api/permission/request') {
      res.end(JSON.stringify({ location: {}, data: pending ? [permission] : [] }));
      return;
    }
    if (req.method === 'GET' && req.url === '/api/session/ses_1/message/msg_1') {
      res.end(JSON.stringify({ data: {
        id: 'msg_1', type: 'assistant', time: { created: 1 }, agent: 'build', model: {},
        content: [{ type: 'tool', id: 'call_1', name: 'bash', state: { status: 'running', input, structured: {}, content: [] }, time: { created: 1 } }]
      } }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/session/ses_1/permission/per_1/reply') {
      if (failReply) { res.statusCode = 500; res.end(JSON.stringify({ error: 'unknown' })); return; }
      pending = false;
      res.statusCode = 204;
      res.end();
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => { server.close(); await once(server, 'close'); };
  t.after(close);
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, calls, close };
}

test('missing OpenCode is reported as not installed, then later failures remain visible', async t => {
  const states = [];
  const absent = startOpenCodeAdapter({
    baseUrl: 'http://127.0.0.1:59999',
    onState: value => states.push(value),
    requestApproval: async () => ({ decision: 'return' })
  });
  t.after(() => absent.stop());
  await absent.poll();
  assert.equal(states.at(-1).state, 'not_installed');

  const { baseUrl, close } = await fixture(t);
  const runtimeStates = [];
  const adapter = startOpenCodeAdapter({
    baseUrl,
    onState: value => runtimeStates.push(value),
    requestApproval: async () => ({ decision: 'return' })
  });
  t.after(() => adapter.stop());
  await adapter.poll();
  assert.equal(runtimeStates.at(-1).state, 'ready');
  await close();
  await adapter.poll();
  assert.equal(runtimeStates.at(-1).state, 'degraded');
});

test('OpenCode allow submits once with the exact tool input bound to the request', async t => {
  const { baseUrl, calls } = await fixture(t);
  let approval;
  const states = [];
  const adapter = startOpenCodeAdapter({
    baseUrl,
    onState: value => states.push(value),
    requestApproval: value => new Promise(resolve => { approval = { value, resolve }; })
  });
  t.after(() => adapter.stop());
  await adapter.poll();
  for (let i = 0; i < 20 && !approval; i++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(approval, 'permission should be registered');
  assert.equal(approval.value.harness, 'opencode');
  assert.equal(approval.value.sessionId, 'ses_1');
  assert.equal(approval.value.callId, 'call_1');
  assert.deepEqual(approval.value.operation, { command: 'pwd' });
  approval.resolve({ decision: 'allow' });
  await adapter.idle();
  const reply = calls.find(call => call.method === 'POST');
  assert.equal(reply.url, '/api/session/ses_1/permission/per_1/reply');
  assert.deepEqual(reply.body, { reply: 'once' });
  assert.equal(states.at(-1).state, 'ready');
});

test('OpenCode deny submits reject and never retries an uncertain reply', async t => {
  const denied = await fixture(t);
  let deny;
  const adapter = startOpenCodeAdapter({
    baseUrl: denied.baseUrl,
    requestApproval: () => new Promise(resolve => { deny = resolve; })
  });
  t.after(() => adapter.stop());
  await adapter.poll();
  for (let i = 0; i < 20 && !deny; i++) await new Promise(resolve => setImmediate(resolve));
  deny({ decision: 'deny' });
  await adapter.idle();
  assert.deepEqual(denied.calls.find(call => call.method === 'POST').body.reply, 'reject');

  const failed = await fixture(t, { failReply: true });
  let resolveFailed;
  const states = [];
  const failing = startOpenCodeAdapter({
    baseUrl: failed.baseUrl,
    onState: value => states.push(value),
    requestApproval: () => new Promise(resolve => { resolveFailed = resolve; })
  });
  t.after(() => failing.stop());
  await failing.poll();
  for (let i = 0; i < 20 && !resolveFailed; i++) await new Promise(resolve => setImmediate(resolve));
  resolveFailed({ decision: 'allow' });
  await failing.idle();
  await failing.poll();
  await failing.idle();
  assert.equal(failed.calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(states.at(-1).state, 'degraded');
  assert.match(states.at(-1).message, /未知/);
});

test('OpenCode missing tool input is registered as not allowable and return is not posted', async t => {
  const { baseUrl, calls } = await fixture(t, { input: null });
  let approval;
  const adapter = startOpenCodeAdapter({
    baseUrl,
    requestApproval: value => new Promise(resolve => { approval = { value, resolve }; })
  });
  t.after(() => adapter.stop());
  await adapter.poll();
  for (let i = 0; i < 20 && !approval; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(approval.value.operation, '');
  approval.resolve({ decision: 'return' });
  await adapter.idle();
  assert.equal(calls.some(call => call.method === 'POST'), false);
});
