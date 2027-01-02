import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : parseInt(String(value), 10));
const toBool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

export enum RouteUse {
  product = 'product',
  category = 'category',
  warehouse = 'warehouse',
  sale = 'sale',
}

export class StockRulePayloadDto {
  @IsIn(['PULL', 'PUSH', 'PULL_PUSH', 'BUY', 'MANUFACTURE'])
  action: 'PULL' | 'PUSH' | 'PULL_PUSH' | 'BUY' | 'MANUFACTURE';

  @IsOptional()
  @IsUUID('all', { message: 'Invalid location ID' })
  sourceLocationId?: string | null;

  @IsUUID('all', { message: 'Choose where the goods go' })
  destinationLocationId: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid operation type ID' })
  operationTypeId?: string | null;

  @IsOptional()
  @IsIn(['STOCK', 'ORDER', 'STOCK_ELSE_ORDER'])
  supply?: 'STOCK' | 'ORDER' | 'STOCK_ELSE_ORDER';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  leadDays?: number;

  @IsOptional()
  @IsBoolean()
  isAutomatic?: boolean;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid warehouse ID' })
  warehouseId?: string | null;
}

/** The whole route: what is left out is emptied, except the products. The rules of a built-in route are ignored. */
export class SaveStockRouteDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Give the route a name' })
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sequence?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  forProduct?: boolean;

  @IsOptional()
  @IsBoolean()
  forCategory?: boolean;

  @IsOptional()
  @IsBoolean()
  forWarehouse?: boolean;

  @IsOptional()
  @IsBoolean()
  forSale?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  categoryIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  warehouseIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StockRulePayloadDto)
  rules?: StockRulePayloadDto[];
}

export class QueryStockRoutesDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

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

export class ProductRoutesPayloadDto {
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  routeIds: string[];
}
