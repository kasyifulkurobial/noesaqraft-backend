import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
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
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  description?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Owner must be a valid user' })
  ownerId?: string | null;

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
  @Transform(trimText)
  @IsString()
  @MaxLength(255)
  description?: string | null;

  @IsOptional()
  @IsUUID('4', { message: 'Owner must be a valid user' })
  ownerId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateMailTemplateAttachmentDto {
  @Transform(trimText)
  @IsNotEmpty({ message: 'File name is required' })
  @IsString()
  @MaxLength(255)
  fileName!: string;

  /** base64 data URI */
  @IsString()
  @MaxLength(7_000_000, { message: 'The file is too large (max ~5 MB)' })
  fileData!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  mimeType?: string;

  @IsOptional()
  @IsInt()
  fileSize?: number;
}
