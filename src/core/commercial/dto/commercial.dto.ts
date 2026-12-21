import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { ToNumber } from '../../../common/to-number';

/** Largest value of the Decimal(15,2) and Int columns: a bigger one is a 400, not a database error */
export const AMOUNT_MAX = 9_999_999_999_999.99;
export const INT_MAX = 2_000_000_000;
export const SALES_TEAM_NAME_MAX = 120;
export const TAG_NAME_MAX = 50;
const ASSIGNMENT_DOMAIN_MAX = 2000;
const MEMBERS_MAX = 500;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

class SalesTeamFields {
  @IsOptional()
  @IsUUID('all', { message: 'Invalid team leader' })
  leaderId?: string | null;

  @IsOptional()
  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false }, { message: 'Invoicing target must be a number with at most 2 decimals' })
  @Min(0, { message: 'Invoicing target cannot be negative' })
  @Max(AMOUNT_MAX, { message: 'Invoicing target is too large' })
  invoicingTarget?: number;

  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'Sequence must be a whole number' })
  @Min(0, { message: 'Sequence cannot be negative' })
  @Max(INT_MAX, { message: 'Sequence is too large' })
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  assignmentEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(ASSIGNMENT_DOMAIN_MAX, { message: 'Assignment rule is too long' })
  assignmentDomain?: string | null;

  @IsOptional()
  @ToNumber()
  @IsInt({ message: 'Assignment limit must be a whole number' })
  @Min(0, { message: 'Assignment limit cannot be negative' })
  @Max(INT_MAX, { message: 'Assignment limit is too large' })
  assignmentMax?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MEMBERS_MAX, { message: 'A team cannot have that many members' })
  @IsUUID('all', { each: true, message: 'Invalid team member' })
  memberIds?: string[];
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
