import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';

const QTY = { maxDecimalPlaces: 4, allowNaN: false, allowInfinity: false };
const QTY_MAX = 99999999999;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const list = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value);

export class QueryScanDto {
  @IsString()
  @IsNotEmpty({ message: 'Scan or type a code' })
  @MaxLength(200)
  code: string;
}

export class StartScanDto {
  @ValidateIf((o: StartScanDto) => !o.sourceLocationId && !o.countLocationId)
  @IsUUID('all', { message: 'Choose an operation type or a location' })
  operationTypeId?: string;

  @IsOptional()
  @IsUUID('all')
  sourceLocationId?: string;

  @IsOptional()
  @IsUUID('all')
  countLocationId?: string;
}

export class AwaitingLotDto {
  @IsUUID('all')
  productId: string;

  @IsNumber(QTY)
  @Min(0.0001)
  @Max(QTY_MAX)
  quantity: number;
}

export class ScanDto extends QueryScanDto {
  @IsOptional()
  @IsUUID('all')
  sourceLocationId?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => AwaitingLotDto)
  awaiting?: AwaitingLotDto | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  recentLineIds?: string[];
}

export class SetScannedLineDto {
  @ValidateIf((o: SetScannedLineDto) => o.quantity !== null)
  @IsNumber(QTY, { message: 'The quantity must be a number (max. 4 decimals)' })
  @Min(0, { message: 'The quantity cannot be negative' })
  @Max(QTY_MAX)
  quantity: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lotNumber?: string | null;

  @IsOptional()
  @IsDateString({}, { message: 'Invalid expiration date' })
  expirationDate?: string | null;
}

export class SettleUncountedDto {
  @IsIn(['zero', 'skip'])
  mode: 'zero' | 'skip';
}

export class StockRowDto {
  @IsUUID('all')
  productId: string;

  @IsUUID('all')
  locationId: string;

  @IsOptional()
  @IsUUID('all')
  lotId?: string | null;

  @IsOptional()
  @IsUUID('all')
  packageId?: string | null;

  @IsOptional()
  @IsUUID('all')
  ownerId?: string | null;
}

export class RelocateRowDto extends StockRowDto {
  @IsOptional()
  @IsNumber(QTY, { message: 'The quantity must be a number (max. 4 decimals)' })
  @Min(0.0001, { message: 'The quantity must be greater than 0' })
  @Max(QTY_MAX)
  quantity?: number;
}

export class RelocateStockDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose the stock to move' })
  @ArrayMaxSize(200, { message: 'Move at most 200 rows at once' })
  @ValidateNested({ each: true })
  @Type(() => RelocateRowDto)
  rows: RelocateRowDto[];

  @IsOptional()
  @IsUUID('all', { message: 'Invalid destination location' })
  destinationLocationId?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid package' })
  packageId?: string | null;

  @IsOptional()
  @IsBoolean()
  newPackage?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class RequestCountDto {
  @ValidateIf((o: RequestCountDto) => !o.locationIds?.length)
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose what has to be counted' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => StockRowDto)
  rows?: StockRowDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100, { message: 'Ask for at most 100 locations at once' })
  @IsUUID('all', { each: true })
  locationIds?: string[];

  @Matches(DAY, { message: 'Choose the date of the count' })
  date: string;

  @IsOptional()
  @IsUUID('all', { message: 'Invalid person' })
  responsibleId?: string | null;

  @IsOptional()
  @IsBoolean()
  showExpected?: boolean;
}

/** `ids`, or what a transfer moves */
class LabelsOfDto {
  @ValidateIf((o: LabelsOfDto) => !o.operationId)
  @Transform(list)
  @IsArray({ message: 'Choose what to print' })
  @ArrayMinSize(1, { message: 'Choose what to print' })
  @ArrayMaxSize(200, { message: 'Print the labels of at most 200 records at once' })
  @IsUUID('all', { each: true })
  ids?: string[];

  @IsOptional()
  @IsUUID('all')
  operationId?: string;

  @IsOptional()
  @IsIn(['a4-2x7', 'a4-4x7', 'a4-4x12', 'roll'])
  format?: 'a4-2x7' | 'a4-4x7' | 'a4-4x12' | 'roll';

  /** Labels of each; for a transfer, one per piece when it is left out */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'The number of labels must be a whole number' })
  @Min(1, { message: 'Print at least 1 label' })
  @Max(500, { message: 'Print at most 500 labels of one product' })
  copies?: number;
}

export class ProductLabelsDto extends LabelsOfDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  price?: boolean;
}

export class LotLabelsDto extends LabelsOfDto {}

export class LocationLabelsDto extends LabelsOfDto {}
