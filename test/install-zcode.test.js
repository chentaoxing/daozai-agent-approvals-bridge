import test from 'node:test';
import assert from 'node:assert/strict';
import { installZCode, removeZCode } from '../src/install-zcode.mjs';

test('ZCode installer preserves existing events and owns approval and completion groups', async () => {
  const config = {
    hooks: {
      enabled: true,
      events: {
        PreToolUse: [{ hooks: [{ type: 'command', command: 'context-mode pretooluse' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'keep-stop' }] }]
      }
    }
  };
  const args = { config, command: 'node C:\\kit\\zcode\\hook.mjs', hookPath: 'C:\\kit\\zcode\\hook.mjs' };
  const first = await installZCode(args);
  assert.equal(first.config.hooks.events.Stop.length, 2);
  const second = await installZCode({ ...args, config: structuredClone(first.config) });
  assert.equal(second.changed, false);
  assert.equal(second.config.hooks.events.PermissionRequest.length, 1);
  assert.equal(second.config.hooks.events.PreToolUse[0].hooks[0].command, 'context-mode pretooluse');
  assert.equal(second.config.hooks.events.PermissionRequest[0].hooks[0].onError, 'deny');
  assert.equal(second.config.hooks.events.Stop[1].hooks[0].onError, 'continue');
  const removed = await removeZCode({ config: structuredClone(second.config), hookPath: 'C:\\kit\\zcode\\hook.mjs' });
  assert.equal(removed.config.hooks.events.PermissionRequest.length, 0);
  assert.equal(removed.config.hooks.events.Stop.length, 1);
  assert.equal(removed.config.hooks.events.Stop[0].hooks[0].command, 'keep-stop');
  assert.equal(removed.config.hooks.events.PreToolUse.length, 1);
});

test('ZCode installer collapses duplicate owned groups', async () => {
  const group = {
    matcher: 'daozai-agent-approvals',
    hooks: [{ type: 'command', command: 'old', onError: 'deny', timeout: 21605 }]
  };
  const result = await installZCode({
    config: { hooks: { events: { PermissionRequest: [structuredClone(group), structuredClone(group)] } } },
    command: 'new',
    hookPath: 'hook.mjs'
  });
  assert.equal(result.config.hooks.events.PermissionRequest.length, 1);
  assert.equal(result.config.hooks.events.PermissionRequest[0].hooks[0].command, 'new');
});
