import { Global, Module } from '@nestjs/common';
import { DomainEventsService } from './domain-events.service';
import { PostingHooksService } from './posting-hooks.service';
import { PriceResolverService } from './price-resolver.service';
import { OrderFulfilmentService } from './order-fulfilment.service';

@Global()
@Module({
  providers: [DomainEventsService, PostingHooksService, PriceResolverService, OrderFulfilmentService],
  exports: [DomainEventsService, PostingHooksService, PriceResolverService, OrderFulfilmentService],
})
export class DomainEventsModule {}
