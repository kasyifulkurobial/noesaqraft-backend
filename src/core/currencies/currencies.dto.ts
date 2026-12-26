import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsNumber, IsOptional, IsPositive, IsString, Matches, Max, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';

export class CurrencyRateInputDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Rate date must be YYYY-MM-DD' })
  date!: string;

  @IsNumber({ maxDecimalPlaces: 10 }, { message: 'Rate must be a number' })
  @IsPositive({ message: 'Rate must be greater than 0' })
  @Max(1_000_000_000)
  rate!: number;
}

// ValidateIf, not IsOptional: an explicit null is rejected instead of reaching a required column
const given = (_: unknown, value: unknown) => value !== undefined;

export class UpdateCurrencyDto {
  @ValidateIf(given)
  @IsString()
  @MinLength(1, { message: 'Name is required' })
  @MaxLength(100)
  name?: string;

  @ValidateIf(given)
  @IsString()
  @MinLength(1, { message: 'Symbol is required' })
  @MaxLength(10)
  symbol?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  unitLabel?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  subunitLabel?: string | null;

  @ValidateIf(given)
  @IsIn(['before', 'after'])
  position?: 'before' | 'after';

  @ValidateIf(given)
  @IsBoolean()
  isActive?: boolean;

  @ValidateIf(given)
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CurrencyRateInputDto)
  rates?: CurrencyRateInputDto[];
}

export class CreateCurrencyDto extends UpdateCurrencyDto {
  @Matches(/^[A-Z]{3}$/, { message: 'Currency code is 3 upper case letters' })
  code!: string;

  @IsString()
  @MinLength(1, { message: 'Name is required' })
  @MaxLength(100)
  declare name: string;

  @IsString()
  @MinLength(1, { message: 'Symbol is required' })
  @MaxLength(10)
  declare symbol: string;
}
