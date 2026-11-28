import { randomBytes } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

const QODER_PRE_MATCHER = 'Bash|Edit|Write|MultiEdit|NotebookEdit|mcp__.*';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hookSignature(value) {
  if (!isObject(value)) return '';
  return `${String(value.command ?? '')}\n${JSON.stringify(value.args ?? [])}`;
}

function commandSignature(command) {
  return hookSignature(command);
}

function isOwnGroup(group, commands) {
  if (!isObject(group) || !Array.isArray(group.hooks)) return false;
  if (group.hooks.some(hook => String(hook.statusMessage ?? '').includes('岛仔 Agent'))) return true;
  const signatures = Object.values(commands).map(commandSignature);
  return group.hooks.some(hook => signatures.includes(hookSignature(hook)));
}

function desiredGroup(event, command, timeout, statusMessage, matcher) {
  return {
    ...(matcher ? { matcher } : {}),
    hooks: [{
      type: 'command',
      ...command,
      timeout,
      statusMessage
    }]
  };
}

function eventGroups(config) {
  return config?.hooks && isObject(config.hooks) ? config.hooks : {};
}

function installEvent(groups, event, desired, commands) {
  if (!Array.isArray(groups[event] ?? [])) throw new Error(`Qoder ${event} hooks must be an array`);
  const current = groups[event] ??= [];
  const own = current.filter(group => isOwnGroup(group, commands));
  if (own.length === 0) {
    current.push(desired);
    return true;
  }
  if (own.length !== 1 || JSON.stringify(own[0]) !== JSON.stringify(desired)) {
    const index = current.indexOf(own[0]);
    current.splice(index, 1, desired);
    for (let i = current.length - 1; i >= 0; i--) {
      if (current[i] !== desired && isOwnGroup(current[i], commands)) current.splice(i, 1);
    }
    return true;
  }
  return false;
}

function removeEvent(groups, event, commands) {
  if (!Array.isArray(groups[event])) return false;
  const before = groups[event].length;
  groups[event] = groups[event].filter(group => !isOwnGroup(group, commands));
  if (groups[event].length === 0) delete groups[event];
  return groups[event]?.length !== before || before === 0 && groups[event] === undefined;
}

async function writeConfig(configPath, value) {
  const before = await readFile(configPath, 'utf8').catch(() => '');
  const temp = `${configPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  const current = await readFile(configPath, 'utf8').catch(() => '');
  if (current !== before) throw new Error('Qoder configuration changed while installing');
  if (before) await writeFile(`${configPath}.bak`, before, 'utf8');
  await rename(temp, configPath);
}

export async function installQoder({ config, preToolUse, permission, stop, configPath }) {
  const next = structuredClone(isObject(config) ? config : {});
  next.hooks = eventGroups(next);
  const commands = { preToolUse, permission, stop };
  let changed = false;
  changed = installEvent(next.hooks, 'PreToolUse', desiredGroup('PreToolUse', preToolUse, 10, '岛仔 Agent 审批候选', QODER_PRE_MATCHER), commands) || changed;
  changed = installEvent(next.hooks, 'PermissionRequest', desiredGroup('PermissionRequest', permission, 21605, '岛仔 Agent 审批', '*'), commands) || changed;
  changed = installEvent(next.hooks, 'Stop', desiredGroup('Stop', stop, 10, '岛仔 Agent 任务完成'), commands) || changed;
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next, backup: changed && configPath ? `${configPath}.bak` : null };
}

export async function removeQoder({ config, preToolUse, permission, stop, configPath }) {
  const next = structuredClone(isObject(config) ? config : {});
  const commands = { preToolUse, permission, stop };
  const groups = eventGroups(next);
  let changed = false;
  changed = removeEvent(groups, 'PreToolUse', commands) || changed;
  changed = removeEvent(groups, 'PermissionRequest', commands) || changed;
  changed = removeEvent(groups, 'Stop', commands) || changed;
  if (next.hooks && Object.keys(next.hooks).length === 0) delete next.hooks;
  if (changed && configPath) await writeConfig(configPath, next);
  return { changed, config: next };
}
