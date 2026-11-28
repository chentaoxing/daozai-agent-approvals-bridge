import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { status } from '../src/service.mjs';
import { resolvePaths } from '../src/paths.js';

test('status reports provider source health', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'approval-status-'));
  const paths = resolvePaths({ env: { LOCALAPPDATA: root, APPDATA: root } });
  await mkdir(paths.dataDir, { recursive: true });
  const snapshot = {
    schemaVersion: 1, generatedAt: Date.now(),
    bridge: { state: 'degraded', sources: { opencode: { state: 'ready', pending: 1 } } },
    requests: [], results: []
  };
  await writeFile(paths.snapshotPath, JSON.stringify(snapshot), 'utf8');
  const value = await status(paths);
  assert.equal(value.snapshot.state, 'degraded');
  assert.equal(value.snapshot.sources.opencode.state, 'ready');
});
