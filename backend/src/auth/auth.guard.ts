import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from './auth.service';
import {
  headerString,
  readCookie,
  SESSION_COOKIE,
  type RequestLike,
} from './auth.types';
import { hasAcceptedCurrentTerms } from './terms';

export const ALLOW_PASSWORD_CHANGE_KEY = 'allowPasswordChange';
export const AllowPasswordChange = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_KEY, true);

export const ALLOW_TERMS_ACCEPTANCE_KEY = 'allowTermsAcceptance';
export const AllowTermsAcceptance = () =>
  SetMetadata(ALLOW_TERMS_ACCEPTANCE_KEY, true);

export const ROLES_KEY = 'roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

function extractToken(req: RequestLike): string | null {
  const fromCookie = readCookie(headerString(req.headers.cookie), SESSION_COOKIE);
  if (fromCookie) {
    return fromCookie;
  }
  const authorization = headerString(req.headers.authorization);
  if (authorization.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7).trim();
  }
  return null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestLike>();
    const token = extractToken(req);
    if (!token) {
      throw new UnauthorizedException('Não autenticado.');
    }

    const session = await this.auth.validateSession(token);
    if (!session) {
      throw new UnauthorizedException('Sessão expirada ou inválida.');
    }

    req.user = session.user;
    req.sessionId = session.sessionId;

    const allowPasswordChange = this.reflector.getAllAndOverride<boolean>(
      ALLOW_PASSWORD_CHANGE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (session.user.mustChangePassword && !allowPasswordChange) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'É obrigatório trocar a senha antes de continuar.',
      });
    }

    const allowTermsAcceptance = this.reflector.getAllAndOverride<boolean>(
      ALLOW_TERMS_ACCEPTANCE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!allowTermsAcceptance && !hasAcceptedCurrentTerms(session.user)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'TERMS_ACCEPTANCE_REQUIRED',
        message: 'É obrigatório aceitar os Termos de Uso e Privacidade (LGPD) antes de continuar.',
      });
    }
    return true;
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) {
      return true;
    }
    const req = context.switchToHttp().getRequest<RequestLike>();
    const user = req.user;
    if (!user || !roles.includes(user.role)) {
      throw new ForbiddenException('Acesso restrito ao administrador.');
    }
    return true;
  }
}
