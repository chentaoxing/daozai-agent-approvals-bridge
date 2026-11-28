function clip(value, max) {
  return [...String(value ?? '')].slice(0, max).join('');
}

function localUrl(value) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(url.hostname)) {
    throw new Error('OpenCode adapter only accepts a loopback URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('invalid OpenCode URL');
  return url;
}

async function jsonFetch(url, { fetchImpl = fetch, ...options } = {}) {
  const response = await fetchImpl(url, {
    ...options,
    headers: { accept: 'application/json', ...(options.body ? { 'content-type': 'application/json' } : {}), ...options.headers },
    signal: options.signal ?? AbortSignal.timeout(4000)
  });
  if (!response.ok) {
    const error = new Error(`OpenCode HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response;
}

function completeInput(part) {
  let input = part?.state?.input;
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { return ''; }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length === 0) return '';
  return input;
}

export function startOpenCodeAdapter({
  baseUrl,
  requestApproval,
  onState = () => {},
  onLog = () => {},
  pollMs = 1000,
  ttlMs = 120000,
  fetchImpl = fetch
}) {
  const root = localUrl(baseUrl);
  const seen = new Set();
  const tasks = new Set();
  let stopped = false;
  let timer = null;
  let unknownSubmission = '';
  let everReachable = false;

  const state = (value) => {
    if (!stopped) onState({ provider: 'opencode', ...value });
  };

  async function handle(permission) {
    let operation = '';
    let tool = permission.action || 'approval';
    if (permission.source?.messageID && permission.source?.callID) {
      try {
        const response = await jsonFetch(new URL(
          `/api/session/${encodeURIComponent(permission.sessionID)}/message/${encodeURIComponent(permission.source.messageID)}`, root
        ), { fetchImpl });
        const payload = await response.json();
        const message = payload?.data;
        const part = Array.isArray(message?.content)
          ? message.content.find(item => item?.type === 'tool' && item.id === permission.source.callID)
          : null;
        if (part) {
          tool = part.name || tool;
          operation = completeInput(part);
        }
      } catch (error) {
        state({ state: 'degraded', message: `无法确认完整操作：${clip(error.message, 120)}` });
      }
    }
    const reply = await requestApproval({
      harness: 'opencode',
      sessionId: permission.sessionID,
      callId: permission.source?.callID || permission.id,
      tool,
      summary: clip([permission.action, ...(permission.resources || [])].filter(Boolean).join(' · '), 120),
      reason: operation ? '' : 'OpenCode 未返回可核对的完整工具参数，仅可拒绝或交回客户端',
      operation,
      ttlMs,
      canReply: false
    });
    if (reply?.decision === 'return') return;
    if (!['allow', 'deny'].includes(reply?.decision)) return;
    const body = { reply: reply.decision === 'allow' ? 'once' : 'reject' };
    if (reply.decision === 'deny') body.message = '已在岛仔中拒绝此次请求';
    try {
      await jsonFetch(new URL(
        `/api/session/${encodeURIComponent(permission.sessionID)}/permission/${encodeURIComponent(permission.id)}/reply`, root
      ), { method: 'POST', body: JSON.stringify(body), fetchImpl });
      state({ state: 'ready', message: '' });
      unknownSubmission = '';
    } catch (error) {
      unknownSubmission = `审批提交结果未知，未自动重试：${clip(error.message, 120)}`;
      state({ state: 'degraded', message: unknownSubmission });
      onLog('opencode reply unknown', error);
    }
  }

  async function poll() {
    if (stopped) return;
    try {
      const response = await jsonFetch(new URL('/api/permission/request', root), { fetchImpl });
      const payload = await response.json();
      if (!Array.isArray(payload?.data)) throw new Error('invalid permission response');
      everReachable = true;
      state({
        state: unknownSubmission ? 'degraded' : 'ready',
        pending: payload.data.length,
        message: unknownSubmission
      });
      for (const permission of payload.data) {
        if (!permission || typeof permission.id !== 'string' || typeof permission.sessionID !== 'string') continue;
        if (seen.has(permission.id)) continue;
        seen.add(permission.id);
        if (seen.size > 256) seen.delete(seen.values().next().value);
        const task = handle(permission).catch(error => {
          state({ state: 'degraded', message: clip(error.message, 160) });
          onLog('opencode request error', error);
        }).finally(() => tasks.delete(task));
        tasks.add(task);
      }
    } catch (error) {
      const transportFailure = ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND'].includes(error?.cause?.code);
      state({
        state: !everReachable && transportFailure ? 'not_installed' : 'degraded',
        message: `OpenCode 数据源不可用：${clip(error.message, 120)}`
      });
    }
  }

  return {
    poll,
    async idle() {
      while (tasks.size) await Promise.all([...tasks]);
    },
    start() {
      if (stopped) throw new Error('adapter is stopped');
      if (timer) return;
      void poll();
      timer = setInterval(() => { void poll(); }, Math.max(250, pollMs));
      timer.unref?.();
    },
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
    }
  };
}
