import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard, RolesGuard, Roles } from '../auth/auth.guard';
import { RagService } from '../rag/rag.service';
import { PrismaService } from '../prisma/prisma.service';
import { PrivacyService } from '../privacy/privacy.service';

const DOCUMENT_TYPES = ['knowledge', 'update'];

class CreateDocumentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200000)
  content!: string;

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
  @MinLength(1)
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

@Controller('documents')
@UseGuards(AuthGuard, RolesGuard)
export class DocumentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rag: RagService,
    private readonly privacy: PrivacyService,
  ) {}

  @Get()
  async list() {
    const docs = await this.prisma.document.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        source: true,
        type: true,
        status: true,
        chunkCount: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return { documents: docs };
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id },
      include: { chunks: { select: { id: true, position: true, content: true } } },
    });
    if (!doc) {
      throw new NotFoundException('Documento não encontrado.');
    }
    return { document: doc };
  }

  @Post()
  @Roles('SUPER_ADMIN')
  async create(@Body() dto: CreateDocumentDto) {
    // Privacy Guard: mascara dados sensíveis antes de armazenar.
    const { masked } = this.privacy.mask(dto.content);
    const result = await this.rag.ingest(
      dto.title.trim(),
      masked,
      dto.source?.trim() || undefined,
      dto.type,
    );
    return { ok: true, ...result };
  }

  @Put(':id')
  @Roles('SUPER_ADMIN')
  async update(@Param('id') id: string, @Body() dto: UpdateDocumentDto) {
    const existing = await this.prisma.document.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Documento não encontrado.');
    }
    const content = dto.content !== undefined ? this.privacy.mask(dto.content).masked : undefined;
    const result = await this.rag.update(id, {
      title: dto.title?.trim(),
      content,
      source: dto.source === undefined ? undefined : dto.source.trim(),
      type: dto.type,
    });
    if (!result) {
      throw new NotFoundException('Documento não encontrado.');
    }
    return { ok: true, ...result };
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN')
  async remove(@Param('id') id: string) {
    const existing = await this.prisma.document.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Documento não encontrado.');
    }
    await this.prisma.document.delete({ where: { id } });
    return { ok: true };
  }
}
