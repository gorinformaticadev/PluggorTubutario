import {
  Body,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Optional,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { ChatTurn, RagService, SearchResult } from '../rag/rag.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrivacyService } from '../privacy/privacy.service';
import { ProposalsService } from '../proposals/proposals.service';
import { detectSmallTalk } from '../ai/small-talk';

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

type AnswerMode = 'base' | 'web' | 'general' | 'direct' | 'none';

@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  private readonly logger = new Logger('ChatController');

  constructor(
    private readonly rag: RagService,
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly privacy: PrivacyService,
    @Optional() private readonly proposals?: ProposalsService,
  ) {}

  /** Resolve a conversa, valida escopo e devolve o historico ja mascarado. */
  private async prepareConversation(
    dto: ChatDto,
    userId: string,
    safeMessage: string,
  ): Promise<{ conversationId: string; history: ChatTurn[]; effectiveOrgId: string | null }> {
    let conversationId: string | undefined;
    const history: ChatTurn[] = [];
    let effectiveOrgId: string | null = null;

    if (dto.conversationId) {
      const existing = await this.prisma.conversation.findFirst({
        where: { id: dto.conversationId, userId },
      });
      if (existing) {
        if (existing.orgId) {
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
            // Privacy Guard tambem no historico: mascaramos apenas em memoria.
            history.push({ role: msg.role, content: this.privacy.mask(msg.content).masked });
          }
        }
      }
    }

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

    return { conversationId, history, effectiveOrgId };
  }

  private async resolveAnswer(
    safeMessage: string,
    history: ChatTurn[],
    effectiveOrgId: string | null,
  ): Promise<{ context: SearchResult[]; webResults: SearchResult[]; mode: AnswerMode }> {
    const orgIds = effectiveOrgId ? [effectiveOrgId] : [];
    // Seleção variável: usa o limite padrão do RAG (RAG_TOP_K) e o orçamento de contexto.
    const context = await this.rag.search(safeMessage, undefined, history, {
      orgIds,
      orgId: effectiveOrgId ?? undefined,
    });
    if (context.length > 0) {
      return { context, webResults: [], mode: 'base' };
    }
    // Sem trecho na base: tenta pesquisa externa automatica.
    if (this.rag && typeof (this.rag as any).searchWeb === 'function') {
      try {
        const webResults = await this.rag.searchWeb(safeMessage);
        if (webResults.length > 0) {
          return { context: [], webResults, mode: 'web' };
        }
      } catch {
        // segue para resposta geral
      }
    }
    return { context: [], webResults: [], mode: 'general' };
  }

  private mapSources(context: SearchResult[], webResults: SearchResult[]) {
    const all = [...context, ...webResults];
    return all.map((c) => ({
      title: c.documentTitle,
      url: c.source,
      score: Number(c.score.toFixed(2)),
      kind: c.kind ?? (c.documentType === 'web' ? 'web' : 'base'),
    }));
  }

  private async proposeKnowledge(
    userId: string,
    conversationId: string | undefined,
    effectiveOrgId: string | null,
    safeMessage: string,
    reply: string,
    mode: AnswerMode,
    sources: ReturnType<ChatController['mapSources']>,
  ): Promise<string | undefined> {
    if (!this.proposals || (mode !== 'web' && mode !== 'general')) {
      return undefined;
    }
    // Conversa social não deve gerar proposta de conhecimento.
    if (detectSmallTalk(safeMessage)) {
      return undefined;
    }
    try {
      const created = await this.proposals.create({
        userId,
        orgId: effectiveOrgId,
        conversationId: conversationId ?? null,
        origin: mode,
        title: safeMessage.slice(0, 120),
        content: reply,
        question: safeMessage,
        sources: sources.map((s) => ({ title: s.title, url: s.url, kind: s.kind })),
      });
      return (created as any)?.id;
    } catch (err) {
      this.logger.warn(`Falha ao propor conhecimento: ${err instanceof Error ? err.message : 'erro'}`);
      return undefined;
    }
  }

  /** Personalidade ativa (perfil salvo localmente). */
  private async loadPersona(): Promise<string | undefined> {
    const rag: any = this.rag;
    if (typeof rag?.personaPrompt !== 'function') return undefined;
    try {
      return await rag.personaPrompt();
    } catch {
      return undefined;
    }
  }

  private async produceText(
    safeMessage: string,
    history: ChatTurn[],
    context: SearchResult[],
    webResults: SearchResult[],
    mode: AnswerMode,
    persona?: string,
  ): Promise<string> {
    if (mode === 'direct') {
      if (typeof (this.rag as any).generateDirect === 'function') {
        return this.rag.generateDirect(safeMessage, history, persona);
      }
      if (typeof (this.rag as any).generateGeneral === 'function') {
        return this.rag.generateGeneral(safeMessage, history, persona);
      }
      return NO_CONTEXT_REPLY;
    }
    if (mode === 'base' && context.length > 0) {
      return this.rag.generate(safeMessage, context, history, persona);
    }
    if (mode === 'web' && webResults.length > 0) {
      if (typeof (this.rag as any).generateFromWeb === 'function') {
        return this.rag.generateFromWeb(safeMessage, webResults, history, persona);
      }
      return this.rag.generate(safeMessage, webResults, history, persona);
    }
    if (mode === 'general' && typeof (this.rag as any).generateGeneral === 'function') {
      return this.rag.generateGeneral(safeMessage, history, persona);
    }
    return NO_CONTEXT_REPLY;
  }

  private async persistMessages(conversationId: string, safeMessage: string, reply: string, context: SearchResult[], webResults: SearchResult[]): Promise<boolean> {
    try {
      await this.prisma.message.createMany({
        data: [
          { conversationId, role: 'user', content: safeMessage },
          {
            conversationId,
            role: 'assistant',
            content: reply,
            sources: [...context, ...webResults].map((c) => c.chunkId).join(','),
          },
        ],
      });
      return true;
    } catch (err) {
      const e = err as { name?: string; code?: string | number };
      const code = e?.code !== undefined ? String(e.code) : 'desconhecido';
      this.logger.error(`Falha ao persistir mensagens da conversa ${conversationId} (tipo=${e?.name ?? 'erro'}, codigo=${code}).`);
      return false;
    }
  }

  @Post()
  async send(@Body() dto: ChatDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }

    // Privacy Guard: mascara dados sensiveis antes de buscar, enviar ao modelo e persistir.
    const safeMessage = this.privacy.mask(dto.message).masked;
    const { conversationId, history, effectiveOrgId } = await this.prepareConversation(dto, userId, safeMessage);

    const persona = await this.loadPersona();
    const smallTalk = detectSmallTalk(safeMessage);
    const { context, webResults, mode } = smallTalk
      ? { context: [] as SearchResult[], webResults: [] as SearchResult[], mode: 'direct' as AnswerMode }
      : await this.resolveAnswer(safeMessage, history, effectiveOrgId);
    const rawReply = await this.produceText(safeMessage, history, context, webResults, mode, persona);
    const reply = this.privacy.mask(rawReply).masked;
    const sources = this.mapSources(context, webResults);

    const persisted = await this.persistMessages(conversationId, safeMessage, reply, context, webResults);
    const proposalId = await this.proposeKnowledge(
      userId,
      conversationId,
      effectiveOrgId,
      safeMessage,
      reply,
      mode,
      sources,
    );
    return { reply, conversationId, sources, persisted, mode, ...(proposalId ? { proposalId } : {}) };
  }

  @Post('stream')
  async stream(@Body() dto: ChatDto, @Req() req: RequestLike, @Res() res: any) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    const writeEvent = (event: string, data: Record<string, unknown>) => {
      try {
        res.write(`data: ${JSON.stringify({ event, ...data })}\n\n`);
      } catch {
        // conexao encerrada pelo cliente
      }
    };

    const userId = String(req.user?.id ?? '');
    if (!userId) {
      writeEvent('error', { message: 'Não autenticado.' });
      res.end();
      return;
    }

    try {
      const safeMessage = this.privacy.mask(dto.message).masked;
      const { conversationId, history, effectiveOrgId } = await this.prepareConversation(dto, userId, safeMessage);
      writeEvent('meta', { conversationId });

      const persona = await this.loadPersona();
      const smallTalk = detectSmallTalk(safeMessage);
      const { context, webResults, mode } = smallTalk
        ? { context: [] as SearchResult[], webResults: [] as SearchResult[], mode: 'direct' as AnswerMode }
        : await this.resolveAnswer(safeMessage, history, effectiveOrgId);
      const sources = this.mapSources(context, webResults);
      writeEvent('sources', { sources, mode });

      let rawReply = '';
      const ragAny: any = this.rag;
      const usingStream = typeof ragAny.streamReply === 'function';
      if (usingStream) {
        let messages: any[] | null = null;
        if (mode === 'base') messages = this.rag.buildContextMessages(safeMessage, context, history, persona);
        else if (mode === 'web') messages = this.rag.buildWebMessages(safeMessage, webResults, history, persona);
        else if (mode === 'general') messages = this.rag.buildGeneralMessages(safeMessage, history, persona);
        else if (mode === 'direct' && typeof ragAny.buildDirectMessages === 'function') {
          messages = ragAny.buildDirectMessages(safeMessage, history, persona);
        }
        if (messages && messages.length > 0) {
          const purpose = mode === 'base' ? 'chat_base' : mode === 'web' ? 'chat_web' : 'chat_general';
          for await (const token of this.rag.streamReply(messages, purpose)) {
            rawReply += token;
            writeEvent('token', { token: this.privacy.mask(token).masked });
          }
        }
      }
      if (!rawReply) {
        const text = await this.produceText(safeMessage, history, context, webResults, mode, persona);
        rawReply = text;
        writeEvent('token', { token: this.privacy.mask(text).masked });
      }
      const reply = this.privacy.mask(rawReply).masked;
      const persisted = await this.persistMessages(conversationId, safeMessage, reply, context, webResults);
      const proposalId = await this.proposeKnowledge(
        userId,
        conversationId,
        effectiveOrgId,
        safeMessage,
        reply,
        mode,
        sources,
      );
      writeEvent('done', {
        reply,
        conversationId,
        sources,
        mode,
        persisted,
        ...(proposalId ? { proposalId } : {}),
      });
    } catch (err) {
      this.logger.warn(`Stream falhou: ${err instanceof Error ? err.message : 'erro'}`);
      writeEvent('error', { message: 'Falha ao processar a resposta.' });
    } finally {
      try {
        res.end();
      } catch {
        // ja encerrado
      }
    }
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
