import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsOptional, IsUUID, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

/** One of the three */
export class AllocationSourceDto {
  @ValidateIf((o: AllocationSourceDto) => !o.batchId && !o.productionId)
  @IsUUID('all', { message: 'Say which document the goods come with' })
  operationId?: string;

  @ValidateIf((o: AllocationSourceDto) => !o.operationId && !o.productionId)
  @IsUUID('all')
  batchId?: string;

  @ValidateIf((o: AllocationSourceDto) => !o.operationId && !o.batchId)
  @IsUUID('all')
  productionId?: string;
}

export class AllocationLabelsDto extends AllocationSourceDto {
  @IsOptional()
  @IsIn(['a4-2x7', 'a4-4x7', 'a4-4x12', 'roll'])
  format?: 'a4-2x7' | 'a4-4x7' | 'a4-4x12' | 'roll';
}

export class AllocationLineDto {
  @IsUUID('all')
  demandId: string;

  @IsUUID('all')
  productId: string;

  @IsNumber({ maxDecimalPlaces: 6, allowNaN: false, allowInfinity: false }, { message: 'The quantity must be a number' })
  @Min(0.000001, { message: 'Assign more than zero' })
  @Max(99999999999)
  quantity: number;
}

export class AllocateDto extends AllocationSourceDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Choose what to assign' })
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AllocationLineDto)
  lines: AllocationLineDto[];
}

export class DeallocateDto extends AllocationSourceDto {
  @IsUUID('all')
  demandId: string;

  @IsOptional()
  @IsUUID('all')
  productId?: string;
}
