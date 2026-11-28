import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export const CODEX_MATCHER = 'daozai-agent-approvals';
const CODEX_EVENTS = ['PermissionRequest', 'Stop'];

function isOwnGroup(group, hookPath) {
  return group?.matcher === CODEX_MATCHER || group?.hooks?.some(hook => typeof hook.command === 'string' && hook.command.includes(hookPath));
}

function desiredGroup(event, command) {
  return {
    matcher: CODEX_MATCHER,
    hooks: [{
      type: 'command',
      command,
      timeout: event === 'PermissionRequest' ? 21605 : 10,
      statusMessage: event === 'PermissionRequest' ? '岛仔 Agent 审批' : '岛仔 Agent 任务完成'
    }]
  };
}

function installEvent(groups, event, command, hookPath) {
  if (!Array.isArray(groups[event] ?? [])) throw new Error(`Codex ${event} hooks must be an array`);
  const current = groups[event] ??= [];
  const own = current.filter(group => isOwnGroup(group, hookPath));
  const desired = desiredGroup(event, command);
  if (own.length === 0) {
    current.push(desired);
    return true;
  }
  if (own.length !== 1 || JSON.stringify(own[0]) !== JSON.stringify(desired)) {
    const index = current.indexOf(own[0]);
    current.splice(index, 1, desired);
    for (let i = current.length - 1; i >= 0; i--) {
      if (current[i] !== desired && isOwnGroup(current[i], hookPath)) current.splice(i, 1);
    }
    return true;
  }
  return false;
}

export async function installCodex({ config, command, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  next.hooks ??= {};
  let changed = false;
  for (const event of CODEX_EVENTS) {
    changed = installEvent(next.hooks, event, command, hookPath) || changed;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next, backup: changed && configPath ? `${configPath}.bak` : null };
}

export async function removeCodex({ config, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  let changed = false;
  for (const event of CODEX_EVENTS) {
    if (!Array.isArray(next.hooks?.[event])) continue;
    const before = next.hooks[event].length;
    next.hooks[event] = next.hooks[event].filter(group => !isOwnGroup(group, hookPath));
    if (next.hooks[event].length === 0) delete next.hooks[event];
    changed = next.hooks[event]?.length !== before || changed;
  }
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next };
}

async function writeConfig(configPath, value) {
  const before = await readFile(configPath, 'utf8').catch(() => '');
  const temp = `${configPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  const current = await readFile(configPath, 'utf8').catch(() => '');
  if (current !== before) throw new Error('Codex configuration changed while installing');
  if (before) await writeFile(`${configPath}.bak`, before, 'utf8');
  await rename(temp, configPath);
}
