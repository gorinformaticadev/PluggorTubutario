import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AiController } from './ai.controller';
import { AiProvidersService } from './ai-providers.service';

@Module({
  imports: [AuthModule],
  controllers: [AiController],
  providers: [AiProvidersService],
  exports: [AiProvidersService],
})
export class AiModule {}
