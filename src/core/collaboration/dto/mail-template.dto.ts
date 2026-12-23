import { IsBoolean, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';

const MAIL_BODY_MAX = 10_000;
const trimText = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateMailTemplateDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'Template name is required' })
  @IsString()
  @MaxLength(150, { message: 'Template name must be at most 150 characters' })
  name!: string;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(60)
  model?: string;

  @Transform(trimText)
  @IsNotEmpty({ message: 'Subject is required' })
  @IsString()
  @MaxLength(255, { message: 'Subject must be at most 255 characters' })
  subject!: string;

  @Transform(trimText)
  @IsNotEmpty({ message: 'Email body is required' })
  @IsString()
  @MaxLength(MAIL_BODY_MAX)
  body!: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateMailTemplateDto {
  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Template name is required' })
  @IsString()
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @Transform(trimText)
  @IsString()
  @MaxLength(60)
  model?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Subject is required' })
  @IsString()
  @MaxLength(255)
  subject?: string;

  @IsOptional()
  @Transform(trimText)
  @IsNotEmpty({ message: 'Email body is required' })
  @IsString()
  @MaxLength(MAIL_BODY_MAX)
  body?: string;

  @IsOptional()
  @IsUUID('4', { message: 'Company ID must be a valid UUID' })
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
