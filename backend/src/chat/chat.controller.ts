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
  ) {}

  @Post()
  async send(@Body() dto: ChatDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }

    // Autorização de escopo organizacional a partir da sessão.
    let orgId: string | null = dto.orgId ?? null;
    if (orgId) {
      await this.orgs.assertMembership(userId, orgId, 'USER');
    }
    let orgIds: string[] = orgId ? [orgId] : [];

    let conversationId: string | undefined;
    const history: ChatTurn[] = [];
    try {
      if (dto.conversationId) {
        const existing = await this.prisma.conversation.findFirst({
          where: { id: dto.conversationId, userId },
        });
        if (existing) {
          conversationId = existing.id;
          // Validar membership atual da organização da conversa existente.
          if (existing.orgId) {
            await this.orgs.assertMembership(userId, existing.orgId, 'USER');
            orgId = existing.orgId;
          } else {
            orgId = null;
          }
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
      if (!conversationId) {
        const conv = await this.prisma.conversation.create({
          data: { userId, title: dto.message.slice(0, 60), orgId: orgId ?? undefined },
        });
        conversationId = conv.id;
      }
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      });
    } catch {
      conversationId = dto.conversationId;
    }

    if (!orgIds.length) {
      const memberships = await this.orgs.listUserOrgs(userId);
      orgIds = memberships.map((m: any) => m.orgId);
    }
    if (orgId && !orgIds.includes(orgId)) orgIds = [orgId, ...orgIds];
    // Sem org específica: incluir globais implicitamente no RagService (orgId null).
    const context = await this.rag.search(dto.message, 2, history, { orgIds, orgId: orgId ?? undefined });
    const reply = context.length === 0
      ? NO_CONTEXT_REPLY
      : await this.rag.generate(dto.message, context, history);
    const sources = context.map((c) => ({
      title: c.documentTitle,
      url: c.source,
      score: Number(c.score.toFixed(2)),
    }));

    if (conversationId) {
      try {
        await this.prisma.message.createMany({
          data: [
            { conversationId, role: 'user', content: dto.message },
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
