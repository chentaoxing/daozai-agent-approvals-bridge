import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validateSnapshot } from './protocol.js';

export async function atomicWriteJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(temp, 'wx');
  try {
    await handle.writeFile(JSON.stringify(value), 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, file);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export class ApprovalStore {
  constructor(snapshotPath) {
    this.snapshotPath = snapshotPath;
    this.snapshot = null;
    this.writeQueue = Promise.resolve();
  }

  async writeSnapshot(snapshot) {
    const check = validateSnapshot(snapshot);
    if (!check.ok) throw new Error(`invalid snapshot: ${check.errors.join(', ')}`);
    this.writeQueue = this.writeQueue.then(async () => {
      this.snapshot = structuredClone(snapshot);
      await atomicWriteJson(this.snapshotPath, snapshot);
    });
    return this.writeQueue;
  }

  async writeResult(result) {
    this.writeQueue = this.writeQueue.then(async () => {
      const current = this.snapshot ?? {
        schemaVersion: 1,
        generatedAt: Date.now(),
        bridge: { state: 'ready' },
        requests: [],
        results: []
      };
      const results = Array.isArray(current.results) ? current.results.filter(item => item?.id !== result.id && item?.requestId !== result.requestId) : [];
      results.push(result);
      this.snapshot = structuredClone({ ...current, generatedAt: Date.now(), results: results.slice(-32) });
      await atomicWriteJson(this.snapshotPath, this.snapshot);
    });
    return this.writeQueue;
  }

  static async readOutbox(file) {
    try {
      const record = JSON.parse(await readFile(file, 'utf8'));
      const outbox = record?.storage?.approvalOutbox;
      const ackSeq = Number.isInteger(record?.storage?.ackSeq) ? record.storage.ackSeq : 0;
      const declaredSeq = Number.isInteger(outbox?.seq) ? outbox.seq : ackSeq;
      const items = Array.isArray(outbox?.items) ? outbox.items : [];
      const itemSeq = items.reduce((max, item) => Number.isInteger(item?.seq) ? Math.max(max, item.seq) : max, ackSeq);
      const seq = Math.max(declaredSeq, itemSeq);
      return {
        seq,
        ackSeq,
        decisions: items.filter(item => isObject(item) && Number.isInteger(item.seq) && item.seq > ackSeq && typeof item.id === 'string'),
        transient: false
      };
    } catch (error) {
      return { seq: 0, ackSeq: 0, decisions: [], transient: error?.code !== 'ENOENT' };
    }
  }
}
