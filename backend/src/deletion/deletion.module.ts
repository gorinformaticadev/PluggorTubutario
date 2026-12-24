import { Module } from '@nestjs/common';
import { DeletionService } from './deletion.service';
import { DeletionController } from './deletion.controller';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [OrganizationsModule, AuditModule, AuthModule],
  controllers: [DeletionController],
  providers: [DeletionService],
  exports: [DeletionService],
})
export class DeletionModule {}
