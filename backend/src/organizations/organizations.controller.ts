import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { AuthGuard, RolesGuard, Roles } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';

@Controller('organizations')
@UseGuards(AuthGuard, RolesGuard)
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get()
  list(@Req() req: RequestLike) {
    // Usuário comum vê apenas suas orgs; admin global vê todas.
    const user = req.user!;
    if (user.role === 'SUPER_ADMIN') {
      return this.orgs.listOrganizations();
    }
    return this.orgs.listUserOrgs(user.id);
  }

  @Post()
  @Roles('SUPER_ADMIN')
  create(@Body() body: { name: string; slug: string }, @Req() req: RequestLike) {
    return this.orgs.createOrganization(req.user!.id, body.name, body.slug);
  }

  @Post(':id/members')
  addMember(
    @Param('id') id: string,
    @Body() body: { userId: string; role?: 'ADMIN' | 'USER' },
    @Req() req: RequestLike,
  ) {
    return this.orgs.addMembership(req.user!.id, body.userId, id, body.role ?? 'USER');
  }

  @Get(':id/members')
  listMembers(@Param('id') id: string, @Req() req: RequestLike) {
    return this.orgs.listMembers(req.user!.id, id);
  }

  @Delete(':id/members/:userId')
  removeMember(@Param('id') id: string, @Param('userId') userId: string, @Req() req: RequestLike) {
    return this.orgs.removeOrganizationMember(req.user!.id, userId, id);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: RequestLike) {
    return this.orgs.getOrganization(req.user!.id, id);
  }
}
