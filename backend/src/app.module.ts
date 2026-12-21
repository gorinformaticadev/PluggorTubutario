import { Module } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service';
import { HealthController } from './health/health.controller';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard, RolesGuard } from './auth/auth.guard';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';

@Module({
  controllers: [HealthController, AuthController, UsersController],
  providers: [PrismaService, AuthService, UsersService, AuthGuard, RolesGuard],
})
export class AppModule {}
