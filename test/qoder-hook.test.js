import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { buildApprovalRequest, formatHookOutput, handleHookEvent } from '../qoder/hook.mjs';
import { recordCandidate } from '../qoder/candidates.mjs';

const pre = {
  hook_event_name: 'PreToolUse',
  session_id: 's', tool_use_id: 'call-1', tool_name: 'Bash',
  tool_input: { command: 'pwd' }, cwd: 'C:/work'
};
const request = {
  hook_event_name: 'PermissionRequest',
  session_id: 's', tool_name: 'Bash',
  tool_input: { command: 'pwd' }, cwd: 'C:/work', permission_suggestions: []
};

test('Qoder approval binds the session to the PreToolUse call id', async () => {
  const value = buildApprovalRequest(request, { callId: 'call-1' });
  assert.equal(value.harness, 'qoder');
  assert.equal(value.sessionId, 's');
  assert.equal(value.callId, 'call-1');
  assert.equal(value.operation.command, 'pwd');
});

test('Qoder returns only an explicit allow or deny to the hook protocol', () => {
  assert.deepEqual(formatHookOutput({ decision: 'allow' }), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } }
  });
  assert.equal(formatHookOutput({ decision: 'deny' }).hookSpecificOutput.decision.behavior, 'deny');
  assert.equal(formatHookOutput({ decision: 'return' }), null);
  assert.equal(formatHookOutput(null), null);
});

test('a missing candidate or bridge leaves Qoder native approval in control', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'qoder-hook-'));
  try {
    const paths = {
      qoderCandidatePath: path.join(dir, 'candidates.jsonl'),
      qoderEventPath: path.join(dir, 'events.jsonl'),
      livePath: path.join(dir, 'missing-live.json')
    };
    assert.equal(await handleHookEvent(request, { paths }), null);
    await recordCandidate(paths.qoderCandidatePath, pre);
    assert.equal(await handleHookEvent(request, { paths }), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('PreToolUse and Stop hooks write local bridge inputs without deciding', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'qoder-hook-'));
  try {
    const paths = {
      qoderCandidatePath: path.join(dir, 'candidates.jsonl'),
      qoderEventPath: path.join(dir, 'events.jsonl'),
      livePath: path.join(dir, 'missing-live.json')
    };
    assert.equal(await handleHookEvent(pre, { paths }), null);
    assert.equal(await handleHookEvent({ ...pre, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: '完成了' }, { paths }), null);
    assert.match(await readFileText(paths.qoderCandidatePath), /call-1/);
    assert.match(await readFileText(paths.qoderEventPath), /任务完成/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

async function readFileText(file) {
  const { readFile } = await import('node:fs/promises');
  return readFile(file, 'utf8');
}
