import { Module } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { OrganizationsController } from './organizations.controller';
import { AuthModule } from '../auth/auth.module';
import { forwardRef } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
@Module({
  imports: [AuthModule, forwardRef(() => AuditModule)],
  controllers: [OrganizationsController],
  providers: [OrganizationsService],
  exports: [OrganizationsService],
})
export class OrganizationsModule {}
