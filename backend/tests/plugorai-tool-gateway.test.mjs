import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentToolGateway } from '../dist/agents/agent-tool-gateway.js';

const access = { principalType: 'user', principalId: 'u1', orgId: 'org1', agentId: 'tributai', action: 'execute_tool', tool: 'lookup' };
const tool = (run, validateInput = (input) => input) => ({ name: 'lookup', readOnly: true, validateInput, run });

test('tool gateway authorizes before executing and passes trusted context', async () => {
  let received;
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [tool(async (args, ctx) => { received = { args, ctx }; return 'ok'; })]);
  assert.equal(await gateway.execute({ access, toolName: 'lookup', arguments: { q: 'test' } }), 'ok');
  assert.deepEqual(received.ctx, { orgId: 'org1', principalId: 'u1', agentId: 'tributai' });
});

test('tool gateway denies before calling tool when access fails', async () => {
  let called = false;
  const gateway = new AgentToolGateway({ assertAllowed: async () => { throw new Error('Access denied'); } }, [tool(async () => { called = true; })]);
  await assert.rejects(() => gateway.execute({ access, toolName: 'lookup', arguments: {} }));
  assert.equal(called, false);
});

test('tool gateway rejects mismatched action and tool identity', async () => {
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [tool(async () => 'ok')]);
  await assert.rejects(() => gateway.execute({ access: { ...access, tool: 'other' }, toolName: 'lookup', arguments: {} }), /Access denied/);
  await assert.rejects(() => gateway.execute({ access: { ...access, action: 'chat' }, toolName: 'lookup', arguments: {} }), /Access denied/);
});

test('tool gateway rejects write-capable, duplicate, or unvalidated tools', () => {
  assert.throws(() => new AgentToolGateway({}, [{ ...tool(async () => {}), readOnly: false }]));
  assert.throws(() => new AgentToolGateway({}, [tool(async () => {}), tool(async () => {})]));
  assert.throws(() => new AgentToolGateway({}, [{ name: 'lookup', readOnly: true, run: async () => {} }]));
});

test('tool gateway does not leak sensitive tool exceptions', async () => {
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [tool(async () => { throw new Error('secret-token-123'); })]);
  await assert.rejects(() => gateway.execute({ access, toolName: 'lookup', arguments: {} }), (error) => error.message === 'Tool execution failed');
});

test('tool gateway rejects oversized input before tool invocation', async () => {
  let called = false;
  const gateway = new AgentToolGateway({ assertAllowed: async () => ({}) }, [tool(async () => { called = true; })]);
  await assert.rejects(() => gateway.execute({ access, toolName: 'lookup', arguments: { data: 'x'.repeat(20000) } }), /Tool execution failed/);
  assert.equal(called, false);
});

test('tool gateway rejects invalid input and oversized results', async () => {
  const invalid = new AgentToolGateway({ assertAllowed: async () => ({}) }, [tool(async () => 'ok', () => { throw new Error('private schema'); })]);
  await assert.rejects(() => invalid.execute({ access, toolName: 'lookup', arguments: {} }), /Tool execution failed/);
  const oversized = new AgentToolGateway({ assertAllowed: async () => ({}) }, [tool(async () => 'x'.repeat(70000))]);
  await assert.rejects(() => oversized.execute({ access, toolName: 'lookup', arguments: {} }), /Tool execution failed/);
});
