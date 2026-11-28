import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../dsh-package/index.mjs';
import { readLive } from '../dsh-package/channel.mjs';
import { ApprovalBroker, startPipeServer } from '../src/broker.js';

test('DSH allows only the matching full operation and falls back without a decision', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dsh-adapter-'));
  await mkdir(path.join(dir, 'DaozaiAgentApprovals'));
  const secret = randomBytes(24).toString('hex');
  const endpoint = `\\\\.\\pipe\\daozai-agent-approvals-dsh-test-${randomBytes(12).toString('hex')}`;
  const mac = (...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
  const broker = new ApprovalBroker({ onDecision: (request, reply) => {
    request._transport.write(JSON.stringify({ type: 'decision', requestId: request.id, reply, proof: mac('server', request._transport.agentIdentity.key, request.id) }) + '\n');
  } });
  const server = await startPipeServer({ endpoint, secret, onRegister: ({ request, transport }) => broker.register({ ...request, transport }) });
  await writeFile(path.join(dir, 'DaozaiAgentApprovals', 'live.json'), JSON.stringify({ endpoint, secret }));
  const old = process.env.LOCALAPPDATA;
  t.after(() => {
    if (old === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = old;
    server.closeClients();
    server.close();
    server.unref();
  });
  process.env.LOCALAPPDATA = dir;
  assert.ok(await readLive(), 'live.json should be accepted');
  const handlers = new Map();
  const ctx = { on: (name, fn) => handlers.set(name, fn) };
  apply(ctx);
  handlers.get('tool/call')({ type: 'tool/call', session: { id: 's1' }, callId: 'c1', tool: 'shell', data: { arguments: { cmd: 'pwd' } } });
  const req = { agent: { session: { id: 's1', header: { cwd: 'C:\\work' } } }, callId: 'c1', toolName: 'shell' };
  let nextCalls = 0;
  const waiting = handlers.get('approval/request')(req, async () => { nextCalls++; return 'unavailable'; });
  await new Promise(resolve => setTimeout(resolve, 100));
  const request = broker.pending()[0];
  assert.equal(request.canAllow, true);
  broker.resolve(request.id, { decision: 'allow', operationHash: request.operationHash });
  assert.equal(await waiting, 'allowed-once');
  const fallback = handlers.get('approval/request')({ ...req, callId: 'missing' }, async () => { nextCalls++; return 'unavailable'; });
  await new Promise(resolve => setTimeout(resolve, 100));
  broker.resolve(broker.pending()[0].id, { decision: 'deny' });
  assert.equal(await fallback, 'rejected');
  assert.equal(nextCalls, 0);
});
