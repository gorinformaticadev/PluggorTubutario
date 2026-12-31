import { Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { ChatTurn } from '../rag/rag.service';
import type { PlugorAiAnswer } from './plugorai-engine';

export interface AgentConversationScope {
  principalType: 'user' | 'application';
  principalId: string;
  orgId: string;
  agentId: string;
}

@Injectable()
export class ScopedAgentConversations {
  constructor(private readonly prisma: PrismaService) {}

  async open(
    scope: AgentConversationScope,
    conversationId: string | undefined,
    maskedQuestion: string,
  ): Promise<{ id: string; history: ChatTurn[] }> {
    const identity = {
      principalType: scope.principalType,
      principalId: scope.principalId,
      orgId: scope.orgId,
      agentId: scope.agentId,
    };
    const conversation = conversationId
      ? await this.prisma.plugorAgentConversation.findFirst({ where: { id: conversationId, ...identity } })
      : await this.prisma.plugorAgentConversation.create({
          data: {
            ...identity,
            userId: scope.principalType === 'user' ? scope.principalId : null,
            title: maskedQuestion.slice(0, 80) || 'Conversa com agente',
          },
        });
    if (!conversation) throw new NotFoundException('Conversa não encontrada.');
    const messages = await this.prisma.plugorAgentMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { position: 'desc' },
      take: 6,
      select: { role: true, content: true },
    });
    return {
      id: conversation.id,
      history: messages.reverse().flatMap((message) =>
        message.role === 'user' || message.role === 'assistant'
          ? [{ role: message.role, content: message.content }]
          : [],
      ),
    };
  }

  async addUserMessage(conversationId: string, maskedQuestion: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.plugorAgentConversation.update({
        where: { id: conversationId },
        data: { messageCount: { increment: 1 }, updatedAt: new Date() },
        select: { messageCount: true },
      });
      await tx.plugorAgentMessage.create({
        data: {
          conversationId,
          position: conversation.messageCount,
          role: 'user',
          content: maskedQuestion.slice(0, 8000),
        },
      });
    });
  }

  async addAnswer(conversationId: string, answer: PlugorAiAnswer): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.plugorAgentConversation.update({
        where: { id: conversationId },
        data: { messageCount: { increment: 1 }, updatedAt: new Date() },
        select: { messageCount: true },
      });
      await tx.plugorAgentMessage.create({
        data: {
          conversationId,
          position: conversation.messageCount,
          role: 'assistant',
          content: answer.answer.slice(0, 16000),
          sources: JSON.stringify(answer.sources),
        },
      });
    });
  }

  async list(scope: AgentConversationScope): Promise<{ id: string; title: string; updatedAt: Date }[]> {
    return this.prisma.plugorAgentConversation.findMany({
      where: scope,
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { id: true, title: true, updatedAt: true },
    });
  }

  async read(scope: AgentConversationScope, conversationId: string) {
    const conversation = await this.prisma.plugorAgentConversation.findFirst({
      where: { id: conversationId, ...scope },
      select: { id: true, title: true, updatedAt: true },
    });
    if (!conversation) throw new NotFoundException('Conversa não encontrada.');
    const messages = await this.prisma.plugorAgentMessage.findMany({
      where: { conversationId },
      orderBy: { position: 'asc' },
      take: 100,
      select: { role: true, content: true, sources: true, createdAt: true },
    });
    return {
      ...conversation,
      messages: messages.flatMap((message) => {
        if (message.role !== 'user' && message.role !== 'assistant') return [];
        let sources: PlugorAiAnswer['sources'] = [];
        if (message.sources) {
          try {
            const parsed: unknown = JSON.parse(message.sources);
            if (Array.isArray(parsed)) {
              sources = parsed.filter((source) =>
                source && typeof source.id === 'string' && typeof source.title === 'string' &&
                (source.url === null || typeof source.url === 'string'),
              );
            }
          } catch {
            sources = [];
          }
        }
        return [{ role: message.role, content: message.content, sources, createdAt: message.createdAt }];
      }),
    };
  }

  async delete(scope: AgentConversationScope, conversationId: string): Promise<boolean> {
    const result = await this.prisma.plugorAgentConversation.deleteMany({
      where: { id: conversationId, ...scope },
    });
    return result.count === 1;
  }
}
