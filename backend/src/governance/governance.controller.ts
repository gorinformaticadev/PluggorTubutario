import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { GovernanceService } from './governance.service';
import { AuthGuard } from '../auth/auth.guard';

@Controller('governance')
@UseGuards(AuthGuard)
export class GovernanceController {
  constructor(private readonly gov: GovernanceService) {}

  @Post('draft')
  createDraft(@Body() body: any) {
    return this.gov.createDraft(body.userId, body.orgId ?? null, { title: body.title, content: body.content });
  }

  @Post('submit/:id')
  submit(@Body() body: any, @Param('id') id: string) {
    return this.gov.submitForReview(body.userId, id);
  }

  @Post('approve/:id')
  approve(@Body() body: any, @Param('id') id: string) {
    return this.gov.approve(body.userId, body.orgId ?? null, id);
  }

  @Post('publish/:id')
  publish(@Body() body: any, @Param('id') id: string) {
    return this.gov.publish(body.userId, id);
  }

  @Post('reject/:id')
  reject(@Body() body: any, @Param('id') id: string) {
    return this.gov.reject(body.userId, id, body.reason);
  }

  @Get('list')
  list(@Body() body: any) {
    return this.gov.list(body?.orgId ?? null, body?.status);
  }

  @Post('delete/:id')
  remove(@Body() body: any, @Param('id') id: string) {
    return this.gov.remove(body.userId, id);
  }
}
