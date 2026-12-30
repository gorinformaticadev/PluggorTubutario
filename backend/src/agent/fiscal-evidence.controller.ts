import { Body, Controller, Header, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrivacyService } from '../privacy/privacy.service';
import { FiscalInvestigationService } from './fiscal-investigation.service';

class FiscalEvidenceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  question!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orgId?: string;
}

@Controller('fiscal/evidence')
@UseGuards(AuthGuard)
export class FiscalEvidenceController {
  constructor(private readonly investigation: FiscalInvestigationService, private readonly privacy: PrivacyService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  async search(@Body() dto: FiscalEvidenceDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) throw new UnauthorizedException('Não autenticado.');
    const question = this.privacy.mask(dto.question).masked;
    // Public web query remains disabled in this endpoint until end-to-end redaction is verified.
    const result = await this.investigation.investigate({ userId, orgId: dto.orgId, question });
    const maskEvidence = (item: (typeof result.base)[number]) => ({
      ...item,
      content: this.privacy.mask(item.content).masked,
      documentTitle: this.privacy.mask(item.documentTitle).masked,
      source: item.source ? this.privacy.mask(item.source).masked : null,
    });
    return { ...result, base: result.base.map(maskEvidence), web: result.web.map(maskEvidence) };
  }
}
