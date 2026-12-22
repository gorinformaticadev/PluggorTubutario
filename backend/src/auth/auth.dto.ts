import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AcceptTermsDto {
  @IsBoolean()
  accepted!: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  version!: string;
}

export class LoginDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;
}

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  newPassword!: string;
}
