import { createHash } from 'node:crypto';

export const PROTOCOL_VERSION = 1;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function canonicalOperation(value) {
  const stack = new Set();
  function normalize(item) {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return item;
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new TypeError('operation contains a non-finite number');
      return item;
    }
    if (Array.isArray(item)) return item.map(normalize);
    if (isObject(item)) {
      if (stack.has(item)) throw new TypeError('operation contains a cycle');
      stack.add(item);
      const result = {};
      for (const key of Object.keys(item).sort()) {
        if (item[key] === undefined) continue;
        result[key] = normalize(item[key]);
      }
      stack.delete(item);
      return result;
    }
    throw new TypeError('operation contains an unsupported value');
  }
  return JSON.stringify(normalize(value));
}

export function hashOperation(value) {
  return createHash('sha256').update(canonicalOperation(value)).digest('hex');
}

export function validateSnapshot(value) {
  const errors = [];
  if (!isObject(value)) return { ok: false, errors: ['snapshot must be an object'] };
  if (value.schemaVersion !== PROTOCOL_VERSION) errors.push('unsupported schemaVersion');
  if (!isObject(value.bridge) || !['ready', 'degraded', 'offline'].includes(value.bridge.state)) {
    errors.push('invalid bridge state');
  }
  if (!Array.isArray(value.requests)) errors.push('requests must be an array');
  if (!Array.isArray(value.results)) errors.push('results must be an array');
  if (Array.isArray(value.requests) && value.requests.some(item => !isObject(item))) errors.push('request items must be objects');
  if (Array.isArray(value.results) && value.results.some(item => !isObject(item))) errors.push('result items must be objects');
  return { ok: errors.length === 0, errors };
}

export function validateDecision(value) {
  const errors = [];
  if (!isObject(value)) return { ok: false, errors: ['decision must be an object'] };
  if (!['allow', 'deny', 'reply'].includes(value.decision)) errors.push('invalid decision');
  if (typeof value.requestId !== 'string' || !value.requestId.trim() || value.requestId.length > 128) {
    errors.push('invalid requestId');
  }
  if (value.decision === 'reply') {
    if (typeof value.text !== 'string' || !value.text.trim() || [...value.text].length > 200) {
      errors.push('reply text must contain 1 to 200 characters');
    }
  }
  return { ok: errors.length === 0, errors };
}
