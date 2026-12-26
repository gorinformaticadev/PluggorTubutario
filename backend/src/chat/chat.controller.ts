import {
  Body,
  Controller,
  Get,
  Logger,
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
  private readonly logger = new Logger('ChatController');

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
            // Privacy Guard tambem no historico: mensagens antigas gravadas antes do
            // guard podem conter dados pessoais em claro. Mascaramos apenas em memoria,
            // sem alterar o registro armazenado. Preserva papel e ordem.
            history.push({ role: msg.role, content: this.privacy.mask(msg.content).masked });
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

    let persisted = true;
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
      } catch (err) {
        // Falha de persistencia e registrada sem expor conteudo sensivel.
        // A resposta e devolvida (disponibilidade), mas o cliente e informado.
        persisted = false;
        const e = err as { name?: string; code?: string | number };
        const code = e?.code !== undefined ? String(e.code) : 'desconhecido';
        this.logger.error(`Falha ao persistir mensagens da conversa ${conversationId} (tipo=${e?.name ?? 'erro'}, codigo=${code}).`);
      }
    }
    return { reply, conversationId, sources, persisted };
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
    // Mascara na leitura para apresentacao; nao altera registros antigos no banco.
    const conversations = items.map((c: any) => ({
      ...c,
      messages: Array.isArray(c.messages)
        ? c.messages.map((m: any) => ({ ...m, content: this.privacy.mask(m.content).masked }))
        : c.messages,
    }));
    return { conversations };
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
    // Mascara na leitura para apresentacao; nao altera registros antigos no banco.
    const conversation = {
      ...conv,
      messages: conv.messages.map((m: any) => ({
        ...m,
        content: this.privacy.mask(m.content).masked,
      })),
    };
    return { conversation };
  }
}