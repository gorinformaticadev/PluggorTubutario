import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AiController } from './ai.controller';
import { AiProvidersService } from './ai-providers.service';
import { AssistantProfilesAdminController } from './assistant-profiles.controller';
import { AssistantProfilesService } from './assistant-profiles.service';

@Module({
  imports: [AuthModule],
  controllers: [AiController, AssistantProfilesAdminController],
  providers: [AiProvidersService, AssistantProfilesService],
  exports: [AiProvidersService, AssistantProfilesService],
})
export class AiModule {}
