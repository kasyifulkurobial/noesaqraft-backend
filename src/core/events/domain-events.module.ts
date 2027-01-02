import { Global, Module } from '@nestjs/common';
import { DomainEventsService } from './domain-events.service';
import { PostingHooksService } from './posting-hooks.service';
import { PriceResolverService } from './price-resolver.service';
import { OrderFulfilmentService } from './order-fulfilment.service';
import { KitRecipeService } from './kit-recipe.service';
import { ProductionSupplyService } from './production-supply.service';

@Global()
@Module({
  providers: [DomainEventsService, PostingHooksService, PriceResolverService, OrderFulfilmentService, KitRecipeService, ProductionSupplyService],
  exports: [DomainEventsService, PostingHooksService, PriceResolverService, OrderFulfilmentService, KitRecipeService, ProductionSupplyService],
})
export class DomainEventsModule {}
