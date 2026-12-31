import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentToolGateway } from '../dist/agents/agent-tool-gateway.js';

const access = { principalType: 'user', principalId: 'u1', orgId: 'org1', agentId: 'tributai', action: 'execute_tool', tool: 'lookup' };

test('tool gateway authorizes before executing and passes trusted context', async () => {
  let received;
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [{ name: 'lookup', readOnly: true, run: async (args, ctx) => { received = { args, ctx }; return 'ok'; } }]);
  assert.equal(await gateway.execute({ access, toolName: 'lookup', arguments: { q: 'test' } }), 'ok');
  assert.deepEqual(received.ctx, { orgId: 'org1', principalId: 'u1', agentId: 'tributai' });
});

test('tool gateway denies before calling tool when access fails', async () => {
  let called = false;
  const gateway = new AgentToolGateway({ assertAllowed: async () => { throw new Error('Access denied'); } }, [{ name: 'lookup', readOnly: true, run: async () => { called = true; } }]);
  await assert.rejects(() => gateway.execute({ access, toolName: 'lookup', arguments: {} }));
  assert.equal(called, false);
});

test('tool gateway rejects mismatched action and tool identity', async () => {
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [{ name: 'lookup', readOnly: true, run: async () => 'ok' }]);
  await assert.rejects(() => gateway.execute({ access: { ...access, tool: 'other' }, toolName: 'lookup', arguments: {} }), /Access denied/);
  await assert.rejects(() => gateway.execute({ access: { ...access, action: 'chat' }, toolName: 'lookup', arguments: {} }), /Access denied/);
});

test('tool gateway rejects write-capable and duplicate registrations', () => {
  assert.throws(() => new AgentToolGateway({}, [{ name: 'write', readOnly: false, run: async () => {} }]));
  assert.throws(() => new AgentToolGateway({}, [{ name: 'lookup', readOnly: true, run: async () => {} }, { name: 'lookup', readOnly: true, run: async () => {} }]));
});

test('tool gateway does not leak sensitive tool exceptions', async () => {
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [{ name: 'lookup', readOnly: true, run: async () => { throw new Error('secret-token-123'); } }]);
  await assert.rejects(() => gateway.execute({ access, toolName: 'lookup', arguments: {} }), (error) => error.message === 'Tool execution failed');
});
