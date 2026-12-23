import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { ProductsModule } from '../products/products.module';
import { PriceListActiveGuard, RetailActiveGuard, RetailController } from './retail.controller';
import { RetailService } from './retail.service';

// Price lists live in ProductsModule and reach POS through the core PriceResolverService; POS never imports Retail
@Module({
  imports: [InventoryModule, ProductsModule],
  controllers: [RetailController],
  providers: [RetailActiveGuard, PriceListActiveGuard, RetailService],
})
export class RetailModule {}
