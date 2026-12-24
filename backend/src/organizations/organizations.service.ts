import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export type OrgRole = 'SUPER_ADMIN' | 'ADMIN' | 'USER';

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createOrganization(name: string, slug: string) {
    return this.prisma.organization.create({ data: { name, slug } });
  }

  async listOrganizations() {
    return this.prisma.organization.findMany({ orderBy: { createdAt: 'asc' } });
  }

  async getOrganization(orgId: string) {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) throw new NotFoundException('Organização não encontrada.');
    return org;
  }

  async addMembership(userId: string, orgId: string, role: OrgRole = 'USER') {
    await this.getOrganization(orgId);
    return this.prisma.membership.upsert({
      where: { userId_orgId: { userId, orgId } },
      create: { userId, orgId, role, active: true },
      update: { role, active: true },
    });
  }

  async removeMembership(userId: string, orgId: string) {
    await this.prisma.membership.deleteMany({ where: { userId, orgId } });
  }

  async getMembership(userId: string, orgId: string) {
    return this.prisma.membership.findUnique({ where: { userId_orgId: { userId, orgId } } });
  }

  async assertMembership(userId: string, orgId: string, minRole?: OrgRole) {
    const m = await this.getMembership(userId, orgId);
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
