import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hashOperation } from '../src/protocol.js';

const MAX_CANDIDATES = 200;
const MAX_EVENTS = 16;

function text(value, max) {
  return [...String(value ?? '')].slice(0, max).join('');
}

async function readJsonLines(file) {
  try {
    return (await readFile(file, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map(line => {
        try { return JSON.parse(line); } catch { return null; }
      })
      .filter(item => item && typeof item === 'object');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function withLock(file, action) {
  const lock = `${file}.lock`;
  let acquired = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await mkdir(lock);
      acquired = true;
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const info = await readFile(path.join(lock, 'created'), 'utf8').catch(() => null);
        if (info && Date.now() - Number(info) > 5000) {
          await rm(lock, { recursive: true, force: true });
          continue;
        }
      } catch { /* treat it as active */ }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  if (!acquired) throw new Error('qoder bridge file is busy');
  try {
    await writeFile(path.join(lock, 'created'), String(Date.now()), 'utf8').catch(() => {});
    return await action();
  } finally {
    await rm(lock, { recursive: true, force: true }).catch(() => {});
  }
}

async function writeJsonLines(file, items) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(temp, items.map(item => JSON.stringify(item)).join('\n') + (items.length ? '\n' : ''), 'utf8');
  await rename(temp, file);
}

export async function recordCandidate(file, event, { now = Date.now, ttlMs = 5 * 60 * 1000 } = {}) {
  const sessionId = text(event.session_id, 500);
  const callId = text(event.tool_use_id, 500);
  const tool = text(event.tool_name, 120);
  if (!sessionId || !callId || !tool || !event.tool_input || typeof event.tool_input !== 'object') return null;
  let operationHash = '';
  try { operationHash = hashOperation(event.tool_input); } catch { return null; }
  const createdAt = now();
  const candidate = {
    id: randomUUID(),
    sessionId,
    callId,
    tool,
    cwd: text(event.cwd, 1000),
    operationHash,
    createdAt,
    expiresAt: createdAt + Math.max(1, Math.min(ttlMs, 10 * 60 * 1000)),
    consumed: false
  };
  await withLock(file, async () => {
    const items = (await readJsonLines(file))
      .filter(item => item.expiresAt > createdAt && !item.consumed)
      .concat(candidate)
      .slice(-MAX_CANDIDATES);
    await writeJsonLines(file, items);
  });
  return candidate;
}

export async function findCandidate(file, event, { now = Date.now } = {}) {
  const sessionId = text(event.session_id, 500);
  const tool = text(event.tool_name, 120);
  if (!sessionId || !tool || !event.tool_input || typeof event.tool_input !== 'object') return null;
  let operationHash = '';
  try { operationHash = hashOperation(event.tool_input); } catch { return null; }
  const current = now();
  return withLock(file, async () => {
    const items = await readJsonLines(file);
    const matches = items.filter(item =>
      item && !item.consumed && item.expiresAt > current &&
      item.sessionId === sessionId && item.tool === tool &&
      item.operationHash === operationHash && (!event.cwd || item.cwd === text(event.cwd, 1000))
    );
    if (matches.length !== 1) return null;
    const selected = matches[0];
    selected.consumed = true;
    await writeJsonLines(file, items.filter(item => item.expiresAt > current).slice(-MAX_CANDIDATES));
    return selected;
  });
}

const EVENT_LABELS = { qoder: 'Qoder CN', codex: 'Codex', zcode: 'ZCode' };

export async function recordEvent(file, event, {
  harness = 'qoder',
  now = Date.now,
  ttlMs = 15 * 60 * 1000
} = {}) {
  const sourceLabel = EVENT_LABELS[harness] || 'Agent';
  const createdAt = now();
  const item = {
    id: randomUUID(),
    harness,
    kind: 'completion',
    sourceLabel,
    sessionId: text(event.session_id, 500),
    title: `${sourceLabel} 任务完成`,
    body: text(event.last_assistant_message || '本轮任务已完成', 120),
    cwd: text(event.cwd, 1000),
    createdAt,
    expiresAt: createdAt + Math.max(1, Math.min(ttlMs, 6 * 60 * 60 * 1000))
  };
  await withLock(file, async () => {
    const items = (await readJsonLines(file))
      .filter(entry => entry.kind === 'completion' && entry.expiresAt > createdAt)
      .concat(item)
      .slice(-MAX_EVENTS);
    await writeJsonLines(file, items);
  });
  return item;
}

export async function readEvents(file, { now = Date.now } = {}) {
  const current = now();
  const items = await readJsonLines(file);
  return items.filter(item => item?.kind === 'completion' && item.expiresAt > current && typeof item.id === 'string').slice(-MAX_EVENTS);
}
