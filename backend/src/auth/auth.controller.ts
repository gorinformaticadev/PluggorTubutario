import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { AcceptTermsDto, ChangePasswordDto, LoginDto } from './auth.dto';
import {
  AllowPasswordChange,
  AllowTermsAcceptance,
  AuthGuard,
} from './auth.guard';
import { CURRENT_TERMS_VERSION } from './terms';
import {
  buildSessionCookie,
  clearSessionCookie,
  clientIp,
  headerString,
  isSecureRequest,
  toPublicUser,
  type RequestLike,
  type ResponseLike,
} from './auth.types';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: RequestLike,
    @Res({ passthrough: true }) res: ResponseLike,
  ): Promise<Record<string, unknown>> {
    const result = await this.auth.login(dto.phone, dto.password, {
      ip: clientIp(req),
      userAgent: headerString(req.headers['user-agent']),
    });
    res.setHeader(
      'Set-Cookie',
      buildSessionCookie(result.token, result.maxAgeSeconds, isSecureRequest(req)),
    );
    return { user: toPublicUser(result.user) };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  @AllowPasswordChange()
  @AllowTermsAcceptance()
  me(@Req() req: RequestLike): Record<string, unknown> {
    if (!req.user) {
      return { user: null };
    }
    return { user: toPublicUser(req.user) };
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @AllowPasswordChange()
  @AllowTermsAcceptance()
  async logout(
    @Req() req: RequestLike,
    @Res({ passthrough: true }) res: ResponseLike,
  ): Promise<Record<string, unknown>> {
    if (req.sessionId) {
      await this.auth.logout(req.sessionId);
    }
    res.setHeader('Set-Cookie', clearSessionCookie(isSecureRequest(req)));
    return { ok: true };
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @AllowPasswordChange()
  @AllowTermsAcceptance()
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @Req() req: RequestLike,
  ): Promise<Record<string, unknown>> {
    if (!req.user || !req.sessionId) {
      return { ok: false };
    }
    await this.auth.changePassword(
      req.user.id,
      req.sessionId,
      dto.currentPassword,
      dto.newPassword,
    );
    return { ok: true };
  }

  @Post('accept-terms')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  @AllowTermsAcceptance()
  async acceptTerms(
    @Body() dto: AcceptTermsDto,
    @Req() req: RequestLike,
  ): Promise<Record<string, unknown>> {
    if (!req.user) {
      return { ok: false, user: null };
    }
    if (!dto.accepted) {
      throw new BadRequestException('É necessário marcar o aceite dos termos para continuar.');
    }
    if (dto.version !== CURRENT_TERMS_VERSION) {
      throw new BadRequestException(
        'A versão dos termos foi atualizada. Recarregue a página e leia novamente.',
      );
    }
    const user = await this.auth.acceptTerms(req.user.id, dto.version, {
      ip: clientIp(req),
      userAgent: headerString(req.headers['user-agent']),
    });
    return { ok: true, user: toPublicUser(user) };
  }
}
