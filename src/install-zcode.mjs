import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export const ZCODE_MATCHER = 'daozai-agent-approvals';
const ZCODE_EVENTS = ['PermissionRequest', 'Stop'];

function isOwnGroup(group, hookPath) {
  return group?.matcher === ZCODE_MATCHER
    || group?.hooks?.some(hook => typeof hook.command === 'string' && hook.command.includes(hookPath));
}

function desiredGroup(event, command) {
  return {
    matcher: ZCODE_MATCHER,
    hooks: [{
      type: 'command',
      command,
      timeout: event === 'PermissionRequest' ? 21605 : 10,
      onError: event === 'PermissionRequest' ? 'deny' : 'continue',
      statusMessage: event === 'PermissionRequest' ? '岛仔 Agent 审批' : '岛仔 Agent 任务完成'
    }]
  };
}

function installEvent(events, event, command, hookPath) {
  if (!Array.isArray(events[event] ?? [])) {
    throw new Error(`ZCode ${event} hooks must be an array`);
  }
  const current = events[event] ??= [];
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

export async function installZCode({ config, command, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  next.hooks ??= {};
  next.hooks.events ??= {};
  let changed = false;
  for (const event of ZCODE_EVENTS) {
    changed = installEvent(next.hooks.events, event, command, hookPath) || changed;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next, backup: changed && configPath ? `${configPath}.bak` : null };
}

export async function removeZCode({ config, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  let changed = false;
  for (const event of ZCODE_EVENTS) {
    if (!Array.isArray(next.hooks?.events?.[event])) continue;
    const before = next.hooks.events[event].length;
    next.hooks.events[event] = next.hooks.events[event].filter(group => !isOwnGroup(group, hookPath));
    changed = next.hooks.events[event].length !== before || changed;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next };
}

async function writeConfig(configPath, value) {
  const before = await readFile(configPath, 'utf8').catch(() => '');
  const temp = `${configPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  const current = await readFile(configPath, 'utf8').catch(() => '');
  if (current !== before) throw new Error('ZCode configuration changed while installing');
  if (before) await writeFile(`${configPath}.bak`, before, 'utf8');
  await rename(temp, configPath);
}
