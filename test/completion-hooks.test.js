import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { handleHookEvent as codex } from '../codex/hook.mjs';
import { handleHookEvent as zcode } from '../zcode/hook.mjs';

test('Codex Stop writes a source-labeled completion event without deciding', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'codex-stop-'));
  try {
    const paths = { eventPath: path.join(dir, 'events.jsonl'), livePath: path.join(dir, 'missing.json') };
    assert.equal(await codex({
      hook_event_name: 'Stop', session_id: 's', stop_hook_active: false,
      last_assistant_message: 'Codex 已完成', cwd: 'C:/work'
    }, { paths }), null);
    assert.match(await readFile(paths.eventPath, 'utf8'), /"harness":"codex".*"sourceLabel":"Codex"/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ZCode Stop writes a source-labeled completion event without deciding', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'zcode-stop-'));
  try {
    const paths = { eventPath: path.join(dir, 'events.jsonl'), livePath: path.join(dir, 'missing.json') };
    assert.equal(await zcode({
      hook_event_name: 'Stop', session_id: 's', stop_hook_active: false,
      last_assistant_message: 'ZCode 已完成', cwd: 'C:/work'
    }, { paths }), null);
    assert.match(await readFile(paths.eventPath, 'utf8'), /"harness":"zcode".*"sourceLabel":"ZCode"/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
