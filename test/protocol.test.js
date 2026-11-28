import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalOperation, hashOperation, validateDecision, validateSnapshot } from '../src/protocol.js';

test('canonical operation is stable across object key order', () => {
  assert.equal(canonicalOperation({ b: 2, a: 1 }), canonicalOperation({ a: 1, b: 2 }));
  assert.equal(hashOperation({ a: 1 }), hashOperation({ a: 1 }));
  assert.throws(() => canonicalOperation({ value: Number.NaN }));
  const cyclic = {};
  cyclic.self = cyclic;
  assert.throws(() => canonicalOperation(cyclic));
});

test('snapshot requires explicit bridge state and arrays', () => {
  assert.equal(validateSnapshot({ schemaVersion: 1, bridge: { state: 'ready' }, requests: [], results: [] }).ok, true);
  assert.equal(validateSnapshot({ schemaVersion: 1, requests: [], results: [] }).ok, false);
  assert.equal(validateSnapshot(null).ok, false);
});

test('decision rejects empty reply and unknown decision', () => {
  assert.equal(validateDecision({ decision: 'deny', requestId: 'r1' }).ok, true);
  assert.equal(validateDecision({ decision: 'reply', requestId: 'r1', text: '  ' }).ok, false);
  assert.equal(validateDecision({ decision: 'allow-forever', requestId: 'r1' }).ok, false);
});
