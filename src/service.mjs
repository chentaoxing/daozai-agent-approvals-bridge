import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePaths } from './paths.js';
import { installDsh, installDshPackage, removeDsh, DSH_PACKAGE } from './install-dsh.mjs';
import { installCodex, removeCodex } from './install-codex.mjs';
import { installZCode, removeZCode } from './install-zcode.mjs';
import { installQoder, removeQoder } from './install-qoder.mjs';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HARNESS_NAMES = ['dsh', 'codex', 'zcode', 'qoder'];

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

export function harnessDetectionPaths(env = process.env) {
  const home = env.USERPROFILE || env.HOME || '';
  return {
    dsh: path.join(env.DSH_PROFILE_DIR || path.join(home, '.dsh', 'profiles', 'desktop'), 'package.json'),
    codex: path.join(env.CODEX_HOME || path.join(home, '.codex'), 'hooks.json'),
    zcode: path.join(env.ZCODE_CONFIG_PATH || path.join(home, '.zcode', 'cli', 'config.json')),
    qoder: path.join(env.QODER_SETTINGS_PATH || path.join(home, '.qoder-cn', 'settings.json'))
  };
}

export function selectHarnesses(requested = [], {
  env = process.env,
  exists = existsSync,
  appInstalled = false
} = {}) {
  if (requested.length) {
    const unknown = requested.filter(name => !HARNESS_NAMES.includes(name));
    if (unknown.length) throw new Error(`未知 Harness：${unknown.join('、')}。可选：${HARNESS_NAMES.join('、')}`);
    return [...new Set(requested)];
  }
  const detected = Object.entries(harnessDetectionPaths(env))
    .filter(([, file]) => exists(file))
    .map(([name]) => name);
  if (!appInstalled) return detected;
  return [...new Set([...detected, 'opencode'])];
}

async function configureDsh(install) {
  const env = process.env;
  const profileDir = env.DSH_PROFILE_DIR || path.join(env.USERPROFILE || '', '.dsh', 'profiles', 'desktop');
  const configPath = path.join(profileDir, 'package.json');
  const config = await readJson(configPath, { dependencies: {}, dsh: { profile: { bundles: [] } } });
  if (install) {
    const packagePath = await installDshPackage({ profileDir, packageSourceDir: path.join(appDir, 'dsh-package'), packageName: DSH_PACKAGE });
    return installDsh({ config, configPath, packagePath });
  }
  return removeDsh({ config, configPath });
}

function codexCommand() {
  const node = process.execPath.replaceAll("'", "''");
  const hook = path.join(appDir, 'codex', 'hook.mjs').replaceAll("'", "''");
  return `cmd.exe /d /c call "${node}" "${hook}"`;
}

async function configureCodex(install) {
  const configPath = process.env.CODEX_HOOKS_PATH || path.join(process.env.USERPROFILE || '', '.codex', 'hooks.json');
  const config = await readJson(configPath, { hooks: {} });
  return install
    ? installCodex({ config, configPath, command: codexCommand(), hookPath: path.join(appDir, 'codex', 'hook.mjs') })
    : removeCodex({ config, configPath, hookPath: path.join(appDir, 'codex', 'hook.mjs') });
}

function zcodeCommand() {
  const node = process.execPath.replaceAll('\\', '/');
  const hook = path.join(appDir, 'zcode', 'hook.mjs').replaceAll('\\', '/');
  return `"${node}" "${hook}"`;
}

async function configureZCode(install) {
  const configPath = process.env.ZCODE_CONFIG_PATH || path.join(process.env.USERPROFILE || '', '.zcode', 'cli', 'config.json');
  const config = await readJson(configPath, { hooks: { enabled: true, events: {} } });
  return install
    ? installZCode({ config, configPath, command: zcodeCommand(), hookPath: path.join(appDir, 'zcode', 'hook.mjs') })
    : removeZCode({ config, configPath, hookPath: path.join(appDir, 'zcode', 'hook.mjs') });
}

function qoderCommand() {
  return {
    command: process.execPath,
    args: [path.join(appDir, 'qoder', 'hook.mjs').replaceAll('\\', '/')]
  };
}

async function configureQoder(install) {
  const configPath = process.env.QODER_SETTINGS_PATH || path.join(process.env.USERPROFILE || '', '.qoder-cn', 'settings.json');
  const config = await readJson(configPath, {});
  const command = qoderCommand();
  const commands = { preToolUse: command, permission: command, stop: command };
  return install
    ? installQoder({ config, configPath, ...commands })
    : removeQoder({ config, configPath, ...commands });
}

async function configureHarness(name, install) {
  if (name === 'dsh') return configureDsh(install);
  if (name === 'codex') return configureCodex(install);
  if (name === 'zcode') return configureZCode(install);
  if (name === 'qoder') return configureQoder(install);
  throw new Error(`unsupported harness: ${name}`);
}

async function status(paths = resolvePaths()) {
  const read = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
  const [live, snapshot, plugin] = await Promise.all([read(paths.livePath), read(paths.snapshotPath), read(paths.pluginRecordPath)]);
  let pidAlive = false;
  if (live?.pid) {
    try { process.kill(live.pid, 0); pidAlive = true; } catch (error) { pidAlive = error.code === 'EPERM'; }
  }
  const ageMs = Number.isFinite(snapshot?.generatedAt) ? Date.now() - snapshot.generatedAt : null;
  return {
    service: pidAlive && live ? 'running' : 'stopped',
    pid: live?.pid || null,
    snapshot: snapshot ? {
      state: snapshot.bridge?.state || 'unknown',
      sources: snapshot.bridge?.sources || {},
      ageMs,
      pending: snapshot.requests?.length || 0,
      completions: snapshot.events?.length || 0
    } : null,
    snapshotFresh: ageMs !== null && ageMs >= 0 && ageMs < 5 * 60 * 1000,
    pluginRecordFound: Boolean(plugin?.package?.manifest?.id === 'chentaoxing.agent-approvals' && plugin?.enabled === true),
    pluginRecordPath: paths.pluginRecordPath,
    snapshotPath: paths.snapshotPath,
    logPath: paths.logPath
  };
}

async function cli() {
  const [command, ...requested] = process.argv.slice(2);
  if (command === 'status') {
    const value = await status();
    console.log(JSON.stringify(value, null, 2));
    if (value.service !== 'running' || !value.snapshotFresh) process.exitCode = 2;
    return;
  }
  if (!['install', 'remove'].includes(command)) {
    throw new Error('usage: node src/service.mjs <install|remove|status> [dsh|codex|zcode|qoder ...]');
  }
  const install = command === 'install';
  const targets = selectHarnesses(requested, { appInstalled: install && existsSync(path.join(process.env.LOCALAPPDATA || '', 'DaozaiAgentApprovals')) });
  const results = {};
  for (const name of targets) results[name] = await configureHarness(name, install);
  console.log(JSON.stringify({
    command,
    targets,
    detected: requested.length === 0,
    changed: Object.values(results).some(item => item.changed),
    results
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch(error => { console.error(error?.stack || String(error)); process.exitCode = 1; });
}

export { status, configureDsh, configureCodex, configureZCode, configureQoder, configureHarness };
