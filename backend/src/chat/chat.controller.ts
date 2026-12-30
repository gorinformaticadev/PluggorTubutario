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
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const NO_CONTEXT_REPLY =
  'Não encontrei informações sobre isso na base de conhecimento cadastrada. ' +
  'Reformule a pergunta ou peça ao administrador para adicionar um documento ou link sobre o assunto.';

type AttachmentInput = {
  name?: string;
  mimeType?: string;
  data?: string;
};

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

class ChatDto {
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  message?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  conversationId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;

  @IsOptional()
  attachments?: AttachmentInput[];
}

function decodeDataUrl(dataUrl: string): { mimeType: string; buffer: Buffer } | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl || '');
  if (!match) return null;
  const mimeType = (match[1] || 'application/octet-stream').toLowerCase();
  const isBase64 = Boolean(match[2]);
  try {
    const buffer = isBase64 ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
    if (buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) return null;
    return { mimeType, buffer };
  } catch {
    return null;
  }
}

function decodeTextBuffer(buffer: Buffer): string {
  const utf8 = buffer.toString('utf8').replace(/^\uFEFF/, '');
  // Detecta UTF-16 com BOM ou muitos bytes nulos.
  if (utf8.includes('\u0000')) {
    const utf16le = buffer.toString('utf16le').replace(/^\uFEFF/, '');
    if (!utf16le.includes('\u0000')) return utf16le;
  }
  return utf8;
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tributai-attach-'));
  const file = path.join(dir, 'input.pdf');
  try {
    await fs.writeFile(file, buffer);
    const { stdout } = await execFileAsync('pdftotext', ['-layout', file, '-'], { timeout: 30000, maxBuffer: 10 * 1024 * 1024 });
    return String(stdout || '').trim();
  } catch {
    return '';
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function extractDocxText(buffer: Buffer): Promise<string> {
  try {
    // .docx é um ZIP; extrai o document.xml via unzip do sistema quando disponível.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tributai-attach-'));
    const file = path.join(dir, 'input.docx');
    try {
      await fs.writeFile(file, buffer);
      const { stdout } = await execFileAsync('unzip', ['-p', file, 'word/document.xml'], { timeout: 20000, maxBuffer: 10 * 1024 * 1024 });
      const xml = String(stdout || '');
      return xml
        .replace(/<w:p[ >][^>]*>/g, '\n')
        .replace(/<\/w:p>/g, '\n')
        .replace(/<w:tab[^>]*\/>/g, '\t')
        .replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  } catch {
    return '';
  }
}

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.html', '.htm', '.log', '.yaml', '.yml', '.ini', '.conf',
  '.js', '.ts', '.jsx', '.tsx', '.css', '.sql', '.sh', '.bat', '.ps1', '.py', '.java', '.cs', '.php', '.rb', '.go',
]);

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
    images?: string[],
  ): Promise<string> {
    if (mode === 'direct') {
      if (typeof (this.rag as any).generateDirect === 'function') {
        return this.rag.generateDirect(safeMessage, history, persona, images);
      }
      if (typeof (this.rag as any).generateGeneral === 'function') {
        return this.rag.generateGeneral(safeMessage, history, persona, images);
      }
      return NO_CONTEXT_REPLY;
    }
    if (mode === 'base' && context.length > 0) {
      return this.rag.generate(safeMessage, context, history, persona, images);
    }
    if (mode === 'web' && webResults.length > 0) {
      if (typeof (this.rag as any).generateFromWeb === 'function') {
        return this.rag.generateFromWeb(safeMessage, webResults, history, persona, images);
      }
      return this.rag.generate(safeMessage, webResults, history, persona, images);
    }
    if (mode === 'general' && typeof (this.rag as any).generateGeneral === 'function') {
      return this.rag.generateGeneral(safeMessage, history, persona, images);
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

  private async processAttachments(
    attachments: AttachmentInput[] | undefined,
  ): Promise<{ enrichedMessage: string; images: string[] }> {
    const list = (attachments || []).slice(0, MAX_ATTACHMENTS);
    const images: string[] = [];
    const parts: string[] = [];
    for (const att of list) {
      const name = String(att?.name || 'anexo').slice(0, 200);
      const mime = String(att?.mimeType || '').toLowerCase();
      const data = String(att?.data || '');
      const decoded = decodeDataUrl(data);
      const buffer = decoded?.buffer;
      const resolvedMime = (decoded?.mimeType || mime || '').toLowerCase();
      const isImage = resolvedMime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
      if (isImage) {
        const dataUrl = data.startsWith('data:') ? data : `data:${resolvedMime || 'image/png'};base64,${data}`;
        if (dataUrl.length <= MAX_ATTACHMENT_BYTES * 2) images.push(dataUrl);
        continue;
      }
      let text = '';
      const ext = path.extname(name).toLowerCase();
      if (buffer) {
        if (resolvedMime === 'application/pdf' || ext === '.pdf') {
          text = await extractPdfText(buffer);
          if (!text) text = '[Não foi possível extrair texto do PDF (pdftotext indisponível ou arquivo protegido).]';
        } else if (
          resolvedMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          ext === '.docx'
        ) {
          text = await extractDocxText(buffer);
          if (!text) text = '[Não foi possível extrair texto do DOCX.]';
        } else if (
          resolvedMime.startsWith('text/') ||
          resolvedMime === 'application/json' ||
          resolvedMime === 'application/csv' ||
          TEXT_EXTENSIONS.has(ext)
        ) {
          text = decodeTextBuffer(buffer);
        } else {
          text = `[Arquivo ${name} (${resolvedMime || 'tipo desconhecido'}) não suportado para extração de texto.]`;
        }
      } else {
        text = `[Anexo ${name} sem conteúdo decodificável.]`;
      }
      parts.push(`\n\n--- Anexo: ${name} ---\n${String(text).slice(0, 50000)}\n--- Fim do anexo ---`);
    }
    return { enrichedMessage: parts.join(''), images };
  }

  @Post()
  async send(@Body() dto: ChatDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }

    const processed = await this.processAttachments(dto.attachments);
    const originalMessage = (dto.message || '').trim() || (processed.images.length ? 'Analise o(s) anexo(s).' : '');
    const finalMessage = (originalMessage + processed.enrichedMessage).trim() || originalMessage;
    // Privacy Guard: mascara dados sensiveis antes de buscar, enviar ao modelo e persistir.
    const safeFinal = this.privacy.mask(finalMessage).masked;
    const { conversationId, history, effectiveOrgId } = await this.prepareConversation(dto, userId, safeFinal);

    const persona = await this.loadPersona();
    const smallTalk = detectSmallTalk(safeFinal);
    const { context, webResults, mode } = smallTalk
      ? { context: [] as SearchResult[], webResults: [] as SearchResult[], mode: 'direct' as AnswerMode }
      : await this.resolveAnswer(safeFinal, history, effectiveOrgId);
    const rawReply = await this.produceText(safeFinal, history, context, webResults, mode, persona, processed.images);
    const reply = this.privacy.mask(rawReply).masked;
    const sources = this.mapSources(context, webResults);

    const persisted = await this.persistMessages(conversationId, safeFinal, reply, context, webResults);
    const proposalId = await this.proposeKnowledge(
      userId,
      conversationId,
      effectiveOrgId,
      safeFinal,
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
      const processed = await this.processAttachments(dto.attachments);
      const originalMessage = (dto.message || '').trim() || (processed.images.length ? 'Analise o(s) anexo(s).' : '');
      const finalMessage = (originalMessage + processed.enrichedMessage).trim() || originalMessage;
      const safeMessage = this.privacy.mask(finalMessage).masked;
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
        if (mode === 'base') messages = this.rag.buildContextMessages(safeMessage, context, history, persona, processed.images);
        else if (mode === 'web') messages = this.rag.buildWebMessages(safeMessage, webResults, history, persona, processed.images);
        else if (mode === 'general') messages = this.rag.buildGeneralMessages(safeMessage, history, persona, processed.images);
        else if (mode === 'direct' && typeof ragAny.buildDirectMessages === 'function') {
          messages = ragAny.buildDirectMessages(safeMessage, history, persona, processed.images);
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
        const text = await this.produceText(safeMessage, history, context, webResults, mode, persona, processed.images);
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
