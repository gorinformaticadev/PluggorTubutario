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
import { RagService } from '../rag/rag.service';
import { PrismaService } from '../prisma/prisma.service';

class ChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  conversationId?: string;
}

@Controller('chat')
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private readonly rag: RagService,
    private readonly prisma: PrismaService,
  ) {}

  @Post()
  async send(@Body() dto: ChatDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) {
      throw new UnauthorizedException('Não autenticado.');
    }

    const context = await this.rag.search(dto.message, 3);
    const contextText = context.map((c) => c.content).join('\n\n---\n\n');
    const reply = await this.rag.generate(dto.message, contextText);
    const sources = context.map((c) => ({
      title: c.documentTitle,
      score: Number(c.score.toFixed(2)),
    }));

    try {
      let conversationId: string | undefined;
      if (dto.conversationId) {
        const existing = await this.prisma.conversation.findFirst({
          where: { id: dto.conversationId, userId },
        });
        if (existing) {
          conversationId = existing.id;
        }
      }
      if (!conversationId) {
        const conv = await this.prisma.conversation.create({
          data: { userId, title: dto.message.slice(0, 60) },
        });
        conversationId = conv.id;
      }
      await this.prisma.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      });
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
      return { reply, conversationId, sources };
    } catch {
      return { reply, conversationId: dto.conversationId, sources };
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
