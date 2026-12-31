import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { IsMoney, IsWholeNumber } from '../../../common/numeric';
import type { SalesTeamAcceptEmailsFrom } from '@nusa-erp/core-manifest';

/** Largest value of the Decimal(15,2) and Int columns: a bigger one is a 400, not a database error */
export const AMOUNT_MAX = 9_999_999_999_999.99;
export const INT_MAX = 2_000_000_000;
export const SALES_TEAM_NAME_MAX = 120;
export const TAG_NAME_MAX = 50;
const ASSIGNMENT_DOMAIN_MAX = 2000;
const MEMBERS_MAX = 500;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const ACCEPT_EMAILS_FROM = ['EVERYONE', 'PARTNERS', 'FOLLOWERS', 'EMPLOYEES'] as const;
const ALIAS_PATTERN = /^[a-z0-9._+-]*$/;

export class SalesTeamMemberConfigDto {
  @IsUUID('all', { message: 'Invalid team member' })
  userId: string;

  @IsOptional()
  @IsWholeNumber('Member assignment limit')
  assignmentMax?: number;

  @IsOptional()
  @IsBoolean()
  assignmentOptout?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(ASSIGNMENT_DOMAIN_MAX, { message: 'Member assignment rule is too long' })
  assignmentDomain?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid member level' })
  levelId?: string | null;
}

export class PreviewSalesTeamDomainDto {
  @IsOptional()
  @IsString()
  @MaxLength(ASSIGNMENT_DOMAIN_MAX)
  domain?: string | null;

  @IsOptional()
  @IsUUID('all')
  teamId?: string | null;
}

class SalesTeamFields {
  @IsOptional()
  @IsUUID('all', { message: 'Invalid team leader' })
  leaderId?: string | null;

  @IsOptional()
  @IsMoney('Invoicing target', { decimals: 2 })
  invoicingTarget?: number;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(HEX_COLOR, { message: 'Color must be a hex code like #1664C0' })
  colorHex?: string | null;

  @IsOptional()
  @IsWholeNumber('Sequence')
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  useOpportunities?: boolean;

  @IsOptional()
  @IsBoolean()
  useLeads?: boolean;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || null : value))
  @IsString()
  @MaxLength(120, { message: 'Email alias must be at most 120 characters' })
  @Matches(ALIAS_PATTERN, { message: 'Email alias may only use lowercase letters, digits, ., _, + and -' })
  emailAlias?: string | null;

  @IsOptional()
  @IsIn(ACCEPT_EMAILS_FROM, { message: 'Invalid accept emails policy' })
  acceptEmailsFrom?: SalesTeamAcceptEmailsFrom;

  @IsOptional()
  @IsBoolean()
  assignmentEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  assignmentOptout?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(ASSIGNMENT_DOMAIN_MAX, { message: 'Assignment rule is too long' })
  assignmentDomain?: string | null;

  @IsOptional()
  @IsWholeNumber('Assignment limit')
  assignmentMax?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MEMBERS_MAX, { message: 'A team cannot have that many members' })
  @IsUUID('all', { each: true, message: 'Invalid team member' })
  memberIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MEMBERS_MAX, { message: 'A team cannot have that many members' })
  @ValidateNested({ each: true })
  @Type(() => SalesTeamMemberConfigDto)
  memberConfigs?: SalesTeamMemberConfigDto[];
}

export class CreateSalesTeamDto extends SalesTeamFields {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Sales team name is required' })
  @MaxLength(SALES_TEAM_NAME_MAX, { message: `Sales team name must be at most ${SALES_TEAM_NAME_MAX} characters` })
  name: string;
}

export class UpdateSalesTeamDto extends SalesTeamFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Sales team name is required' })
  @MaxLength(SALES_TEAM_NAME_MAX, { message: `Sales team name must be at most ${SALES_TEAM_NAME_MAX} characters` })
  name?: string;
}

class TagFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Matches(HEX_COLOR, { message: 'Color must be a hex code like #1664C0' })
  colorHex?: string | null;
}

export class CreateTagDto extends TagFields {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Tag name is required' })
  @MaxLength(TAG_NAME_MAX, { message: `Tag name must be at most ${TAG_NAME_MAX} characters` })
  name: string;
}

export class UpdateTagDto extends TagFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Tag name is required' })
  @MaxLength(TAG_NAME_MAX, { message: `Tag name must be at most ${TAG_NAME_MAX} characters` })
  name?: string;
}

export class CreateUtmDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(100, { message: 'Name must be at most 100 characters' })
  name: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid responsible user' })
  responsibleId?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(40, { message: 'Stage must be at most 40 characters' })
  stage?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20, { message: 'Too many tags' })
  @IsString({ each: true })
  @MaxLength(50, { each: true, message: 'Tag must be at most 50 characters' })
  tags?: string[];
}
