import test from 'node:test';
import assert from 'node:assert/strict';
import { installQoder, removeQoder } from '../src/install-qoder.mjs';

const commands = {
  preToolUse: { command: 'node', args: ['pre.mjs'] },
  permission: { command: 'node', args: ['permission.mjs'] },
  stop: { command: 'node', args: ['stop.mjs'] }
};

test('Qoder hook installer adds all three events and preserves unrelated settings', async () => {
  const config = {
    model: { name: 'test' },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'other.sh' }] }] }
  };
  const result = await installQoder({ config, ...commands });
  assert.equal(result.config.model.name, 'test');
  assert.equal(result.config.hooks.PreToolUse.length, 2);
  assert.equal(result.config.hooks.PermissionRequest.length, 1);
  assert.equal(result.config.hooks.Stop.length, 1);
  assert.equal(result.config.hooks.PermissionRequest[0].matcher, '*');
  assert.equal(result.config.hooks.PermissionRequest[0].hooks[0].args.includes('permission.mjs'), true);
  assert.equal(result.changed, true);
});

test('Qoder hook installer replaces only its own groups', async () => {
  const first = await installQoder({ config: {}, ...commands });
  const second = await installQoder({ config: first.config, ...commands, stop: { command: 'node', args: ['stop-new.mjs'] } });
  assert.equal(second.changed, true);
  assert.deepEqual(second.config.hooks.Stop[0].hooks[0].args, ['stop-new.mjs']);
  assert.equal(second.config.hooks.Stop.length, 1);
  const third = await installQoder({ config: second.config, ...commands, stop: { command: 'node', args: ['stop-new.mjs'] } });
  assert.equal(third.changed, false);
});

test('Qoder hook uninstall leaves unrelated events untouched', async () => {
  const unrelated = { matcher: 'other', hooks: [{ type: 'command', command: 'keep.sh' }] };
  const installed = await installQoder({
    config: { hooks: { PreToolUse: [structuredClone(unrelated)] } },
    ...commands
  });
  const removed = await removeQoder({ config: installed.config, ...commands });
  assert.equal(removed.changed, true);
  assert.deepEqual(removed.config.hooks.PreToolUse, [unrelated]);
  assert.equal(removed.config.hooks.PermissionRequest, undefined);
  assert.equal(removed.config.hooks.Stop, undefined);
});
