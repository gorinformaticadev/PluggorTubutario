import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { DeletionService } from './deletion.service';
import { AuthGuard } from '../auth/auth.guard';

@Controller('deletion')
@UseGuards(AuthGuard)
export class DeletionController {
  constructor(private readonly deletion: DeletionService) {}

  @Post('request')
  request(@Body() body: any) {
    return this.deletion.requestDeletion(body.userId, body.orgId ?? null, body.subjectType, body.subjectId, body.reason);
  }

  @Get('requests')
  list(@Body() body: any) {
    return this.deletion.listRequests(body?.orgId);
  }

  @Post('requests/:id/complete')
  complete(@Body() body: any, @Param('id') id: string) {
    return this.deletion.completeRequest(body.userId, id);
  }
}
