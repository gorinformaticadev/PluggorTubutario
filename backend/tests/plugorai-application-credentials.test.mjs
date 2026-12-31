import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueApplicationCredential, verifyApplicationCredential } from '../dist/agents/application-credentials.js';
import { AgentAuthorizationGate } from '../dist/agents/agent-authorization-gate.js';
import { TRIBUTAI_AGENT } from '../dist/agents/agent-catalog.js';

test('API credential is issued once and stored only as a salted hash', () => {
  const issued = issueApplicationCredential('app1', 'org1');
  assert.ok(issued.token.startsWith('pai_'));
  assert.ok(!JSON.stringify(issued.record).includes(issued.token));
  assert.equal(verifyApplicationCredential(issued.token, issued.record), true);
  assert.equal(verifyApplicationCredential(issued.token.slice(0, -1) + (issued.token.endsWith('a') ? 'b' : 'a'), issued.record), false);
});

test('revoked and expired credentials are rejected', () => {
  const issued = issueApplicationCredential('app1', 'org1');
  assert.equal(verifyApplicationCredential(issued.token, { ...issued.record, active: false }), false);
  assert.equal(verifyApplicationCredential(issued.token, { ...issued.record, expiresAt: new Date('2020-01-01') }), false);
});

test('authorization gate checks organization before grants', async () => {
  let grantsRead = false;
  const gate = new AgentAuthorizationGate({
    assertPrincipalOrganization: async () => { throw new Error('not a member'); },
    resolveAgent: async () => TRIBUTAI_AGENT,
    getGrants: async () => { grantsRead = true; return []; },
  });
  await assert.rejects(() => gate.assertAllowed({ principalType: 'user', principalId: 'u', orgId: 'o', agentId: 'tributai', action: 'chat' }));
  assert.equal(grantsRead, false);
});

test('authorization gate denies missing grants', async () => {
  const gate = new AgentAuthorizationGate({
    assertPrincipalOrganization: async () => {},
    resolveAgent: async () => TRIBUTAI_AGENT,
    getGrants: async () => [],
  });
  await assert.rejects(() => gate.assertAllowed({ principalType: 'application', principalId: 'app', orgId: 'o', agentId: 'tributai', action: 'chat' }), /Access denied/);
});
