import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { AuthGuard, RolesGuard } from '../auth/auth.guard';

@Controller('organizations')
@UseGuards(AuthGuard, RolesGuard)
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get()
  list() { return this.orgs.listOrganizations(); }

  @Post()
  create(@Body() body: { name: string; slug: string }) {
    return this.orgs.createOrganization(body.name, body.slug);
  }

  @Post(':id/members')
  addMember(@Param('id') id: string, @Body() body: { userId: string; role?: string }) {
    return this.orgs.addMembership(body.userId, id, (body.role as any) ?? 'USER');
  }

}
