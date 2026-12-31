import type { PrismaService } from '../prisma/prisma.service';

export type AgentUsageOutcome = 'answered' | 'insufficient_evidence' | 'unverified' | 'denied' | 'rate_limited' | 'failed';

/** Record only identity references and outcome, never prompts, tokens or document contents. */
export class AgentUsageAudit {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: { orgId: string; agentId: string; applicationId: string; outcome: AgentUsageOutcome }): Promise<void> {
    if (!input.orgId || !input.agentId || !input.applicationId) throw new Error('Invalid audit context');
    await this.prisma.auditEvent.create({
      data: {
        orgId: input.orgId,
        action: 'plugorai.external.chat',
        resourceType: 'agent',
        resourceId: input.agentId,
        metadata: JSON.stringify({ applicationId: input.applicationId, outcome: input.outcome }),
      },
    });
  }
}
