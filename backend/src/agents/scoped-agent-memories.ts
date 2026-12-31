import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { PrivacyService } from '../privacy/privacy.service';
import type { AgentConversationScope } from './scoped-agent-conversations';

export type AgentMemoryType = 'user' | 'organization';

@Injectable()
export class ScopedAgentMemories {
  constructor(private readonly prisma: PrismaService, private readonly privacy: PrivacyService) {}

  async list(scope: AgentConversationScope) {
    return this.prisma.plugorAgentMemory.findMany({
      where: {
        orgId: scope.orgId,
        agentId: scope.agentId,
        OR: [
          ...(scope.principalType === 'user' ? [{ scopeType: 'user', scopeId: scope.principalId }] : []),
          { scopeType: 'organization', scopeId: scope.orgId },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { id: true, scopeType: true, title: true, content: true, updatedAt: true },
    });
  }

  async context(scope: AgentConversationScope): Promise<string[]> {
    const [personal, organizational] = await Promise.all([
      scope.principalType === 'user' ? this.prisma.plugorAgentMemory.findMany({
        where: { orgId: scope.orgId, agentId: scope.agentId, scopeType: 'user', scopeId: scope.principalId },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { title: true, content: true },
      }) : Promise.resolve([]),
      this.prisma.plugorAgentMemory.findMany({
        where: { orgId: scope.orgId, agentId: scope.agentId, scopeType: 'organization', scopeId: scope.orgId },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { title: true, content: true },
      }),
    ]);
    let remaining = 4000;
    const output: string[] = [];
    for (const [label, rows] of [['Pessoal', personal], ['Organizacional', organizational]] as const) {
      for (const memory of rows) {
        if (remaining <= 0) break;
        const value = `${label}: ${memory.title ? `${memory.title} - ` : ''}${memory.content}`;
        const text = this.privacy.mask(value).masked.slice(0, Math.min(600, remaining));
        if (text) {
          output.push(text);
          remaining -= text.length;
        }
      }
    }
    return output;
  }

  async create(
    scope: AgentConversationScope,
    createdByUserId: string,
    input: { scopeType: AgentMemoryType; title?: string; content: string },
  ) {
    if (scope.principalType !== 'user') throw new ForbiddenException('Somente usuários podem gerenciar memórias do agente.');
    if (input.scopeType !== 'user' && input.scopeType !== 'organization') {
      throw new BadRequestException('Escopo de memória inválido.');
    }
    if (typeof input.content !== 'string' || !input.content.trim() || input.content.length > 2000) {
      throw new BadRequestException('A memória deve ter entre 1 e 2000 caracteres.');
    }
    if (input.title !== undefined && (typeof input.title !== 'string' || input.title.length > 120)) {
      throw new BadRequestException('O título da memória excede 120 caracteres.');
    }
    const content = this.privacy.mask(input.content.trim()).masked.trim();
    const title = input.title ? this.privacy.mask(input.title.trim()).masked.trim() : null;
    if (!content) throw new BadRequestException('A memória não contém texto após a validação de privacidade.');
    const scopeId = input.scopeType === 'user' ? scope.principalId : scope.orgId;
    const count = await this.prisma.plugorAgentMemory.count({
      where: {
        scopeType: input.scopeType,
        scopeId,
        orgId: scope.orgId,
        agentId: scope.agentId,
      },
    });
    if (count >= 20) throw new BadRequestException('Este escopo já atingiu o limite de 20 memórias para o agente.');
    return this.prisma.plugorAgentMemory.create({
      data: {
        scopeType: input.scopeType,
        scopeId,
        ownerUserId: input.scopeType === 'user' ? scope.principalId : null,
        orgId: scope.orgId,
        agentId: scope.agentId,
        createdByUserId,
        title,
        content,
      },
      select: { id: true, scopeType: true, title: true, content: true, updatedAt: true },
    });
  }

  async get(scope: AgentConversationScope, id: string): Promise<{ id: string; scopeType: AgentMemoryType }> {
    const memory = await this.prisma.plugorAgentMemory.findFirst({
      where: {
        id,
        orgId: scope.orgId,
        agentId: scope.agentId,
        OR: [
          ...(scope.principalType === 'user' ? [{ scopeType: 'user', scopeId: scope.principalId }] : []),
          { scopeType: 'organization', scopeId: scope.orgId },
        ],
      },
      select: { id: true, scopeType: true },
    });
    if (!memory) throw new NotFoundException('Memória do agente não encontrada.');
    if (memory.scopeType !== 'user' && memory.scopeType !== 'organization') {
      throw new Error('Invalid stored agent memory scope');
    }
    return { id: memory.id, scopeType: memory.scopeType };
  }

  async delete(scope: AgentConversationScope, id: string, scopeType: AgentMemoryType): Promise<boolean> {
    if (scope.principalType !== 'user') throw new ForbiddenException('Somente usuários podem excluir memórias do agente.');
    const result = await this.prisma.plugorAgentMemory.deleteMany({
      where: {
        id,
        orgId: scope.orgId,
        agentId: scope.agentId,
        scopeType,
        scopeId: scopeType === 'user' ? scope.principalId : scope.orgId,
      },
    });
    return result.count === 1;
  }
}
