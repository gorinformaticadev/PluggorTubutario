import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  Put,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard, RolesGuard, Roles } from '../auth/auth.guard';
import { RagService } from '../rag/rag.service';
import { fetchLinkContent } from '../rag/link-fetcher';
import { PrismaService } from '../prisma/prisma.service';
import { PrivacyService } from '../privacy/privacy.service';
import { OrganizationsService } from '../organizations/organizations.service';

const DOCUMENT_TYPES = ['knowledge', 'update'];

function isHttpUrl(value?: string | null): value is string {
  return typeof value === 'string' && /^https?:\/\/\S+$/i.test(value.trim());
}

class CreateDocumentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  source?: string;

  @IsOptional()
  @IsIn(DOCUMENT_TYPES)
  type?: string;
}

class UpdateDocumentDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  source?: string;

  @IsOptional()
  @IsIn(DOCUMENT_TYPES)
  type?: string;
}

interface PreparedInput {
  content: string;
  source: string | null;
  notes: string | null;
  fetchedPages: number;
  lastSyncedAt: Date | null;
}

@Controller('documents')
@UseGuards(AuthGuard, RolesGuard)
export class DocumentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rag: RagService,
    private readonly privacy: PrivacyService,
    private readonly orgs: OrganizationsService,
  ) {}

  @Get()
  async list(@Req() req: any) {
    const user = req.user;
    const globalAdmin = user?.role === 'SUPER_ADMIN';
    let where: any = {};
    if (!globalAdmin) {
      const memberships = await this.orgs.listUserOrgs(user.id);
      const orgIds = memberships.map((m: any) => m.orgId);
      where = { OR: [{ orgId: null }, { orgId: { in: orgIds } }] };
    }
    const docs = await this.prisma.document.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        source: true,
        type: true,
        status: true,
        chunkCount: true,
        fetchedPages: true,
        lastSyncedAt: true,
        syncError: true,
        createdAt: true,
        updatedAt: true,
        orgId: true,
      },
    });
    return { documents: docs };
  }

  @Get('embeddings/stats')
  @Roles('SUPER_ADMIN')
  async embeddingStats() {
    return this.rag.embeddingStats();
  }

  @Get('rag/diagnostics')
  @Roles('SUPER_ADMIN')
  async ragDiagnostics() {
    const [embeddings, metrics] = await Promise.all([
      this.rag.embeddingStats(),
      Promise.resolve(this.rag.getMetrics()),
    ]);
    return { embeddings, metrics, cache: this.rag.getCacheStats() };
  }

  @Get(':id')
  async get(@Param('id') id: string, @Req() req: any) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: { chunks: { select: { id: true, position: true, content: true } } },
    });
    if (!doc) {
      throw new NotFoundException('Documento não encontrado.');
    }
    const user = req.user;
    if (user?.role !== 'SUPER_ADMIN' && doc.orgId) {
      const memberships = await this.orgs.listUserOrgs(user.id);
      if (!memberships.some((m: any) => m.orgId === doc.orgId)) {
        throw new NotFoundException('Documento não encontrado.');
      }
    }
    return { document: doc };
  }

  /**
   * Le o link (fonte ou conteudo) e devolve o texto completo para indexar.
   * Se houver anotacao digitada pelo administrador, ela e mantida no inicio.
   */
  private async prepareInput(rawContent: string, rawSource: string | null): Promise<PreparedInput> {
    const content = rawContent.trim();
    const sourceText = rawSource?.trim() || null;
    const urlFromContent = isHttpUrl(content) ? content : null;
    const link = isHttpUrl(sourceText) ? sourceText : urlFromContent;
    if (!link) {
      return { content, source: sourceText, notes: content || null, fetchedPages: 0, lastSyncedAt: null };
    }
    const notes = content && content !== link ? content : '';
    let fetched;
    try {
      fetched = await fetchLinkContent(link);
    } catch (err) {
      throw new BadRequestException(`Não foi possível ler o link ${link}: ${(err as Error).message}`);
    }
    const combined = notes ? `${notes}\n\n${fetched.content}` : fetched.content;
    return {
      content: combined,
      source: link,
      notes: notes || null,
      fetchedPages: fetched.pages.length,
      lastSyncedAt: new Date(),
    };
  }

  private sanitize(input: PreparedInput): PreparedInput {
    return {
      ...input,
      content: this.privacy.mask(input.content).masked,
      notes: input.notes ? this.privacy.mask(input.notes).masked : null,
    };
  }

  @Post()
  @Roles('SUPER_ADMIN')
  async create(@Body() dto: CreateDocumentDto) {
    const rawSource = dto.source?.trim() || null;
    const rawContent = dto.content ?? '';
    if (!rawContent.trim() && !isHttpUrl(rawSource)) {
      throw new BadRequestException('Informe o conteúdo do documento ou um link http(s) na fonte.');
    }
    // Privacy Guard + leitura do link antes de armazenar.
    const prepared = this.sanitize(await this.prepareInput(rawContent, rawSource));
    if (!prepared.content) {
      throw new BadRequestException('O link não retornou conteúdo utilizável.');
    }
    const result = await this.rag.ingest(
      dto.title.trim(),
      prepared.content,
      prepared.source ?? undefined,
      dto.type,
      {
        notes: prepared.notes,
        fetchedPages: prepared.fetchedPages,
        lastSyncedAt: prepared.lastSyncedAt,
      },
    );
    return { ok: true, ...result, fetchedPages: prepared.fetchedPages, source: prepared.source };
  }

  @Put(':id')
  @Roles('SUPER_ADMIN')
  async update(@Param('id') id: string, @Body() dto: UpdateDocumentDto) {
    const existing = await this.prisma.document.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Documento não encontrado.');
    }
    const title = dto.title?.trim() || existing.title;
    const type = dto.type ?? existing.type;
    const contentChanged = dto.content !== undefined || dto.source !== undefined;

    if (!contentChanged) {
      await this.prisma.document.update({ where: { id }, data: { title, type } });
      return { ok: true, id, chunkCount: existing.chunkCount, fetchedPages: existing.fetchedPages };
    }

    const rawSource = dto.source !== undefined ? dto.source.trim() || null : existing.source;
    let rawContent: string;
    if (dto.content !== undefined) {
      rawContent = dto.content;
    } else if (isHttpUrl(rawSource) && existing.fetchedPages > 0) {
      // Mantem apenas as anotacoes; o texto do link sera lido de novo.
      rawContent = existing.notes ?? '';
    } else {
      rawContent = existing.notes ?? existing.content;
    }
    if (!rawContent.trim() && !isHttpUrl(rawSource)) {
      throw new BadRequestException('Informe o conteúdo do documento ou um link http(s) na fonte.');
    }
    const prepared = this.sanitize(await this.prepareInput(rawContent, rawSource));
    const result = await this.rag.update(id, {
      title,
      type,
      content: prepared.content,
      source: prepared.source,
      notes: prepared.notes,
      fetchedPages: prepared.fetchedPages,
      lastSyncedAt: prepared.lastSyncedAt,
    });
    if (!result) {
      throw new NotFoundException('Documento não encontrado.');
    }
    return { ok: true, ...result, fetchedPages: prepared.fetchedPages, source: prepared.source };
  }

  /** Rele o link de um documento e recria os trechos da base. */
  private async syncDocument(id: string): Promise<{ chunkCount: number; fetchedPages: number }> {
    const existing = await this.prisma.document.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Documento não encontrado.');
    }
    if (!isHttpUrl(existing.source)) {
      throw new BadRequestException('Este documento não tem um link http(s) na fonte.');
    }
    const legacyNotes =
      existing.notes ??
      (existing.fetchedPages === 0 && existing.content.length <= 800 ? existing.content : null);
    const notes = legacyNotes?.trim() || '';
    try {
      const fetched = await fetchLinkContent(existing.source);
      const combined = notes ? `${notes}\n\n${fetched.content}` : fetched.content;
      const masked = this.privacy.mask(combined).masked;
      const maskedNotes = notes ? this.privacy.mask(notes).masked : null;
      const result = await this.rag.update(existing.id, {
        content: masked,
        notes: maskedNotes,
        source: existing.source,
        fetchedPages: fetched.pages.length,
        lastSyncedAt: new Date(),
      });
      return { chunkCount: result?.chunkCount ?? 0, fetchedPages: fetched.pages.length };
    } catch (err) {
      const message = err instanceof BadRequestException ? err.message : (err as Error).message;
      await this.prisma.document.update({
        where: { id: existing.id },
        data: { syncError: message, status: existing.chunkCount > 0 ? 'ready' : 'error' },
      });
      throw new BadRequestException(message);
    }
  }

  @Post('reindex-embeddings')
  @Roles('SUPER_ADMIN')
  async reindexEmbeddings(@Body() body: { onlyMissing?: boolean }) {
    return this.rag.reindexEmbeddings({ onlyMissing: Boolean(body?.onlyMissing) });
  }

  @Post('sync-links')
  @Roles('SUPER_ADMIN')
  async syncAllLinks() {
    const docs = await this.prisma.document.findMany({
      where: { source: { not: null } },
      orderBy: { createdAt: 'asc' },
    });
    const linked = docs.filter((d) => isHttpUrl(d.source));
    const results: { id: string; title: string; ok: boolean; chunkCount?: number; fetchedPages?: number; error?: string }[] = [];
    for (const doc of linked) {
      try {
        const res = await this.syncDocument(doc.id);
        results.push({ id: doc.id, title: doc.title, ok: true, ...res });
      } catch (err) {
        const message = err instanceof BadRequestException ? err.message : (err as Error).message;
        results.push({ id: doc.id, title: doc.title, ok: false, error: message });
      }
    }
    const synced = results.filter((r) => r.ok).length;
    return { ok: true, total: results.length, synced, failed: results.length - synced, results };
  }

  @Post(':id/sync')
  @Roles('SUPER_ADMIN')
  async syncOne(@Param('id') id: string) {
    const result = await this.syncDocument(id);
    return { ok: true, id, ...result };
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN')
  async remove(@Param('id') id: string) {
    const existing = await this.prisma.document.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Documento não encontrado.');
    }
    await this.prisma.document.delete({ where: { id } });
    this.rag.invalidateIndex();
    return { ok: true };
  }
}
