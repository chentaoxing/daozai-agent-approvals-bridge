import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { resolvePaths } from '../src/paths.js';

test('Windows paths stay under local app data and roaming Daozai', () => {
  const p = resolvePaths({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\L', APPDATA: 'C:\\R' } });
  assert.equal(p.snapshotPath, path.join('C:\\L', 'DaozaiAgentApprovals', 'approvals.json'));
  assert.equal(p.pluginRecordPath, path.join('C:\\R', 'Daozai', 'local-plugins', 'local-chentaoxing.agent-approvals.json'));
  assert.equal(p.qoderCandidatePath, path.join('C:\\L', 'DaozaiAgentApprovals', 'qoder-candidates.jsonl'));
  assert.equal(p.qoderEventPath, path.join('C:\\L', 'DaozaiAgentApprovals', 'qoder-events.jsonl'));
});

test('missing Windows environment is rejected', () => {
  assert.throws(() => resolvePaths({ platform: 'win32', env: {} }), /required/);
});
