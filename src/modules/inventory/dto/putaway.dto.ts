import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';

const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
const toBool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

export class CreatePutawayRuleDto {
  @IsUUID('all', { message: 'Invalid location ID' })
  locationInId: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product category ID' })
  categoryId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true, message: 'Invalid package type ID' })
  packageTypeIds?: string[];

  @IsOptional()
  @IsIn(['NO', 'LAST_USED', 'CLOSEST'])
  sublocation?: 'NO' | 'LAST_USED' | 'CLOSEST';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid storage category ID' })
  storageCategoryId?: string | null;

  @IsUUID('all', { message: 'Invalid location ID' })
  locationOutId: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePutawayRuleDto {
  @IsOptional()
  @IsUUID('all', { message: 'Invalid location ID' })
  locationInId?: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product ID' })
  productId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid product category ID' })
  categoryId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true, message: 'Invalid package type ID' })
  packageTypeIds?: string[];

  @IsOptional()
  @IsIn(['NO', 'LAST_USED', 'CLOSEST'])
  sublocation?: 'NO' | 'LAST_USED' | 'CLOSEST';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid storage category ID' })
  storageCategoryId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid location ID' })
  locationOutId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class QueryPutawayRulesDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID('all')
  locationInId?: string;

  @IsOptional()
  @IsUUID('all')
  productId?: string;

  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  includeInactive?: boolean;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class CreateRevaluationDto {
  @IsUUID('all', { message: 'Invalid product ID' })
  productId: string;

  /** What the whole stock on hand of the product is worth after the revaluation */
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(9999999999999.99, { message: 'Revaluation value exceeds column limit' })
  newValue: number;

  @IsString()
  @MinLength(5, { message: 'The reason needs at least 5 characters' })
  @MaxLength(255)
  reason: string;
}
