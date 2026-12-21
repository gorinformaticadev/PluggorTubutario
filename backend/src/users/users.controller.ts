import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, Roles, RolesGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { CreateUserDto, UpdateUserDto } from './users.dto';
import { UsersService } from './users.service';

@Controller('admin/users')
@UseGuards(AuthGuard, RolesGuard)
@Roles('SUPER_ADMIN')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list() {
    return this.users.list();
  }

  @Post()
  @HttpCode(201)
  create(@Body() dto: CreateUserDto) {
    return this.users.create(dto);
  }

  @Patch(':id')
  update(
    @Req() req: RequestLike,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    if (!req.user) {
      return { user: null };
    }
    return this.users.update(req.user.id, id, dto);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  unlock(@Param('id') id: string) {
    return this.users.unlock(id);
  }

  @Post(':id/reset-password')
  @HttpCode(200)
  resetPassword(@Req() req: RequestLike, @Param('id') id: string) {
    if (!req.user) {
      return { user: null, temporaryPassword: null };
    }
    return this.users.resetPassword(req.user.id, id);
  }
}
