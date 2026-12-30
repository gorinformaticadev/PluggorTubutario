import { Body, Controller, Delete, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { AssistantProfilesService } from './assistant-profiles.service';

class CreateProfileDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  prompt!: string;
}

class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  prompt?: string;
}

class ActiveProfileDto {
  @IsString()
  @MaxLength(120)
  profileId!: string;
}

@Controller('admin/assistant')
@UseGuards(AuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class AssistantProfilesAdminController {
  constructor(private readonly profiles: AssistantProfilesService) {}

  @Get('profiles')
  async list() {
    const [profiles, activeId] = await Promise.all([this.profiles.list(), this.profiles.getActiveId()]);
    return { profiles, activeId };
  }

  @Post('profiles')
  async create(@Body() dto: CreateProfileDto) {
    return { profile: await this.profiles.create(dto) };
  }

  @Put('profiles/:id')
  async update(@Param('id') id: string, @Body() dto: UpdateProfileDto) {
    return { profile: await this.profiles.update(id, dto) };
  }

  @Delete('profiles/:id')
  async remove(@Param('id') id: string) {
    return this.profiles.remove(id);
  }

  @Put('active-profile')
  async setActive(@Body() dto: ActiveProfileDto, @Req() _req: RequestLike) {
    return this.profiles.setActive(dto.profileId);
  }
}
