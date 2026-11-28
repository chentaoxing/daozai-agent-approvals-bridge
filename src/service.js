import { createHmac, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { ApprovalBroker, startPipeServer } from './broker.js';
import { validateDecision } from './protocol.js';
import { ApprovalStore } from './store.js';
import { resolvePaths } from './paths.js';
import { readEvents } from '../qoder/candidates.mjs';
import { startOpenCodeAdapter } from './adapters/opencode.mjs';

export function configureAdapters(runtime, {
  env = process.env,
  openCodeFactory = options => startOpenCodeAdapter(options)
} = {}) {
  if (env.DAOZAI_OPENCODE_DISABLED === '1') return;
  runtime.useProviderAdapter('opencode', {
    enabled: true,
    factory: ({ requestApproval, onState, onLog }) => openCodeFactory({
      baseUrl: env.DAOZAI_OPENCODE_URL || 'http://127.0.0.1:4096',
      requestApproval,
      onState,
      onLog
    })
  });
}

const proofFor = (secret, ...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');

async function existingService(livePath) {
  try {
    const live = JSON.parse(await readFile(livePath, 'utf8'));
    if (typeof live.endpoint !== 'string' || typeof live.secret !== 'string') return false;
    return await new Promise(resolve => {
      const key = randomBytes(24).toString('hex');
      const socket = net.connect(live.endpoint);
      let buffer = '';
      let done = false;
      const finish = value => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.destroy();
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), 800);
      socket.setEncoding('utf8');
      socket.on('error', () => finish(false));
      socket.on('close', () => finish(false));
      socket.on('connect', () => socket.write(JSON.stringify({
        key, provider: 'dsh', kind: 'presence', proof: proofFor(live.secret, 'client', key, 'dsh', 'presence')
      }) + '\n'));
      socket.on('data', chunk => {
        buffer += chunk;
        if (buffer.length > 8192) return finish(false);
        const line = buffer.split('\n')[0];
        if (!line) return;
        try {
          const message = JSON.parse(line);
          if (message.type === 'welcome' && message.proof === proofFor(live.secret, 'server', key, { provider: 'dsh' })) finish(true);
          else finish(false);
        } catch { finish(false); }
      });
    });
  } catch { return false; }
}

export class ApprovalRuntime {
  constructor({ paths = resolvePaths(), secret = randomBytes(24).toString('hex'), now = Date.now, logger = console } = {}) {
    this.paths = paths;
    this.secret = secret;
    this.endpoint = `\\\\.\\pipe\\daozai-agent-approvals-${randomBytes(12).toString('hex')}`;
    this.now = now;
    this.logger = logger;
    this.store = new ApprovalStore(paths.snapshotPath);
    this.processed = new Set();
    this.server = null;
    this.timers = [];
    this.sourceHealth = {};
    this.providerAdapters = [];
    this.startedAdapters = [];
    this.starting = null;
    this.stopping = false;
    this.broker = new ApprovalBroker({
      now: this.now,
      onDecision: (request, reply) => {
        const socket = request._transport;
        if (!socket || socket.destroyed) throw new Error('approval transport is closed');
        socket.write(JSON.stringify({
          type: 'decision', requestId: request.id, reply,
          proof: proofFor(this.secret, 'server', socket.agentIdentity.key, request.id)
        }) + '\n');
      }
    });
  }

  requestApproval(input) {
    if (!['dsh', 'codex', 'zcode', 'opencode', 'qoder'].includes(input?.harness)) {
      return Promise.reject(new Error('unsupported approval provider'));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const transport = {
        destroyed: false,
        agentIdentity: { key: '0'.repeat(48), provider: input.harness },
        write(line) {
          try {
            const message = JSON.parse(line);
            if (message.type === 'decision' && !settled) {
              settled = true;
              resolve(message.reply);
            }
          } catch (error) {
            if (!settled) {
              settled = true;
              reject(error);
            }
          }
        }
      };
      try {
        this.broker.register({ ...input, transport });
      } catch (error) {
        if (!settled) {
          settled = true;
          reject(error);
        }
      }
    });
  }

  setSourceHealth(provider, value) {
    const before = this.sourceHealth[provider]?.state;
    this.sourceHealth[provider] = { ...value, updatedAt: this.now() };
    if (before !== value.state) this.persistSnapshot().catch(error => this.log('snapshot error', error));
  }

  bridgeState() {
    const states = Object.values(this.sourceHealth).map(item => item?.state);
    if (states.includes('offline')) return 'degraded';
    if (states.includes('degraded')) return 'degraded';
    return 'ready';
  }

  useProviderAdapter(name, { enabled, factory }) {
    if (!enabled) return false;
    const adapter = { name, factory };
    this.providerAdapters.push(adapter);
    if (this.server) this.startAdapter(adapter);
    return true;
  }

  startAdapter(adapter) {
    try {
      const instance = adapter.factory({
        requestApproval: value => this.requestApproval(value),
        onState: value => this.setSourceHealth(adapter.name, value),
        onLog: this.log
      });
      instance.start();
      this.startedAdapters.push({ name: adapter.name, instance });
    } catch (error) {
      this.setSourceHealth(adapter.name, { state: 'degraded', message: String(error?.message || error).slice(0, 160) });
      this.log(`${adapter.name} adapter failed to start`, error);
    }
  }

  async start() {
    if (this.starting) return this.starting;
    this.starting = this.startInternal();
    return this.starting;
  }

  async startInternal() {
    await mkdir(this.paths.dataDir, { recursive: true });
    if (await existingService(this.paths.livePath)) throw new Error('another Daozai Agent Approvals bridge is already running');
    this.server = await startPipeServer({
      endpoint: this.endpoint,
      secret: this.secret,
      logger: this.logger,
      onRegister: ({ provider, request, transport }) => {
        if (!request || typeof request !== 'object' || request.harness !== provider) throw new Error('provider/request mismatch');
        return this.broker.register({ ...request, transport });
      }
    });
    await writeFile(this.paths.pidPath, String(process.pid), 'utf8');
    await writeFile(this.paths.livePath, JSON.stringify({ endpoint: this.endpoint, secret: this.secret, pid: process.pid }), 'utf8');
    await this.persistSnapshot();
    for (const adapter of this.providerAdapters) this.startAdapter(adapter);
    this.timers.push(setInterval(() => { this.pollOutbox().catch(error => this.log('outbox error', error)); }, 500));
    this.timers.push(setInterval(() => { this.persistSnapshot().catch(error => this.log('snapshot error', error)); }, 30000));
    this.timers.forEach(timer => timer.unref());
    this.log('ready', { endpoint: this.endpoint, pid: process.pid });
    return this;
  }

  log(message, error) {
    const line = `${new Date(this.now()).toISOString()} ${message}${error ? ` ${String(error?.message || error)}` : ''}\n`;
    this.logger.log?.(line.trimEnd());
    appendFile(this.paths.logPath, line, 'utf8').catch(() => {});
  }

  async persistSnapshot() {
    const requests = this.broker.pending();
    const current = this.store.snapshot;
    const outbox = await ApprovalStore.readOutbox(this.paths.pluginRecordPath);
    let events = [];
    let eventsTransient = false;
    try { events = await readEvents(this.paths.qoderEventPath, { now: this.now }); } catch (error) {
      eventsTransient = error?.code !== 'ENOENT';
      if (eventsTransient) this.log('qoder events error', error);
    }
    const state = outbox.transient || eventsTransient ? 'degraded' : this.bridgeState();
    await this.store.writeSnapshot({
      schemaVersion: 1,
      generatedAt: this.now(),
      bridge: { state, sources: structuredClone(this.sourceHealth) },
      requests,
      results: current?.results || [],
      events
    });
  }

  async recordResult(item, state, message = '') {
    await this.store.writeResult({
      id: item.id, seq: item.seq, requestId: item.requestId,
      decision: item.decision, state, message: String(message).slice(0, 200),
      submittedAt: this.now()
    });
  }

  async pollOutbox() {
    const outbox = await ApprovalStore.readOutbox(this.paths.pluginRecordPath);
    const decisions = [...outbox.decisions].sort((a, b) => a.seq - b.seq);
    for (const item of decisions) {
      const token = `${item.seq}:${item.id}:${item.requestId}`;
      if (this.processed.has(token)) continue;
      this.processed.add(token);
      const check = validateDecision(item);
      if (!check.ok) {
        await this.recordResult(item, 'rejected', check.errors.join('; '));
        continue;
      }
      const prior = (this.store.snapshot?.results || []).find(result => result?.seq === item.seq && result?.id === item.id);
      if (prior) continue;
      const duplicateRequest = (this.store.snapshot?.results || []).some(result => result?.requestId === item.requestId);
      if (duplicateRequest) {
        await this.recordResult(item, 'rejected', '该请求已有处理记录');
        continue;
      }
      try {
        const accepted = this.broker.resolve(item.requestId, item);
        if (!accepted) await this.recordResult(item, 'rejected', '请求已过期、已处理或参数不匹配');
        else await this.recordResult(item, 'submitted', '决定已发送到客户端');
      } catch {
        await this.recordResult(item, 'unknown', '客户端连接状态未知，请回客户端确认');
      }
    }
    await this.persistSnapshot();
  }

  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    for (const adapter of this.startedAdapters.splice(0)) {
      try { adapter.instance.stop(); } catch (error) { this.log(`${adapter.name} adapter stop failed`, error); }
    }
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const request of this.broker.pending()) {
      try { this.broker.resolve(request.id, { decision: 'return' }); } catch { /* client already disconnected */ }
    }
    this.server?.closeClients();
    if (this.server) await new Promise(resolve => this.server.close(resolve));
    await this.store.writeSnapshot({
      schemaVersion: 1, generatedAt: this.now(), bridge: { state: 'offline' },
      requests: [], results: this.store.snapshot?.results || []
    }).catch(() => {});
    await Promise.all([
      rm(this.paths.livePath, { force: true }).catch(() => {}),
      rm(this.paths.pidPath, { force: true }).catch(() => {})
    ]);
  }
}

export async function main() {
  const runtime = new ApprovalRuntime();
  configureAdapters(runtime);
  let stopping = false;
  const shutdown = async signal => {
    if (stopping) return;
    stopping = true;
    runtime.log('stopping', signal);
    await runtime.stop();
    process.exitCode = 0;
  };
  process.once('SIGINT', () => { shutdown('SIGINT'); });
  process.once('SIGTERM', () => { shutdown('SIGTERM'); });
  await runtime.start();
}
