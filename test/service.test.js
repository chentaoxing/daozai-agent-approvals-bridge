import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ApprovalRuntime } from '../src/service.js';
import { resolvePaths } from '../src/paths.js';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'approval-runtime-'));
  const paths = resolvePaths({ env: { LOCALAPPDATA: root, APPDATA: root } });
  const runtime = new ApprovalRuntime({ paths, logger: { log() {}, warn() {} } });
  await runtime.start();
  t.after(() => runtime.stop());
  return { paths, runtime };
}

function fakeTransport() {
  const lines = [];
  return {
    lines,
    agentIdentity: { key: 'a'.repeat(48) },
    destroyed: false,
    write(line) { lines.push(JSON.parse(line)); return true; }
  };
}

async function writeOutbox(paths, items, ackSeq = 0) {
  await mkdir(path.dirname(paths.pluginRecordPath), { recursive: true });
  await writeFile(paths.pluginRecordPath, JSON.stringify({ storage: {
    ackSeq, approvalOutbox: { seq: items.at(-1)?.seq || ackSeq, items }
  } }), 'utf8');
}

test('outbox submits a decision and records a result without deleting the item', async t => {
  const { paths, runtime } = await fixture(t);
  const transport = fakeTransport();
  const request = runtime.broker.register({
    harness: 'dsh', sessionId: 's', callId: 'c', tool: 'shell',
    operation: { cmd: 'pwd' }, transport, canReply: false
  });
  await writeOutbox(paths, [{ seq: 1, id: 'd1', requestId: request.id, decision: 'allow', operationHash: request.operationHash, text: '' }]);
  await runtime.pollOutbox();
  const record = JSON.parse(await readFile(paths.pluginRecordPath, 'utf8'));
  const snapshot = JSON.parse(await readFile(paths.snapshotPath, 'utf8'));
  assert.equal(record.storage.approvalOutbox.items.length, 1);
  assert.equal(snapshot.results[0].state, 'submitted');
  assert.equal(transport.lines[0].reply.decision, 'allow');
});

test('Harness completion events are merged into the bridge snapshot', async t => {
  const { paths, runtime } = await fixture(t);
  await writeFile(paths.eventPath, JSON.stringify({
    id: 'stop-1', harness: 'codex', sourceLabel: 'Codex', kind: 'completion', title: 'Codex 任务完成',
    body: '测试完成', createdAt: Date.now(), expiresAt: Date.now() + 60000
  }) + '\n', 'utf8');
  await runtime.persistSnapshot();
  const snapshot = JSON.parse(await readFile(paths.snapshotPath, 'utf8'));
  assert.equal(snapshot.events.length, 1);
  assert.equal(snapshot.events[0].sourceLabel, 'Codex');
});

test('completion events expire from snapshots without blocking approvals', async t => {
  const { paths, runtime } = await fixture(t);
  await writeFile(paths.eventPath, JSON.stringify({
    id: 'old', kind: 'completion', title: 'Codex 任务完成',
    body: '测试完成', createdAt: Date.now(), expiresAt: Date.now() - 1
  }) + '\n', 'utf8');
  await runtime.persistSnapshot();
  const snapshot = JSON.parse(await readFile(paths.snapshotPath, 'utf8'));
  assert.deepEqual(snapshot.events, []);
});

test('closed transport records unknown and is not retried automatically', async t => {
  const { paths, runtime } = await fixture(t);
  const transport = fakeTransport();
  const request = runtime.broker.register({
    harness: 'dsh', sessionId: 's', callId: 'c', tool: 'shell', operation: 'pwd', transport
  });
  transport.destroyed = true;
  await writeOutbox(paths, [{ seq: 1, id: 'd1', requestId: request.id, decision: 'deny', operationHash: request.operationHash, text: '' }]);
  await runtime.pollOutbox();
  await runtime.pollOutbox();
  const snapshot = JSON.parse(await readFile(paths.snapshotPath, 'utf8'));
  assert.equal(snapshot.results.length, 1);
  assert.equal(snapshot.results[0].state, 'unknown');
});
