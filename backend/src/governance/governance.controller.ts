import { Body, Controller, Get, Param, Post, Query, UseGuards, Req } from '@nestjs/common';
import { GovernanceService } from './governance.service';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';

@Controller('governance')
@UseGuards(AuthGuard)
export class GovernanceController {
  constructor(private readonly gov: GovernanceService) {}

  @Post('draft')
  createDraft(@Body() body: any, @Req() req: RequestLike) {
    return this.gov.createDraft(req.user!.id, body.orgId ?? null, { title: body.title, content: body.content });
  }

  @Post('submit/:id')
  submit(@Param('id') id: string, @Req() req: RequestLike) {
    return this.gov.submitForReview(req.user!.id, id);
  }

  @Post('approve/:id')
  approve(@Param('id') id: string, @Body() body: any, @Req() req: RequestLike) {
    return this.gov.approve(req.user!.id, body?.orgId ?? null, id);
  }

  @Post('publish/:id')
  publish(@Param('id') id: string, @Req() req: RequestLike) {
    return this.gov.publish(req.user!.id, id);
  }

  @Post('reject/:id')
  reject(@Param('id') id: string, @Body() body: any, @Req() req: RequestLike) {
    return this.gov.reject(req.user!.id, id, body?.reason);
  }

  @Get('list')
  list(@Query() q: any, @Req() req: RequestLike) {
    return this.gov.list(req.user!.id, q?.orgId ?? null, q?.status);
  }

  @Post('delete/:id')
  remove(@Param('id') id: string, @Req() req: RequestLike) {
    return this.gov.remove(req.user!.id, id);
  }
}
