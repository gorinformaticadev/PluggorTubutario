import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentUsageAudit } from '../dist/agents/agent-usage-audit.js';

test('external usage audit stores only minimal metadata and no private question', async () => {
  let saved;
  const audit = new AgentUsageAudit({ auditEvent: { create: async ({ data }) => { saved = data; } } });
  await audit.record({ orgId: 'org1', agentId: 'tributai', applicationId: 'app1', outcome: 'answered' });
  assert.equal(saved.action, 'plugorai.external.chat');
  assert.equal(saved.orgId, 'org1');
  assert.equal(saved.resourceId, 'tributai');
  assert.deepEqual(JSON.parse(saved.metadata), { applicationId: 'app1', outcome: 'answered' });
  assert.ok(!JSON.stringify(saved).includes('Bearer'));
});

test('usage audit fails closed for missing identity', async () => {
  const audit = new AgentUsageAudit({ auditEvent: { create: async () => { throw new Error('unexpected'); } } });
  await assert.rejects(() => audit.record({ orgId: '', agentId: 'tributai', applicationId: 'app1', outcome: 'failed' }), /Invalid audit context/);
});
