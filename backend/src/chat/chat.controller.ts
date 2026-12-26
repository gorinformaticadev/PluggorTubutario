import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { ChatTurn, RagService } from '../rag/rag.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrivacyService } from '../privacy/privacy.service';

const NO_CONTEXT_REPLY =
  'Não encontrei informações sobre isso na base de conhecimento cadastrada. ' +
  'Reformule a pergunta ou peça ao administrador para adicionar um documento ou link sobre o assunto.';

class ChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  conversationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;
}

@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private readonly rag: RagService,
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly privacy: PrivacyService,
  ) {}

  @Post()
  async send(@Body() dto: ChatDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }

    // Privacy Guard: mascara dados sensiveis antes de buscar, enviar ao modelo e persistir.
    const safeMessage = this.privacy.mask(dto.message).masked;

    // 1. Resolver conversa existente, se informada.
    let conversationId: string | undefined;
    const history: ChatTurn[] = [];
    let effectiveOrgId: string | null = null;

    if (dto.conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, userId },
      });
      if (existing) {
        // conversa pertence ao usuário (filtro userId acima)
        if (existing.orgId) {
          // 4/5. Validar membership atual na org da conversa
          await this.orgs.assertMembership(userId, existing.orgId, 'USER');
          effectiveOrgId = existing.orgId;
        } else {
          effectiveOrgId = null;
        }
        conversationId = existing.id;
        const previous = await this.prisma.message.findMany({
          where: { conversationId: existing.id },
          orderBy: { createdAt: 'desc' },
          take: 6,
          select: { role: true, content: true },
        });
        for (const msg of previous.reverse()) {
          if (msg.role === 'user' || msg.role === 'assistant') {
            history.push({ role: msg.role, content: msg.content });
          }
        }
      }
    }

    // Se não houver conversa existente, validar orgId do DTO (se informado)
    if (!conversationId) {
      if (dto.orgId) {
        await this.orgs.assertMembership(userId, dto.orgId, 'USER');
        effectiveOrgId = dto.orgId;
      } else {
        effectiveOrgId = null;
      }
      const conv = await this.prisma.conversation.create({
        data: { userId, title: safeMessage.slice(0, 60), orgId: effectiveOrgId ?? undefined },
      });
      conversationId = conv.id;
    }

    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });

    // 6. Calcular orgIds finais somente depois da resolução.
    // Política estrita: apenas a organização selecionada (se houver). Sem org selecionada => apenas documentos globais.
    let orgIds: string[] = [];
    if (effectiveOrgId) {
      orgIds = [effectiveOrgId];
    }

    const context = await this.rag.search(safeMessage, 2, history, { orgIds, orgId: effectiveOrgId ?? undefined });
    const rawReply = context.length === 0
      ? NO_CONTEXT_REPLY
      : await this.rag.generate(safeMessage, context, history);
    const reply = this.privacy.mask(rawReply).masked;
    const sources = context.map((c) => ({
      title: c.documentTitle,
      url: c.source,
      score: Number(c.score.toFixed(2)),
    }));

    if (conversationId) {
      try {
        await this.prisma.message.createMany({
          data: [
            { conversationId, role: 'user', content: safeMessage },
            {
              conversationId,
              role: 'assistant',
              content: reply,
              sources: context.map((c) => c.chunkId).join(','),
            },
          ],
        });
      } catch {
        // A resposta ainda e devolvida mesmo se falhar o historico.
      }
    }
    return { reply, conversationId, sources };
  }

  @Get('conversations')
  async listConversations(@Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }
    const items = await this.prisma.conversation.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    return { conversations: items };
  }

  @Get('conversations/:id')
  async getConversation(@Param('id') id: string, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }
    const conv = await this.prisma.conversation.findFirst({
      where: { id, userId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!conv) {
      throw new NotFoundException('Conversa não encontrada.');
    }
    return { conversation: conv };
  }
}