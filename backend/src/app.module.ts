import { Module } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service';
import { HealthController } from './health/health.controller';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuthGuard, RolesGuard } from './auth/auth.guard';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';
import { PrivacyService } from './privacy/privacy.service';
import { RagService } from './rag/rag.service';
import { DocumentsController } from './documents/documents.controller';
import { ChatController } from './chat/chat.controller';
import { AdminController } from './admin/admin.controller';
import { UpdatesController } from './updates/updates.controller';
import { BackupController } from './backup/backup.controller';

@Module({
  controllers: [HealthController, AuthController, UsersController, DocumentsController, ChatController, AdminController, UpdatesController, BackupController],
  providers: [PrismaService, AuthService, UsersService, AuthGuard, RolesGuard, PrivacyService, RagService],
})
export class AppModule {}
