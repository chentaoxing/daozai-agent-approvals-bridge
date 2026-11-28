import { readLive, requestApproval } from '../dsh-package/channel.mjs';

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

async function main() {
  let event;
  try { event = await readStdin(); } catch { return; }
  if (event.hook_event_name !== 'PermissionRequest') return;
  const live = await readLive();
  if (!live) return;
  const reply = await requestApproval(live, {
    harness: 'codex', sessionId: sessionOf(event), callId: String(event.tool_call_id || event.call_id || ''),
    tool: String(event.tool_name || ''), cwd: String(event.cwd || ''), reason: '',
    operation: operationOf(event), canReply: false, ttlMs: 6 * 60 * 60 * 1000
  }, { provider: 'codex' });
  if (reply?.decision === 'allow') {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } }) + '\n');
  } else if (reply?.decision === 'deny') {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: '用户在岛仔中拒绝了此次请求' } } }) + '\n');
  }
}

main().catch(() => {});
