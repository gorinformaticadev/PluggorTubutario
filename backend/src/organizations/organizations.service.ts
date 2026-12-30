import { BadRequestException, Injectable, ForbiddenException, NotFoundException, Inject, forwardRef } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

export type OrgRole = 'SUPER_ADMIN' | 'ADMIN' | 'USER';

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService, @Inject(forwardRef(() => AuditService)) private readonly audit: AuditService) {}

  private async getUserRole(userId: string): Promise<string> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    if (!u || !u.active) throw new ForbiddenException('Usuário inválido.');
    return u.role;
  }

  private isGlobalAdmin(role: string): boolean {
    return role === 'SUPER_ADMIN';
  }

  async createOrganization(actorUserId: string, name: string, slug: string) {
    const role = await this.getUserRole(actorUserId);
    if (!this.isGlobalAdmin(role)) throw new ForbiddenException('Apenas administrador global pode criar organizações.');
    if (typeof name !== 'string' || !name.trim() || name.length > 120) {
      throw new BadRequestException('Nome da organização inválido.');
    }
    if (typeof slug !== 'string' || !/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug)) {
      throw new BadRequestException('Slug da organização inválido.');
    }
    const org = await this.prisma.organization.create({ data: { name: name.trim(), slug } });
    await this.audit.log({ orgId: org.id, action: 'organization.create', resourceType: 'Organization', resourceId: org.id, actorUserId, actorType: 'admin' });
    return org;
  }

  async listOrganizations() {
    return this.prisma.organization.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async getOrganization(actorUserId: string, orgId: string) {
    const role = await this.getUserRole(actorUserId);
    if (!this.isGlobalAdmin(role)) {
      await this.assertMembership(actorUserId, orgId, 'USER');
    }
    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException('Organização não encontrada.');
    return org;
  }

  async addMembership(actorUserId: string, targetUserId: string, orgId: string, role: OrgRole = 'USER') {
    if (role !== 'USER' && role !== 'ADMIN') {
      throw new BadRequestException('Papel de membership inválido.');
    }
    const actorRole = await this.getUserRole(actorUserId);
    const globalAdmin = this.isGlobalAdmin(actorRole);
    if (!globalAdmin) {
      await this.assertMembership(actorUserId, orgId, 'ADMIN');
      if (role !== 'USER') throw new ForbiddenException('Administrador da organização só pode adicionar usuários com perfil USER.');
    }
    await this.getOrganization(actorUserId, orgId);
    // impedir que usuário não existente
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target || !target.active) throw new ForbiddenException('Usuário alvo inválido.');
    const result = await this.prisma.membership.upsert({
      where: { userId_orgId: { userId: targetUserId, orgId } },
      create: { userId: targetUserId, orgId, role, active: true },
      update: { role, active: true },
    });
    await this.audit.log({ orgId, action: 'membership.add', resourceType: 'Membership', resourceId: result.id, actorUserId, actorType: globalAdmin ? 'admin' : 'user', metadata: { targetUserId, role } });
    return result;
  }

  async removeMembership(userId: string, orgId: string) {
    await this.prisma.membership.deleteMany({ where: { userId, orgId } });
  }

  async getMembership(userId: string, orgId: string, client: any = this.prisma) {
    return client.membership.findUnique({ where: { userId_orgId: { userId, orgId } } });
  }

  async assertMembership(userId: string, orgId: string, minRole?: OrgRole, client: any = this.prisma) {
    const m = await this.getMembership(userId, orgId, client);
    if (!m || !m.active) {
      throw new ForbiddenException('Acesso à organização negado.');
    }
    if (minRole && !this.roleAtLeast(m.role, minRole)) {
      throw new ForbiddenException('Permissão insuficiente na organização.');
    }
    return m;
  }

  private roleAtLeast(actual: string, min: OrgRole): boolean {
    const rank: Record<string, number> = { USER: 1, ADMIN: 2, SUPER_ADMIN: 3 };
    return (rank[actual] ?? 0) >= (rank[min] ?? 99);
  }

  async listUserOrgs(userId: string) {
    return this.prisma.membership.findMany({ where: { userId, active: true }, include: { org: true } });
  }
}
