import { OnModuleInit } from '@nestjs/common';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
import { OrderQuantitiesService } from './order-quantities.service';
export declare class OrderCancelGuardService implements OnModuleInit {
    private readonly hooks;
    private readonly quantities;
    constructor(hooks: PostingHooksService, quantities: OrderQuantitiesService);
    onModuleInit(): void;
}
