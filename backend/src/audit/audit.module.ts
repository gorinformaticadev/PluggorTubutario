import { Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { AuditController } from './audit.controller';
import { AuthModule } from '../auth/auth.module';
import { forwardRef } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [AuthModule, forwardRef(() => OrganizationsModule)],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
