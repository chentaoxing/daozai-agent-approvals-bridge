import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ApprovalRuntime, configureAdapters } from '../src/service.js';
import { resolvePaths } from '../src/paths.js';

async function runtimeFixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'approval-opencode-'));
  const paths = resolvePaths({ env: { LOCALAPPDATA: root, APPDATA: root } });
  const runtime = new ApprovalRuntime({ paths, logger: { log() {}, warn() {} } });
  await runtime.start();
  t.after(() => runtime.stop());
  return { paths, runtime };
}

test('runtime starts and stops enabled provider adapters', async t => {
  const { runtime } = await runtimeFixture(t);
  let started = 0;
  let stopped = 0;
  runtime.useProviderAdapter('opencode', {
    enabled: true,
    factory: () => ({
      start() { started++; runtime.setSourceHealth('opencode', { state: 'ready', message: '' }); },
      stop() { stopped++; }
    })
  });
  await runtime.start();
  assert.equal(started, 1);
  await runtime.stop();
  assert.equal(stopped, 1);
});

test('direct OpenCode approvals resolve through the plugin outbox', async t => {
  const { paths, runtime } = await runtimeFixture(t);
  const pending = runtime.requestApproval({
    harness: 'opencode',
    sessionId: 'ses_1',
    callId: 'call_1',
    tool: 'bash',
    operation: { command: 'pwd' },
    ttlMs: 30000
  });
  await runtime.persistSnapshot();
  const snapshot = JSON.parse(await readFile(paths.snapshotPath, 'utf8'));
  assert.equal(snapshot.bridge.state, 'ready');
  assert.equal(snapshot.requests[0].sourceLabel, 'OpenCode');
  await mkdir(path.dirname(paths.pluginRecordPath), { recursive: true });
  await writeFile(paths.pluginRecordPath, JSON.stringify({ storage: {
    ackSeq: 0, approvalOutbox: { seq: 1, items: [{
      seq: 1, id: 'd1', requestId: snapshot.requests[0].id, decision: 'deny',
      operationHash: snapshot.requests[0].operationHash, text: ''
    }] }
  } }), 'utf8');
  await runtime.pollOutbox();
  assert.equal((await pending).decision, 'deny');
});

test('configureAdapters registers OpenCode unless explicitly disabled', async t => {
  const first = await runtimeFixture(t);
  let fakeStarted = 0;
  configureAdapters(first.runtime, {
    env: {},
    openCodeFactory: () => ({ start() { fakeStarted++; }, stop() {} })
  });
  assert.equal(fakeStarted, 1);
  const second = await runtimeFixture(t);
  configureAdapters(second.runtime, {
    env: { DAOZAI_OPENCODE_DISABLED: '1' },
    openCodeFactory: () => ({ start() { throw new Error('must not start'); }, stop() {} })
  });
  assert.equal(second.runtime.startedAdapters.length, 0);
});

test('an absent OpenCode source does not degrade the whole bridge', async t => {
  const { paths, runtime } = await runtimeFixture(t);
  runtime.setSourceHealth('opencode', { state: 'not_installed', message: '未检测到 OpenCode' });
  await runtime.persistSnapshot();
  assert.equal(JSON.parse(await readFile(paths.snapshotPath, 'utf8')).bridge.state, 'ready');
});

test('OpenCode source health is visible in the bridge snapshot', async t => {
  const { paths, runtime } = await runtimeFixture(t);
  runtime.setSourceHealth('opencode', { state: 'offline', message: 'OpenCode 数据源不可用' });
  await runtime.persistSnapshot();
  const snapshot = JSON.parse(await readFile(paths.snapshotPath, 'utf8'));
  assert.equal(snapshot.bridge.state, 'degraded');
  assert.equal(snapshot.bridge.sources.opencode.state, 'offline');
  assert.match(snapshot.bridge.sources.opencode.message, /数据源/);
});
