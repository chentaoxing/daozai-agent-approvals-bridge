import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ApprovalStore, atomicWriteJson } from '../src/store.js';

test('atomic write leaves valid JSON', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'approval-store-'));
  const file = path.join(dir, 'state.json');
  await atomicWriteJson(file, { ok: true });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { ok: true });
});

test('outbox reader ignores acknowledged and malformed items', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'approval-outbox-'));
  const file = path.join(dir, 'local-test.json');
  await writeFile(file, JSON.stringify({ storage: {
    ackSeq: 2,
    approvalOutbox: { seq: 2, items: [
      { seq: 1, id: 'old' }, { seq: 2, id: 'ack' },
      { seq: 3, id: 'new', decision: 'deny', requestId: 'r1' }, null
    ] }
  } }));
  const result = await ApprovalStore.readOutbox(file);
  assert.equal(result.seq, 3);
  assert.deepEqual(result.decisions.map(x => x.id), ['new']);
});

test('results are deduplicated and capped at 32', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'approval-results-'));
  const store = new ApprovalStore(path.join(dir, 'snapshot.json'));
  await store.writeSnapshot({ schemaVersion: 1, bridge: { state: 'ready' }, requests: [], results: [] });
  for (let i = 0; i < 35; i++) await store.writeResult({ id: `d${i}`, requestId: `r${i}`, state: 'submitted', at: i });
  await store.writeResult({ id: 'd34', requestId: 'r34', state: 'submitted', at: 99 });
  const saved = JSON.parse(await readFile(store.snapshotPath, 'utf8'));
  assert.equal(saved.results.length, 32);
  assert.equal(saved.results.filter(item => item.requestId === 'r34').length, 1);
  assert.equal(saved.results.at(-1).at, 99);
});

test('invalid snapshot does not overwrite a valid file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'approval-invalid-'));
  const file = path.join(dir, 'snapshot.json');
  await atomicWriteJson(file, { valid: true });
  const store = new ApprovalStore(file);
  await assert.rejects(() => store.writeSnapshot({ schemaVersion: 99 }));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { valid: true });
});
