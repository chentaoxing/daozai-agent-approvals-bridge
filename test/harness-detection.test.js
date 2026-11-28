import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harnessDetectionPaths, selectHarnesses } from '../src/service.mjs';

test('auto install selects only configured Harnesses', () => {
  const existing = new Set([
    path.join('C:/Users/tester/.codex', 'hooks.json'),
    path.join('C:/Users/tester/.qoder-cn', 'settings.json')
  ]);
  const selected = selectHarnesses([], {
    env: { USERPROFILE: 'C:/Users/tester' },
    exists: file => existing.has(path.normalize(file))
  });
  assert.deepEqual(selected, ['codex', 'qoder']);
});

test('explicit targets override detection', () => {
  const selected = selectHarnesses(['dsh'], {
    env: { USERPROFILE: 'C:/Users/tester' },
    exists: () => false
  });
  assert.deepEqual(selected, ['dsh']);
});

test('unknown target fails before any configuration is written', () => {
  assert.throws(() => selectHarnesses(['hermes']), /未知 Harness/);
});

test('detection paths can be overridden for tests', () => {
  const paths = harnessDetectionPaths({
    USERPROFILE: 'C:/Users/tester',
    DSH_PROFILE_DIR: 'D:/DSH/desktop',
    CODEX_HOME: 'D:/Codex',
    ZCODE_CONFIG_PATH: 'D:/ZCode/config.json',
    QODER_SETTINGS_PATH: 'D:/Qoder/settings.json'
  });
  assert.equal(paths.dsh, path.join('D:/DSH/desktop', 'package.json'));
  assert.equal(paths.codex, path.join('D:/Codex', 'hooks.json'));
  assert.equal(paths.zcode, 'D:\\ZCode\\config.json');
  assert.equal(paths.qoder, 'D:\\Qoder\\settings.json');
});
