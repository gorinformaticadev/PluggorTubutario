import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { AiProvidersService } from './ai-providers.service';

const CATEGORIES = ['llm', 'embeddings', 'search', 'extraction', 'reranking'];
const TYPES = ['ollama', 'openai_compatible', 'openrouter', 'gemini', 'tavily', 'brave', 'exa'];

class CreateProviderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @IsIn(CATEGORIES)
  category!: string;

  @IsString()
  @IsIn(TYPES)
  type!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  baseUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  apiKey?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(300000)
  timeoutMs?: number;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;

  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyTokenLimit?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyCostLimit?: number | null;
}

class UpdateProviderDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  baseUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  apiKey?: string | null;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(300000)
  timeoutMs?: number;

  @IsOptional()
  @IsObject()
  config?: Record<string, any>;

  @IsOptional()
  @IsInt()
  @Min(0)
  monthlyTokenLimit?: number | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlyCostLimit?: number | null;
}

class CredentialDto {
  @IsString()
  @MaxLength(1000)
  apiKey!: string;
}

class TestProviderDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  model?: string;
}

class ModelDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsString()
  @IsIn(['chat', 'embedding'])
  kind?: string;
}

class ToolDto {
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  primaryProviderId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  primaryModelId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  fallbackProviderId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  fallbackModelId?: string | null;
}

@Controller('admin/ai')
@UseGuards(AuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class AiController {
  constructor(private readonly ai: AiProvidersService) {}

  private actor(req: RequestLike): string | undefined {
    return req.user?.id ? String(req.user.id) : undefined;
  }

  @Get('overview')
  async overview() {
    return this.ai.overview();
  }

  @Get('providers')
  async listProviders() {
    return { providers: await this.ai.listProviders() };
  }

  @Get('providers/:id')
  async getProvider(@Param('id') id: string) {
    return { provider: await this.ai.getProvider(id) };
  }

  @Post('providers')
  async createProvider(@Body() dto: CreateProviderDto, @Req() req: RequestLike) {
    return { provider: await this.ai.createProvider(dto, this.actor(req)) };
  }

  @Patch('providers/:id')
  async updateProvider(@Param('id') id: string, @Body() dto: UpdateProviderDto, @Req() req: RequestLike) {
    return { provider: await this.ai.updateProvider(id, dto, this.actor(req)) };
  }

  @Delete('providers/:id')
  async deleteProvider(@Param('id') id: string, @Req() req: RequestLike) {
    return this.ai.deleteProvider(id, this.actor(req));
  }

  @Put('providers/:id/credential')
  async updateCredential(@Param('id') id: string, @Body() dto: CredentialDto, @Req() req: RequestLike) {
    return { provider: await this.ai.updateCredential(id, dto.apiKey, this.actor(req)) };
  }

  @Post('providers/:id/test')
  async testProvider(@Param('id') id: string, @Body() dto: TestProviderDto, @Req() req: RequestLike) {
    const result = await this.ai.testProvider(id, this.actor(req), { model: dto?.model });
    const provider = await this.ai.getProvider(id);
    return { ...result, provider };
  }

  @Post('providers/:id/discover-models')
  async discoverModels(@Param('id') id: string, @Req() req: RequestLike) {
    return this.ai.discoverModels(id, this.actor(req));
  }

  @Post('providers/:id/models')
  async addModel(@Param('id') id: string, @Body() dto: ModelDto, @Req() req: RequestLike) {
    return { model: await this.ai.addModel(id, dto, this.actor(req)) };
  }

  @Delete('providers/:id/models/:modelId')
  async removeModel(@Param('id') id: string, @Param('modelId') modelId: string, @Req() req: RequestLike) {
    return this.ai.removeModel(id, modelId, this.actor(req));
  }

  @Get('tools')
  async listTools() {
    return { tools: await this.ai.listTools() };
  }

  @Put('tools/:purpose')
  async setTool(@Param('purpose') purpose: string, @Body() dto: ToolDto, @Req() req: RequestLike) {
    return { tool: await this.ai.setTool(purpose, dto, this.actor(req)) };
  }

  @Get('usage')
  async usage(
    @Query('providerId') providerId?: string,
    @Query('purpose') purpose?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit && /^\d+$/.test(limit) ? Number(limit) : 100;
    return this.ai.getUsage({ providerId, purpose, limit: parsedLimit });
  }

  @Get('errors')
  async errors(@Query('limit') limit?: string) {
    const parsedLimit = limit && /^\d+$/.test(limit) ? Number(limit) : 100;
    return this.ai.getErrors(parsedLimit);
  }
}
