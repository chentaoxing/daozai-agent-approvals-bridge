import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const DSH_PACKAGE = '@daozai/agent-approvals-dsh';

function linkSpec(packagePath) {
  return `link:${packagePath.replaceAll('\\', '/')}`;
}

export async function installDsh({ config, packagePath, packageName = DSH_PACKAGE, configPath }) {
  const next = structuredClone(config ?? {});
  next.dependencies ??= {};
  next.dsh ??= {};
  next.dsh.profile ??= {};
  const bundles = Array.isArray(next.dsh.profile.bundles) ? next.dsh.profile.bundles : [];
  const expected = linkSpec(packagePath);
  const existing = next.dependencies[packageName];
  let changed = false;
  if (existing !== undefined && existing !== expected) {
    throw new Error(`dependency ${packageName} is occupied by another package`);
  }
  if (existing !== expected) {
    next.dependencies[packageName] = expected;
    changed = true;
  }
  if (!bundles.includes(packageName)) {
    next.dsh.profile.bundles = [...bundles, packageName];
    changed = true;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next, backup: changed && configPath ? `${configPath}.bak` : null };
}

export async function removeDsh({ config, packageName = DSH_PACKAGE, configPath }) {
  const next = structuredClone(config ?? {});
  let changed = false;
  if (next.dependencies && packageName in next.dependencies) {
    delete next.dependencies[packageName];
    changed = true;
  }
  if (Array.isArray(next.dsh?.profile?.bundles) && next.dsh.profile.bundles.includes(packageName)) {
    next.dsh.profile.bundles = next.dsh.profile.bundles.filter(item => item !== packageName);
    changed = true;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next };
}

export async function installDshPackage({ profileDir, packageSourceDir, packageName = DSH_PACKAGE }) {
  const shortName = packageName.split('/').at(-1);
  const target = path.join(profileDir, 'node_modules', '@daozai', shortName);
  await mkdir(target, { recursive: true });
  await copyFile(path.join(packageSourceDir, 'package.json'), path.join(target, 'package.json'));
  await copyFile(path.join(packageSourceDir, 'index.mjs'), path.join(target, 'index.mjs'));
  await copyFile(path.join(packageSourceDir, 'channel.mjs'), path.join(target, 'channel.mjs'));
  await copyFile(path.join(packageSourceDir, 'cordis.patch.yml'), path.join(target, 'cordis.patch.yml'));
  await copyFile(path.join(packageSourceDir, 'LICENSE'), path.join(target, 'LICENSE'));
  return target;
}

async function writeConfig(configPath, value) {
  const before = await readFile(configPath, 'utf8').catch(() => '');
  const temp = `${configPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  const current = await readFile(configPath, 'utf8').catch(() => '');
  if (current !== before) throw new Error('DSH configuration changed while installing');
  if (before) await writeFile(`${configPath}.bak`, before, 'utf8');
  await rename(temp, configPath);
}
