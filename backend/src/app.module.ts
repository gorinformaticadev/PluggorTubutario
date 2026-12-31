import { Module } from '@nestjs/common';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { HealthController } from './health/health.controller';
import { AuthController } from './auth/auth.controller';
import { UsersController } from './users/users.controller';
import { UsersService } from './users/users.service';
import { PrivacyService } from './privacy/privacy.service';
import { RagService } from './rag/rag.service';
import { DocumentsController } from './documents/documents.controller';
import { ChatController } from './chat/chat.controller';
import { AdminController } from './admin/admin.controller';
import { UpdatesController } from './updates/updates.controller';
import { BackupController } from './backup/backup.controller';
import { OrganizationsModule } from './organizations/organizations.module';
import { MemoryModule } from './memory/memory.module';
import { AuditModule } from './audit/audit.module';
import { DeletionModule } from './deletion/deletion.module';
import { LlmModule } from './llm/llm.module';
import { AiModule } from './ai/ai.module';
import { GovernanceModule } from './governance/governance.module';
import { ProposalsService } from './proposals/proposals.service';
import { ProposalsController } from './proposals/proposals.controller';
import { FiscalInvestigationService } from './agent/fiscal-investigation.service';
import { FiscalEvidenceController } from './agent/fiscal-evidence.controller';
import { PlugorAiController } from './agents/plugorai.controller';
import { PlugorAiExternalController } from './agents/plugorai-external.controller';
import { PlugorAiAppAdminController } from './agents/plugorai-app-admin.controller';
import { AgentKnowledgeAdminController } from './agents/agent-knowledge-admin.controller';
import { AgentToolController } from './agents/agent-tool.controller';

@Module({
  imports: [PrismaModule, AuthModule, OrganizationsModule, MemoryModule, AuditModule, DeletionModule, LlmModule, AiModule, GovernanceModule],
  controllers: [HealthController, AuthController, UsersController, DocumentsController, ChatController, AdminController, UpdatesController, BackupController, ProposalsController, FiscalEvidenceController, PlugorAiController, PlugorAiExternalController, PlugorAiAppAdminController, AgentKnowledgeAdminController, AgentToolController],
  providers: [UsersService, PrivacyService, RagService, ProposalsService, FiscalInvestigationService],
})
export class AppModule {}
