import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested, IsNumber } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type { MpsFlow, MpsScale, MpsTrigger, MpsView } from '@nusa-erp/core-manifest';
import { QUANTITY_MAX, ToNumber, toInt } from '../../../common/numeric';

const SCALES: MpsScale[] = ['DAY', 'WEEK', 'MONTH', 'YEAR'];
const TRIGGERS: MpsTrigger[] = ['MANUAL', 'AUTOMATIC', 'NEVER'];
const VIEWS: MpsView[] = ['ALL', 'TO_REPLENISH', 'TOO_LOW', 'TOO_HIGH', 'LOW_FORECAST', 'COMPONENTS'];
const FLOWS: MpsFlow[] = ['DEMAND', 'INDIRECT', 'REPLENISHMENT'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class QueryMpsDto {
  @IsOptional()
  @IsIn(SCALES)
  scale?: MpsScale;

  @IsOptional()
  @IsIn(VIEWS)
  view?: MpsView;

  @IsOptional()
  @IsIn(TRIGGERS)
  trigger?: MpsTrigger;

  @IsOptional()
  @IsUUID('all')
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @IsOptional()
  @Transform(toInt)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

class MpsSettingsDto {
  @IsOptional()
  @IsUUID('all')
  bomId?: string | null;

  @IsOptional()
  @IsUUID('all')
  vendorId?: string | null;

  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(QUANTITY_MAX)
  safetyStock: number;

  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(QUANTITY_MAX)
  minToReplenish: number;

  @IsIn(TRIGGERS)
  trigger: MpsTrigger;

  @IsOptional()
  @ToNumber()
  @IsInt()
  @Min(0)
  @Max(3650)
  leadTimeDays?: number | null;
}

export class CreateMpsScheduleDto extends MpsSettingsDto {
  @IsUUID('all')
  productId: string;

  @IsUUID('all')
  warehouseId: string;
}

export class UpdateMpsScheduleDto extends MpsSettingsDto {
  @ToNumber()
  @IsInt()
  version: number;
}

class MpsCellDto {
  @Matches(DAY)
  start: string;

  @IsOptional()
  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(QUANTITY_MAX)
  forecast?: number;

  @ValidateIf((c: MpsCellDto) => c.replenish !== undefined && c.replenish !== null)
  @ToNumber()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(QUANTITY_MAX)
  replenish?: number | null;
}

export class SaveMpsCellsDto {
  @IsIn(SCALES)
  scale: MpsScale;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => MpsCellDto)
  cells: MpsCellDto[];
}

export class MpsReplenishDto {
  @IsIn(SCALES)
  scale: MpsScale;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  scheduleIds?: string[];

  @IsIn(['DUE', 'NEXT'])
  mode: 'DUE' | 'NEXT';
}

export class QueryMpsDocumentsDto {
  @IsIn(SCALES)
  scale: MpsScale;

  @Matches(DAY)
  start: string;

  @IsIn(FLOWS)
  flow: MpsFlow;
}
