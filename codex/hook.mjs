import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readLive, requestApproval } from '../dsh-package/channel.mjs';
import { recordEvent } from '../qoder/candidates.mjs';
import { resolvePaths } from '../src/paths.js';

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sessionOf(event) {
  return String(event.session_id || event.thread_id || event.sessionId || '').slice(0, 500);
}

function operationOf(event) {
  if (!event.tool_input || typeof event.tool_input !== 'object') return '';
  try {
    const text = JSON.stringify(event.tool_input, null, 2);
    return text.length <= 24000 ? text : '';
  } catch {
    return '';
  }
}

export async function handleHookEvent(event, { paths = resolvePaths() } = {}) {
  if (event?.hook_event_name === 'Stop') {
    if (event.stop_hook_active === true) return null;
    await recordEvent(paths.eventPath, event, { harness: 'codex' }).catch(() => null);
    return null;
  }
  if (event?.hook_event_name !== 'PermissionRequest') return null;
  const live = await readLive(paths.livePath);
  if (!live) return null;
  const reply = await requestApproval(live, {
    harness: 'codex', sessionId: sessionOf(event), callId: String(event.tool_call_id || event.call_id || ''),
    tool: String(event.tool_name || ''), cwd: String(event.cwd || ''), reason: '',
    operation: operationOf(event), canReply: false, ttlMs: 6 * 60 * 60 * 1000
  }, { provider: 'codex' });
  if (reply?.decision === 'allow') {
    return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
  }
  if (reply?.decision === 'deny') {
    return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: '已在岛仔中拒绝此次请求' } } };
  }
  return null;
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
