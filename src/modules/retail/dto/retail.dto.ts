import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export { PriceListDto, PriceListItemInputDto } from '../../products/dto/price-list.dto';

export class RetailCatalogQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID('all')
  templateId?: string;

  @IsOptional()
  @IsUUID('all')
  registerId?: string;
}
