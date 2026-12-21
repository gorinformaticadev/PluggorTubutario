import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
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
  async send(@Body() dto: ChatDto, req: any) {
    const userId = String(req.user?.id ?? '');
    const context = await this.rag.search(dto.message, 3);
    const contextText = context.map((c) => c.content).join('\n\n---\n\n');
    const reply = await this.rag.generate(dto.message, contextText);

    try {
      let conversationId = dto.conversationId;
      if (!conversationId) {
        const conv = await this.prisma.conversation.create({
          data: { userId, title: dto.message.slice(0, 60) },
        });
        conversationId = conv.id;
      }
      await this.prisma.message.createMany({
        data: [
          { conversationId: conversationId!, role: 'user', content: dto.message },
          { conversationId: conversationId!, role: 'assistant', content: reply, sources: context.map((c) => c.chunkId).join(',') },
        ],
      });
      return { reply, conversationId, sources: context.map((c) => ({ title: c.documentTitle, score: Number(c.score.toFixed(2)) })) };
    } catch {
      return { reply, sources: context.map((c) => ({ title: c.documentTitle, score: Number(c.score.toFixed(2)) })) };
    }
  }

  @Get('conversations')
  async listConversations() {
    const items = await this.prisma.conversation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    return { conversations: items };
  }

  @Get('conversations/:id')
  async getConversation(@Param('id') id: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    return { conversation: conv };
  }
}
