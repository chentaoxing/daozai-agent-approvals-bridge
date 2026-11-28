import { readLive, requestApproval } from './channel.mjs';

const MAX_CALLS = 64;
const MAX_OPERATION = 24000;

function sessionIdOf(session) {
  return String(session?.id || session?.header?.id || session?.sessionId || '');
}

function stringifyArguments(value) {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  try { return JSON.stringify(value); } catch { return ''; }
}

function validQuestions(questions) {
  return Array.isArray(questions) && questions.length > 0 && questions.length <= 20 && questions.every(item =>
    item && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 200 &&
    typeof item.question === 'string' && item.question.trim().length > 0 && item.question.length <= 20000 &&
    (!item.options || (Array.isArray(item.options) && item.options.length <= 50 && item.options.every(option =>
      option && typeof option.label === 'string' && option.label.trim().length > 0 && option.label.length <= 500
    )))
  );
}

export const name = 'daozai-agent-approvals';
export function apply(ctx) {
  const calls = new Map();

  ctx.on('tool/call', event => {
    if (event?.type !== 'tool/call' || !event.callId || !event.tool) return;
    const session = sessionIdOf(event.session || event.agent?.session || event.data?.agent?.session);
    const sourceSession = event.session || event.agent?.session || event.data?.agent?.session;
    const id = session || String(sourceSession?.header?.cwd || 'unknown');
    const map = calls.get(id) ?? new Map();
    calls.set(id, map);
    const value = event.data?.arguments ?? event.arguments ?? event.call?.arguments;
    const args = stringifyArguments(value);
    map.delete(event.callId);
    if (args && args.length <= MAX_OPERATION) map.set(event.callId, { name: String(event.tool), args });
    while (map.size > MAX_CALLS) map.delete(map.keys().next().value);
  });

  ctx.on('approval/request', async (req, next) => {
    if (req.signal?.aborted) return 'cancelled';
    const session = req.agent?.session;
    const sessionId = sessionIdOf(session);
    const call = calls.get(sessionId)?.get(req.callId);
    const operation = call?.name === req.toolName ? call.args : '';
    let reply = null;
    try {
      const live = await readLive();
      if (live) {
        reply = await requestApproval(live, {
          harness: 'dsh', sessionId, callId: String(req.callId || ''), tool: String(req.toolName || ''),
          cwd: String(session?.header?.cwd || ''), reason: String(req.reason || req.displayReason?.zh || ''),
          operation, canReply: false, ttlMs: 120000
        }, { signal: req.signal });
      }
    } catch {
      reply = null;
    }
    if (req.signal?.aborted) return 'cancelled';
    if (reply?.decision === 'allow' && call && call.name === req.toolName && call.args && operation) return 'allowed-once';
    if (reply?.decision === 'deny') return 'rejected';
    return next();
  }, { prepend: true });

  ctx.on('user-questions/request', async (req, next) => {
    if (req.signal?.aborted || !validQuestions(req.questions) || req.questions.length !== 1) return next();
    const question = req.questions[0];
    if (question.options?.length || question.intent) return next();
    const session = req.agent?.session;
    const callId = String(req.wait?.callId || '');
    const call = calls.get(sessionIdOf(session))?.get(callId);
    let reply = null;
    try {
      const live = await readLive();
      if (live) {
        reply = await requestApproval(live, {
          harness: 'dsh', sessionId: sessionIdOf(session), callId, tool: 'ask_user_question',
          cwd: String(session?.header?.cwd || ''), reason: question.question,
          operation: call?.args || '', canReply: true, ttlMs: 120000
        }, { signal: req.signal });
      }
    } catch {
      reply = null;
    }
    if (req.signal?.aborted) return next();
    if (reply?.decision === 'reply' && typeof reply.text === 'string' && reply.text.trim()) {
      return { answers: [{ id: question.id, selected: [], custom: reply.text.slice(0, 200) }] };
    }
    if (reply?.decision === 'deny') return { answers: [{ id: question.id, selected: [], custom: '' }] };
    return next();
  }, { prepend: true });

  return () => calls.clear();
}

export default apply;
