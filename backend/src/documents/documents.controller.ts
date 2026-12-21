import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard, RolesGuard, Roles } from '../auth/auth.guard';
import { RagService } from '../rag/rag.service';
import { PrismaService } from '../prisma/prisma.service';
import { PrivacyService } from '../privacy/privacy.service';

class CreateDocumentDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  content!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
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
      return { error: 'Documento não encontrado.' };
    }
    return { document: doc };
  }

  @Post()
  @Roles('SUPER_ADMIN')
  async create(@Body() dto: CreateDocumentDto) {
    // Privacy Guard: mascara dados sensíveis antes de armazenar.
    const { masked } = this.privacy.mask(dto.content);
    const result = await this.rag.ingest(dto.title, masked, dto.source, dto.type);
    return { ok: true, ...result };
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN')
  async remove(@Param('id') id: string) {
    await this.prisma.document.delete({ where: { id } });
    return { ok: true };
  }
}
