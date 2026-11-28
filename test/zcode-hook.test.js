import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApprovalRequest, formatHookOutput } from '../zcode/hook.mjs';

test('ZCode permission payload maps to a complete bound request', () => {
  const request = buildApprovalRequest({
    hook_event_name: 'PermissionRequest',
    session_id: 'ses_1',
    tool_use_id: 'call_1',
    tool_name: 'Bash',
    tool_input: { command: 'pwd' },
    cwd: 'C:\\work'
  });
  assert.equal(request.harness, 'zcode');
  assert.equal(request.sessionId, 'ses_1');
  assert.equal(request.callId, 'call_1');
  assert.equal(request.tool, 'Bash');
  assert.deepEqual(request.operation, { command: 'pwd' });
});

test('ZCode hook only emits allow or deny and falls back for no decision', () => {
  assert.deepEqual(formatHookOutput({ decision: 'allow' }), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } }
  });
  assert.deepEqual(formatHookOutput({ decision: 'deny' }), {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'deny', message: '已在岛仔中拒绝此次请求' }
    }
  });
  assert.equal(formatHookOutput(null), null);
  assert.equal(formatHookOutput({ decision: 'return' }), null);
});
