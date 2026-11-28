import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { findCandidate, recordCandidate, readEvents, recordEvent } from '../qoder/candidates.mjs';

let now = 1000;
test('a pre-tool-use candidate can later supply the missing tool call id', async () => {
  const file = await fileLocation();
  try {
    const pre = {
      session_id: 's', tool_use_id: 'call-1', tool_name: 'Bash',
      tool_input: { command: 'pwd' }, cwd: 'C:/work'
    };
    const request = {
      session_id: 's', tool_name: 'Bash',
      tool_input: { command: 'pwd' }, cwd: 'C:/work'
    };
    await recordCandidate(file, pre, { now: () => now, ttlMs: 10000 });
    const candidate = await findCandidate(file, request, { now: () => now });
    assert.equal(candidate.callId, 'call-1');
    assert.equal((await readFile(file, 'utf8')).trim().split('\n').length, 1);
    assert.match(await readFile(file, 'utf8'), /"consumed":true/);
  } finally { await rm(path.dirname(file), { recursive: true, force: true }); }
});

test('identical unmatched candidates are never guessed', async () => {
  const file = await fileLocation();
  try {
    const event = {
      session_id: 's', tool_name: 'Bash', tool_input: { command: 'pwd' }, cwd: 'C:/work'
    };
    await recordCandidate(file, { ...event, tool_use_id: 'a' }, { now: () => now });
    await recordCandidate(file, { ...event, tool_use_id: 'b' }, { now: () => now });
    assert.equal(await findCandidate(file, event, { now: () => now }), null);
  } finally { await rm(path.dirname(file), { recursive: true, force: true }); }
});

test('candidate files stay bounded and expired records disappear', async () => {
  const file = await fileLocation();
  try {
    for (let index = 0; index < 250; index++) {
      await recordCandidate(file, {
        session_id: `s${index}`, tool_use_id: `c${index}`, tool_name: 'Bash',
        tool_input: { command: `echo ${index}` }, cwd: 'C:/work'
      }, { now: () => now, ttlMs: 10 });
    }
    assert.equal((await readFile(file, 'utf8')).trim().split('\n').filter(Boolean).length <= 200, true);
    now += 20;
    await recordCandidate(file, {
      session_id: 'new', tool_use_id: 'new-call', tool_name: 'Bash',
      tool_input: { command: 'echo new' }, cwd: 'C:/work'
    }, { now: () => now, ttlMs: 10000 });
    const rows = (await readFile(file, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sessionId, 'new');
    assert.ok(rows[0].expiresAt > now);
  } finally { await rm(path.dirname(file), { recursive: true, force: true }); }
});

test('completion events identify their Harness source', async () => {
  const file = await fileLocation();
  try {
    for (const harness of ['qoder', 'codex', 'zcode']) {
      await recordEvent(file, {
        session_id: `s-${harness}`, stop_hook_active: false, last_assistant_message: `完成了 ${harness}`
      }, { harness, now: () => now, ttlMs: 100 });
    }
    const events = await readEvents(file, { now: () => now });
    assert.deepEqual(events.map(event => [event.harness, event.sourceLabel]), [
      ['qoder', 'Qoder CN'], ['codex', 'Codex'], ['zcode', 'ZCode']
    ]);
    assert.equal(events[0].title, 'Qoder CN 任务完成');
  } finally { await rm(path.dirname(file), { recursive: true, force: true }); }
});

test('completion events are bounded and expire when bridge reads them', async () => {
  const file = await fileLocation();
  try {
    await recordEvent(file, {
      session_id: 's', stop_hook_active: false, last_assistant_message: '任务完成', cwd: 'C:/work'
    }, { now: () => now, ttlMs: 100 });
    assert.equal((await readEvents(file, { now: () => now })).length, 1);
    now += 101;
    assert.equal((await readEvents(file, { now: () => now })).length, 0);
  } finally { await rm(path.dirname(file), { recursive: true, force: true }); }
});

async function fileLocation() {
  return path.join(await mkdtemp(path.join(os.tmpdir(), 'qoder-bridge-')), 'file.jsonl');
}
