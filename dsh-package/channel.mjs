import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

const MAX_FRAME = 192 * 1024;
const mac = (secret, ...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');

export async function readLive(file = path.join(process.env.LOCALAPPDATA || '', 'DaozaiAgentApprovals', 'live.json')) {
  try {
    const live = JSON.parse(await readFile(file, 'utf8'));
    if (typeof live.endpoint !== 'string' || !/^\\\\\.\\pipe\\daozai-agent-approvals-(?:[a-f0-9]{24}|dsh-test-[a-f0-9]{24})$/.test(live.endpoint)) return null;
    if (typeof live.secret !== 'string' || !/^[a-f0-9]{48}$/.test(live.secret)) return null;
    return live;
  } catch {
    return null;
  }
}

export function requestApproval(live, request, { signal, timeoutMs = 6 * 60 * 60 * 1000, provider = 'dsh' } = {}) {
  if (!live || signal?.aborted) return Promise.resolve(null);
  return new Promise(resolve => {
    const key = randomBytes(24).toString('hex');
    let settled = false;
    let buffer = '';
    let registeredId = null;
    const socket = net.connect(live.endpoint);
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      socket.destroy();
      resolve(value);
    };
    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.setEncoding('utf8');
    socket.setTimeout(1200);
    socket.on('timeout', () => finish(null));
    socket.on('error', () => finish(null));
    socket.on('close', () => finish(null));
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.on('connect', () => {
      socket.write(JSON.stringify({ key, provider, kind: 'register', proof: mac(live.secret, 'client', key, provider, 'register') }) + '\n');
    });
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > MAX_FRAME) return finish(null);
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { return finish(null); }
        if (message.type === 'welcome') {
          if (message.proof !== mac(live.secret, 'server', key, { provider })) return finish(null);
          socket.setTimeout(0);
          socket.write(JSON.stringify({ type: 'register', request }) + '\n');
        } else if (message.type === 'registered') {
          if (message.proof !== mac(live.secret, 'server', key, message.request?.id)) return finish(null);
          registeredId = message.request.id;
        } else if (message.type === 'decision' && message.requestId === registeredId) {
          if (message.proof !== mac(live.secret, 'server', key, message.requestId)) return finish(null);
          finish(message.reply);
        } else if (message.type === 'error') {
          finish(null);
        }
      }
    });
  });
}
