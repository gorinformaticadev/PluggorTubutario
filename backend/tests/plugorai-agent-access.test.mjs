import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentCatalog, TRIBUTAI_AGENT } from '../dist/agents/agent-catalog.js';
import { canAccessAgent } from '../dist/agents/agent-access-policy.js';

const grant = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', actions: ['chat', 'execute_tool'], active: true };
const request = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'chat' };

test('PlugorAi catalog includes TributAi as configurable specialization', () => {
  const catalog = new AgentCatalog();
  assert.equal(catalog.get('tributai').name, 'TributAi');
  assert.equal(catalog.listEnabled().length, 1);
});

test('agent access denies by default and requires explicit matching grant', () => {
  assert.equal(canAccessAgent(request, TRIBUTAI_AGENT, []), false);
  assert.equal(canAccessAgent(request, TRIBUTAI_AGENT, [grant]), true);
  assert.equal(canAccessAgent({ ...request, orgId: 'o2' }, TRIBUTAI_AGENT, [grant]), false);
  assert.equal(canAccessAgent({ ...request, principalId: 'u2' }, TRIBUTAI_AGENT, [grant]), false);
});

test('external application cannot reuse user grant', () => {
  assert.equal(canAccessAgent({ ...request, principalType: 'application' }, TRIBUTAI_AGENT, [grant]), false);
});

test('tool execution requires both grant and agent tool allowlist', () => {
  assert.equal(canAccessAgent({ ...request, action: 'execute_tool', tool: 'fiscal_evidence' }, TRIBUTAI_AGENT, [grant]), true);
  assert.equal(canAccessAgent({ ...request, action: 'execute_tool', tool: 'delete_invoice' }, TRIBUTAI_AGENT, [grant]), false);
});

test('disabled agents and grants cannot be accessed', () => {
  assert.equal(canAccessAgent(request, { ...TRIBUTAI_AGENT, enabled: false }, [grant]), false);
  assert.equal(canAccessAgent(request, TRIBUTAI_AGENT, [{ ...grant, active: false }]), false);
});
