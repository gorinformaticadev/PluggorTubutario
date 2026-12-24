import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthGuard, RolesGuard } from './auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { Reflector } from '@nestjs/core';

@Module({
  providers: [AuthService, AuthGuard, RolesGuard, PrismaService, Reflector],
  exports: [AuthService, AuthGuard, RolesGuard],
})
export class AuthModule {}
