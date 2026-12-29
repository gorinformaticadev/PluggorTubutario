import { Body, Controller, Get, Param, Post, Query, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { IsArray, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { ProposalsService } from './proposals.service';

class CreateProposalDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  conversationId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200000)
  content!: string;

  @IsOptional()
  question?: string;

  @IsOptional()
  @IsArray()
  sources?: any[];
}

class ReviewDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

@Controller('proposals')
@UseGuards(AuthGuard)
export class ProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Post()
  create(@Body() dto: CreateProposalDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) throw new BadRequestException('Não autenticado.');
    return this.proposals.create({
      userId,
      orgId: dto.orgId ?? null,
      conversationId: dto.conversationId ?? null,
      origin: 'manual',
      title: dto.title,
      content: dto.content,
      question: dto.question ?? null,
      sources: dto.sources,
    });
  }

  @Get()
  list(@Query() q: any, @Req() req: RequestLike) {
    return this.proposals.list(String(req.user?.id ?? ''), {
      status: q?.status || undefined,
      orgId: q?.orgId || null,
    });
  }

  @Post(':id/approve')
  approve(@Param('id') id: string, @Body() dto: ReviewDto, @Req() req: RequestLike) {
    return this.proposals.approve(String(req.user?.id ?? ''), id, { title: dto?.title, content: dto?.content });
  }

  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() dto: ReviewDto, @Req() req: RequestLike) {
    return this.proposals.reject(String(req.user?.id ?? ''), id, dto?.reason);
  }
}
