import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateUserDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  phone!: string;

  @IsOptional()
  @IsIn(['USER', 'SUPER_ADMIN'])
  role?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsIn(['USER', 'SUPER_ADMIN'])
  role?: string;
}
