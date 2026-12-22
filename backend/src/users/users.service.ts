import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import {
  generateTemporaryPassword,
  hashPassword,
  isValidPhone,
  normalizePhone,
  passwordPolicyError,
} from '../auth/password.util';
import { toPublicUser, type PublicUser } from '../auth/auth.types';
import type { CreateUserDto, UpdateUserDto } from './users.dto';

export interface AdminUserView extends PublicUser {
  failedLoginAttempts: number;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  private toAdminView(user: {
    id: string;
    phone: string;
    passwordHash: string;
    role: string;
    active: boolean;
    mustChangePassword: boolean;
    failedLoginAttempts: number;
    lockedUntil: Date | null;
    termsAcceptedVersion: string | null;
    termsAcceptedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): AdminUserView {
    return {
      ...toPublicUser(user),
      failedLoginAttempts: user.failedLoginAttempts,
    };
  }

  async list(): Promise<{ users: AdminUserView[] }> {
    const users = await this.prisma.user.findMany({ orderBy: { createdAt: 'asc' } });
    return { users: users.map((u) => this.toAdminView(u)) };
  }

  async create(dto: CreateUserDto): Promise<{ user: AdminUserView; temporaryPassword: string | null }> {
    const phone = normalizePhone(dto.phone);
    if (!isValidPhone(phone)) {
      throw new BadRequestException('Telefone inválido: informe de 10 a 15 dígitos.');
    }
    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing) {
      throw new ConflictException('Telefone já cadastrado.');
    }

    const role = dto.role ?? 'USER';
    let temporaryPassword: string | null = null;
    let plainPassword = dto.password?.trim() ?? '';
    if (plainPassword) {
      const policyError = passwordPolicyError(plainPassword, phone);
      if (policyError) {
        throw new BadRequestException(policyError);
      }
    } else {
      plainPassword = generateTemporaryPassword();
      temporaryPassword = plainPassword;
    }

    const passwordHash = await hashPassword(plainPassword);
    const user = await this.prisma.user.create({
      data: {
        phone,
        passwordHash,
        role,
        active: true,
        mustChangePassword: true,
      },
    });
    return { user: this.toAdminView(user), temporaryPassword };
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateUserDto,
  ): Promise<{ user: AdminUserView }> {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) {
      throw new NotFoundException('Usuário não encontrado.');
    }

    const nextRole = dto.role ?? target.role;
    const nextActive = dto.active ?? target.active;
    let nextPhone = target.phone;
    if (dto.phone !== undefined) {
      nextPhone = normalizePhone(dto.phone);
      if (!isValidPhone(nextPhone)) {
        throw new BadRequestException('Telefone inválido: informe de 10 a 15 dígitos.');
      }
      if (nextPhone !== target.phone) {
        const existing = await this.prisma.user.findUnique({ where: { phone: nextPhone } });
        if (existing && existing.id !== target.id) {
          throw new ConflictException('Telefone já cadastrado.');
        }
      }
    }

    if (id === actorId && !nextActive) {
      throw new BadRequestException('Não é possível desativar o próprio usuário.');
    }
    if (id === actorId && nextRole !== 'SUPER_ADMIN') {
      throw new BadRequestException('Não é possível remover o próprio perfil de administrador.');
    }

    const losesAdmin =
      target.active && target.role === 'SUPER_ADMIN' && (!nextActive || nextRole !== 'SUPER_ADMIN');
    if (losesAdmin) {
      const otherAdmins = await this.prisma.user.count({
        where: { id: { not: target.id }, role: 'SUPER_ADMIN', active: true },
      });
      if (otherAdmins === 0) {
        throw new BadRequestException('Deve existir pelo menos um SUPER_ADMIN ativo.');
      }
    }

    const user = await this.prisma.user.update({
      where: { id },
      data: { role: nextRole, active: nextActive, phone: nextPhone },
    });
    if (!nextActive) {
      await this.auth.revokeUserSessions(id);
    }
    return { user: this.toAdminView(user) };
  }

  async unlock(id: string): Promise<{ user: AdminUserView }> {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) {
      throw new NotFoundException('Usuário não encontrado.');
    }
    const user = await this.prisma.user.update({
      where: { id },
      data: { failedLoginAttempts: 0, lockedUntil: null },
    });
    return { user: this.toAdminView(user) };
  }

  async resetPassword(
    actorId: string,
    id: string,
  ): Promise<{ user: AdminUserView; temporaryPassword: string }> {
    if (id === actorId) {
      throw new BadRequestException('Use a opção de alterar a própria senha.');
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) {
      throw new NotFoundException('Usuário não encontrado.');
    }
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const user = await this.prisma.user.update({
      where: { id },
      data: {
        passwordHash,
        mustChangePassword: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    await this.auth.revokeUserSessions(id);
    return { user: this.toAdminView(user), temporaryPassword };
  }
}
