import test from 'node:test';
import assert from 'node:assert/strict';
import { installCodex, removeCodex } from '../src/install-codex.mjs';

test('owned hook group is merged once and remove preserves others', async () => {
  const config = {
    hooks: {
      PermissionRequest: [{ hooks: [{ type: 'command', command: 'other' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'keep-stop' }] }]
    }
  };
  const args = { config, command: 'node C:\\kit\\hook.mjs', hookPath: 'C:\\kit\\hook.mjs' };
  const installed = await installCodex(args);
  assert.equal(installed.config.hooks.PermissionRequest.length, 2);
  assert.equal(installed.config.hooks.Stop.length, 2);
  const again = await installCodex({ ...args, config: structuredClone(installed.config) });
  assert.equal(again.changed, false);
  const removed = await removeCodex({ config: structuredClone(again.config), hookPath: 'C:\\kit\\hook.mjs' });
  assert.equal(removed.config.hooks.PermissionRequest[0].hooks[0].command, 'other');
  assert.equal(removed.config.hooks.Stop[0].hooks[0].command, 'keep-stop');
});

test('repeated owned groups collapse to one', async () => {
  const group = { matcher: 'daozai-agent-approvals', hooks: [{ type: 'command', command: 'old', timeout: 21605 }] };
  const config = { hooks: { PermissionRequest: [group, structuredClone(group)] } };
  const result = await installCodex({ config, command: 'new', hookPath: 'hook.mjs' });
  assert.equal(result.config.hooks.PermissionRequest.length, 1);
  assert.equal(result.config.hooks.PermissionRequest[0].hooks[0].command, 'new');
});
