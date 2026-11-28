import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export const CODEX_MATCHER = 'daozai-agent-approvals';

function isOwnGroup(group, hookPath) {
  return group?.matcher === CODEX_MATCHER || group?.hooks?.some(hook => typeof hook.command === 'string' && hook.command.includes(hookPath));
}

export async function installCodex({ config, command, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  next.hooks ??= {};
  next.hooks.PermissionRequest ??= [];
  if (!Array.isArray(next.hooks.PermissionRequest)) throw new Error('Codex PermissionRequest hooks must be an array');
  const groups = next.hooks.PermissionRequest;
  const own = groups.filter(group => isOwnGroup(group, hookPath));
  const desired = { matcher: CODEX_MATCHER, hooks: [{ type: 'command', command, timeout: 21605 }] };
  let changed = false;
  if (own.length === 0) {
    groups.push(desired);
    changed = true;
  } else if (own.length !== 1 || JSON.stringify(own[0]) !== JSON.stringify(desired)) {
    const index = groups.indexOf(own[0]);
    groups.splice(index, 1, desired);
    for (let i = groups.length - 1; i >= 0; i--) if (groups[i] !== desired && isOwnGroup(groups[i], hookPath)) groups.splice(i, 1);
    changed = true;
  }
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next, backup: changed && configPath ? `${configPath}.bak` : null };
}

export async function removeCodex({ config, hookPath = 'hook.mjs', configPath }) {
  const next = structuredClone(config ?? {});
  let changed = false;
  if (Array.isArray(next.hooks?.PermissionRequest)) {
    const before = next.hooks.PermissionRequest.length;
    next.hooks.PermissionRequest = next.hooks.PermissionRequest.filter(group => !isOwnGroup(group, hookPath));
    changed = next.hooks.PermissionRequest.length !== before;
  }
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
