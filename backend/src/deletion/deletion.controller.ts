import { Body, Controller, Get, Param, Post, Query, UseGuards, Req } from '@nestjs/common';
import { DeletionService } from './deletion.service';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';

@Controller('deletion')
@UseGuards(AuthGuard)
export class DeletionController {
  constructor(private readonly deletion: DeletionService) {}

  @Post('request')
  request(@Body() body: any, @Req() req: RequestLike) {
    return this.deletion.requestDeletion(req.user!.id, body.orgId ?? null, body.subjectType, body.subjectId, body.reason);
  }

  @Get('requests')
  list(@Query() q: any, @Req() req: RequestLike) {
    return this.deletion.listRequests(req.user!.id, q?.orgId);
  }

  @Get('requests/:id')
  get(@Param('id') id: string, @Req() req: RequestLike) {
    return this.deletion.getRequest(req.user!.id, id);
  }

  @Post('requests/:id/process')
  process(@Param('id') id: string, @Req() req: RequestLike) {
    return this.deletion.processRequest(req.user!.id, id);
  }

  @Post('requests/:id/complete')
  complete(@Param('id') id: string, @Req() req: RequestLike) {
    return this.deletion.completeRequest(req.user!.id, id);
  }
}
