import { createHmac, randomUUID } from 'node:crypto';
import net from 'node:net';
import { hashOperation } from './protocol.js';

const DEVICE_LABELS = { dsh: 'DSH', codex: 'Codex', zcode: 'ZCode', opencode: 'OpenCode', qoder: 'Qoder CN' };

function clip(value, max) {
  return [...String(value ?? '')].slice(0, max).join('');
}

export class ApprovalBroker {
  constructor({ now = Date.now, onDecision, maxRequests = 32 } = {}) {
    this.now = now;
    this.onDecision = onDecision;
    this.maxRequests = maxRequests;
    this.requests = new Map();
    this.completed = new Map();
  }

  register(input) {
    const active = [...this.requests.values()].filter(item => item.expiresAt > this.now());
    if (active.length >= this.maxRequests) throw new Error('too many pending approvals');
    const operationHash = (() => {
      try { return hashOperation(input.operation); } catch { return ''; }
    })();
    const canAllow = Boolean(
      input.harness && input.sessionId && input.callId && input.tool && operationHash &&
      (typeof input.operation === 'string' ? input.operation.trim().length > 0 : (input.operation && typeof input.operation === 'object'))
    );
    const createdAt = this.now();
    const ttlMs = Math.min(Math.max(Number(input.ttlMs) || 120000, 1), 6 * 60 * 60 * 1000);
    const request = {
      id: randomUUID(),
      harness: String(input.harness),
      sessionId: String(input.sessionId ?? ''),
      callId: String(input.callId ?? ''),
      tool: String(input.tool ?? ''),
      cwd: String(input.cwd ?? ''),
      summary: clip(input.summary || input.tool, 120),
      reason: clip(input.reason, 200),
      operationHash,
      createdAt,
      expiresAt: createdAt + ttlMs,
      canAllow,
      canReply: Boolean(input.canReply),
      sourceLabel: DEVICE_LABELS[input.harness] || String(input.harness),
      state: 'pending',
      _operation: input.operation,
      _transport: input.transport ?? null
    };
    this.requests.set(request.id, request);
    return this.publicRequest(request);
  }

  publicRequest(request) {
    return {
      id: request.id,
      harness: request.harness,
      sessionId: request.sessionId,
      callId: request.callId,
      tool: request.tool,
      cwd: request.cwd,
      summary: request.summary,
      reason: request.reason,
      operationHash: request.operationHash,
      createdAt: request.createdAt,
      expiresAt: request.expiresAt,
      canAllow: request.canAllow,
      canReply: request.canReply,
      sourceLabel: request.sourceLabel
    };
  }

  resolve(requestId, reply) {
    const request = this.requests.get(requestId);
    if (!request || request.state !== 'pending') return false;
    if (request.expiresAt <= this.now()) {
      request.state = 'expired';
      this.requests.delete(requestId);
      this.completed.set(requestId, request);
      this.onDecision?.(request, { decision: 'return', reason: 'expired' });
      return false;
    }
    if (!['allow', 'deny', 'reply', 'return'].includes(reply?.decision)) return false;
    if (reply.decision === 'allow') {
      if (!request.canAllow) return false;
      if (reply.operationHash && reply.operationHash !== request.operationHash) return false;
    }
    if (reply.decision === 'reply' && (!request.canReply || typeof reply.text !== 'string' || !reply.text.trim())) return false;
    request.state = reply.decision;
    this.requests.delete(requestId);
    this.completed.set(requestId, request);
    this.onDecision?.(request, {
      decision: reply.decision === 'reply' ? 'reply' : reply.decision,
      text: reply.decision === 'reply' ? reply.text.slice(0, 200) : undefined,
      operationHash: request.operationHash
    });
    return true;
  }

  cancelBySource(harness) {
    let count = 0;
    for (const request of [...this.requests.values()]) {
      if (request.harness !== harness) continue;
      if (this.resolve(request.id, { decision: 'return' })) count++;
    }
    return count;
  }

  pending() {
    const now = this.now();
    for (const [id, request] of this.requests) {
      if (request.expiresAt <= now) {
        this.requests.delete(id);
        this.completed.set(id, request);
        this.onDecision?.(request, { decision: 'return', reason: 'expired' });
      }
    }
    return [...this.requests.values()].map(item => this.publicRequest(item));
  }
}

function proofFor(secret, ...parts) {
  return createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
}

function send(socket, value) {
  if (!socket.destroyed) socket.write(`${JSON.stringify(value)}\n`);
}

export async function startPipeServer({ endpoint, secret, onRegister, logger = console } = {}) {
  if (typeof endpoint !== 'string' || typeof secret !== 'string' || secret.length < 32) throw new Error('invalid pipe configuration');
  const clients = new Set();
  const server = net.createServer(socket => {
    clients.add(socket);
    socket.once('close', () => clients.delete(socket));
    socket.setEncoding('utf8');
    socket.setTimeout(1500);
    let buffer = '';
    let authenticated = false;
    let identity = null;
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 192 * 1024) return socket.destroy();
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { return socket.destroy(); }
        if (!authenticated) {
          const expected = proofFor(secret, 'client', message.key, message.provider, message.kind);
          if (message.proof !== expected || !['register', 'presence'].includes(message.kind)) return socket.destroy();
          if (typeof message.key !== 'string' || !/^[a-f0-9]{48}$/.test(message.key) || !['dsh', 'codex', 'zcode', 'qoder'].includes(message.provider)) return socket.destroy();
          authenticated = true;
          identity = { key: message.key, provider: message.provider };
          socket.agentIdentity = identity;
          socket.setTimeout(0);
          send(socket, { type: 'welcome', proof: proofFor(secret, 'server', message.key, { provider: message.provider }) });
          if (message.kind === 'presence') send(socket, { type: 'ready' });
          continue;
        }
        if (message.type === 'register') {
          try {
            const request = onRegister?.({ ...identity, request: message.request, transport: socket });
            if (!request?.id) throw new Error('registration rejected');
            send(socket, { type: 'registered', request, proof: proofFor(secret, 'server', identity.key, request.id) });
          } catch (error) {
            send(socket, { type: 'error', message: String(error.message || error).slice(0, 200) });
          }
        }
      }
    });
    socket.on('error', error => logger.warn?.('pipe client error', error.code));
  });
  server.closeClients = () => {
    for (const socket of clients) socket.destroy();
    clients.clear();
  };
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(endpoint, resolve);
  });
  return server;
}
