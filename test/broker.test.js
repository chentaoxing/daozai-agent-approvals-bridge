import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import net from 'node:net';
import { ApprovalBroker, startPipeServer } from '../src/broker.js';

test('one request accepts only one resolution', () => {
  const broker = new ApprovalBroker({ now: () => 1000 });
  const request = broker.register({ harness: 'codex', sessionId: 's', callId: 'c', tool: 'shell', operation: { cmd: 'pwd' }, ttlMs: 5000 });
  assert.equal(broker.resolve(request.id, { decision: 'deny' }), true);
  assert.equal(broker.resolve(request.id, { decision: 'allow' }), false);
});

test('expired request cannot be allowed', () => {
  let now = 1000;
  const broker = new ApprovalBroker({ now: () => now });
  const request = broker.register({ harness: 'codex', sessionId: 's', callId: 'c', tool: 'shell', operation: { cmd: 'pwd' }, ttlMs: 100 });
  now = 1200;
  assert.equal(broker.resolve(request.id, { decision: 'allow' }), false);
});

test('allow requires complete operation and matching hash', () => {
  const broker = new ApprovalBroker();
  const incomplete = broker.register({ harness: 'codex', sessionId: 's', callId: 'c', tool: 'shell', operation: '', ttlMs: 5000 });
  assert.equal(incomplete.canAllow, false);
  assert.equal(broker.resolve(incomplete.id, { decision: 'allow' }), false);
  const complete = broker.register({ harness: 'codex', sessionId: 's', callId: 'c', tool: 'shell', operation: { cmd: 'pwd' }, ttlMs: 5000 });
  assert.equal(broker.resolve(complete.id, { decision: 'allow', operationHash: 'wrong' }), false);
  assert.equal(broker.resolve(complete.id, { decision: 'allow', operationHash: complete.operationHash }), true);
});

test('pipe authenticates HMAC before registration', async () => {
  const secret = randomBytes(24).toString('hex');
  const endpoint = `\\\\.\\pipe\\daozai-test-${randomBytes(12).toString('hex')}`;
  const broker = new ApprovalBroker();
  let registrations = 0;
  const server = await startPipeServer({
    endpoint,
    secret,
    onRegister: ({ request }) => {
      registrations++;
      return broker.register(request);
    }
  });
  const mac = (...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
  async function connect(valid) {
    return new Promise((resolve, reject) => {
      const socket = net.connect(endpoint);
      let data = '';
      socket.setEncoding('utf8');
      socket.on('connect', () => {
        const key = randomBytes(24).toString('hex');
        socket.write(JSON.stringify({ key, provider: 'codex', kind: 'register', proof: valid ? mac('client', key, 'codex', 'register') : 'bad' }) + '\n');
        if (valid) socket.write(JSON.stringify({ type: 'register', request: { harness: 'codex', sessionId: 's', callId: 'c', tool: 'shell', operation: { cmd: 'pwd' } } }) + '\n');
      });
      socket.on('data', chunk => { data += chunk; });
      socket.on('close', () => resolve(data));
      socket.on('error', reject);
      setTimeout(() => { socket.destroy(); }, 800);
    });
  }
  const valid = await connect(true);
  const invalid = await connect(false);
  const zcode = await new Promise((resolve, reject) => {
    const socket = net.connect(endpoint);
    let data = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      const key = randomBytes(24).toString('hex');
      socket.write(JSON.stringify({ key, provider: 'zcode', kind: 'register', proof: mac('client', key, 'zcode', 'register') }) + '\n');
      socket.write(JSON.stringify({ type: 'register', request: { harness: 'zcode', sessionId: 's', callId: 'z', tool: 'Bash', operation: { command: 'pwd' } } }) + '\n');
    });
    socket.on('data', chunk => { data += chunk; });
    socket.on('close', () => resolve(data));
    socket.on('error', reject);
    setTimeout(() => socket.destroy(), 500);
  });
  const qoder = await new Promise((resolve, reject) => {
    const socket = net.connect(endpoint);
    let data = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => {
      const key = randomBytes(24).toString('hex');
      socket.write(JSON.stringify({ key, provider: 'qoder', kind: 'register', proof: mac('client', key, 'qoder', 'register') }) + '\n');
      socket.write(JSON.stringify({ type: 'register', request: { harness: 'qoder', sessionId: 's', callId: 'q', tool: 'Bash', operation: { command: 'pwd' } } }) + '\n');
    });
    socket.on('data', chunk => { data += chunk; });
    socket.on('close', () => resolve(data));
    socket.on('error', reject);
    setTimeout(() => socket.destroy(), 500);
  });
  await new Promise(resolve => server.close(resolve));
  assert.match(valid, /registered/);
  assert.doesNotMatch(invalid, /registered/);
  assert.match(zcode, /"sourceLabel":"ZCode"/);
  assert.match(qoder, /"sourceLabel":"Qoder CN"/);
  assert.equal(registrations, 3);
});
