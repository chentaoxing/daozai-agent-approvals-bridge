import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export const ZCODE_MATCHER = 'daozai-agent-approvals';

function isOwnGroup(group, hookPath) {
  return group?.matcher === ZCODE_MATCHER
    || group?.hooks?.some(hook => typeof hook.command === 'string' && hook.command.includes(hookPath));
}

export async function installZCode({ config, command, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  next.hooks ??= {};
  next.hooks.events ??= {};
  if (!Array.isArray(next.hooks.events.PermissionRequest ?? [])) {
    throw new Error('ZCode PermissionRequest hooks must be an array');
  }
  const groups = next.hooks.events.PermissionRequest ??= [];
  const own = groups.filter(group => isOwnGroup(group, hookPath));
  const desired = {
    matcher: ZCODE_MATCHER,
    hooks: [{
      type: 'command',
      command,
      timeout: 21605,
      onError: 'deny',
      statusMessage: '岛仔 Agent 审批'
    }]
  };
  let changed = false;
  if (own.length === 0) {
    groups.push(desired);
    changed = true;
  } else if (own.length !== 1 || JSON.stringify(own[0]) !== JSON.stringify(desired)) {
    const index = groups.indexOf(own[0]);
    groups.splice(index, 1, desired);
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i] !== desired && isOwnGroup(groups[i], hookPath)) groups.splice(i, 1);
    }
    changed = true;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next, backup: changed && configPath ? `${configPath}.bak` : null };
}

export async function removeZCode({ config, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  let changed = false;
  if (Array.isArray(next.hooks?.events?.PermissionRequest)) {
    const before = next.hooks.events.PermissionRequest.length;
    next.hooks.events.PermissionRequest = next.hooks.events.PermissionRequest
      .filter(group => !isOwnGroup(group, hookPath));
    changed = next.hooks.events.PermissionRequest.length !== before;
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
