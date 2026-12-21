import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard, RolesGuard, Roles } from '../auth/auth.guard';
import { PrismaService } from '../prisma/prisma.service';

class SettingDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  key!: string;

  @IsString()
  @MaxLength(2000)
  value!: string;
}

@Controller('admin')
@UseGuards(AuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('stats')
  async stats() {
    const [users, documents, chunks, conversations, messages] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.document.count(),
      this.prisma.chunk.count(),
      this.prisma.conversation.count(),
      this.prisma.message.count(),
    ]);
    return { users, documents, chunks, conversations, messages };
  }

  @Get('settings')
  async listSettings() {
    const items = await this.prisma.setting.findMany();
    return { settings: items };
  }

  @Post('settings')
  async setSetting(@Body() dto: SettingDto) {
    await this.prisma.setting.upsert({
      where: { key: dto.key },
      update: { value: dto.value },
      create: { key: dto.key, value: dto.value },
    });
    return { ok: true };
  }
}
