import test from 'node:test';
import assert from 'node:assert/strict';
import { DSH_PACKAGE, installDsh, installDshPackage, removeDsh } from '../src/install-dsh.mjs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('install is idempotent and preserves unrelated dependencies', async () => {
  const config = { dependencies: { other: '1.0.0' }, dsh: { profile: { bundles: ['other'] } } };
  const args = { config, packagePath: 'C:\\kit', packageName: '@daozai/agent-approvals' };
  const first = await installDsh(args);
  const second = await installDsh({ ...args, config: structuredClone(first.config) });
  assert.equal(second.changed, false);
  assert.equal(second.config.dependencies.other, '1.0.0');
  assert.ok(second.config.dsh.profile.bundles.includes('@daozai/agent-approvals'));
});

test('package installer creates the missing package directory', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'dsh-package-'));
  const source = path.resolve('dsh-package');
  const target = await installDshPackage({ profileDir: root, packageSourceDir: source });
  const manifest = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8'));
  assert.equal(manifest.name, DSH_PACKAGE);
  assert.match(await readFile(path.join(target, 'LICENSE'), 'utf8'), /MIT License/);
});

test('foreign package is never overwritten and remove preserves others', async () => {
  const config = { dependencies: { [DSH_PACKAGE]: '1.2.3', other: '1' }, dsh: { profile: { bundles: ['other'] } } };
  await assert.rejects(() => installDsh({ config, packagePath: 'C:\\kit' }), /occupied/);
  const removed = await removeDsh({ config: { dependencies: { [DSH_PACKAGE]: 'link:C:/kit', other: '1' }, dsh: { profile: { bundles: [DSH_PACKAGE, 'other'] } } } });
  assert.equal(removed.config.dependencies.other, '1');
  assert.deepEqual(removed.config.dsh.profile.bundles, ['other']);
});
