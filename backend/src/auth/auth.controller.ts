import {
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
import { ChangePasswordDto, LoginDto } from './auth.dto';
import { AllowPasswordChange, AuthGuard } from './auth.guard';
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
}
