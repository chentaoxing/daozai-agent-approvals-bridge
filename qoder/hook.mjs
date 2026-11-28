import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readLive, requestApproval } from '../dsh-package/channel.mjs';
import { findCandidate, recordCandidate, recordEvent } from './candidates.mjs';
import { resolvePaths } from '../src/paths.js';

function text(value, max = 500) {
  return [...String(value ?? '')].slice(0, max).join('');
}

function operationOf(event) {
  if (!event.tool_input || typeof event.tool_input !== 'object' || Array.isArray(event.tool_input)) return '';
  if (Object.keys(event.tool_input).length === 0) return '';
  try {
    if (JSON.stringify(event.tool_input).length > 24000) return '';
    return event.tool_input;
  } catch {
    return '';
  }
}

export function buildApprovalRequest(event, candidate) {
  return {
    harness: 'qoder',
    sessionId: text(event.session_id || event.sessionId, 500),
    callId: text(candidate.callId, 500),
    tool: text(event.tool_name || event.toolName, 120),
    cwd: text(event.cwd, 1000),
    summary: text(`${event.tool_name || event.toolName || 'permission'}${event.tool_input?.command ? ` · ${event.tool_input.command}` : ''}`, 120),
    reason: Array.isArray(event.permission_suggestions)
      ? text(event.permission_suggestions.map(item => item?.display || item?.ruleContent || JSON.stringify(item)).join('；'), 200)
      : '',
    operation: operationOf(event),
    canReply: false,
    ttlMs: 6 * 60 * 60 * 1000
  };
}

export function formatHookOutput(reply) {
  if (reply?.decision === 'allow') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'allow' }
      }
    };
  }
  if (reply?.decision === 'deny') {
    return {
      hookSpecificOutput: {
        hookEventName: 'PermissionRequest',
        decision: { behavior: 'deny', message: '已在岛仔中拒绝此次请求' }
      }
    };
  }
  return null;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function handleHookEvent(event, { paths = resolvePaths() } = {}) {
  if (event?.hook_event_name === 'PreToolUse') {
    await recordCandidate(paths.qoderCandidatePath, event).catch(() => null);
    return null;
  }
  if (event?.hook_event_name === 'Stop') {
    if (event.stop_hook_active === true) return null;
    await recordEvent(paths.eventPath, event, { harness: 'qoder' }).catch(() => null);
    return null;
  }
  if (event?.hook_event_name !== 'PermissionRequest') return null;
  const candidate = await findCandidate(paths.qoderCandidatePath, event).catch(() => null);
  if (!candidate) return null;
  const live = await readLive(paths.livePath).catch(() => null);
  if (!live) return null;
  const reply = await requestApproval(live, buildApprovalRequest(event, candidate), {
    provider: 'qoder', timeoutMs: 6 * 60 * 60 * 1000
  });
  return formatHookOutput(reply);
}

async function main() {
  let event;
  try { event = await readStdin(); } catch { return; }
  const output = await handleHookEvent(event).catch(() => null);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => {});
}
