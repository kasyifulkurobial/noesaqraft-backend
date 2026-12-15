import { OnModuleInit } from '@nestjs/common';
import { PostingHooksService } from '../../core/events/posting-hooks.service';
export declare class InventoryReferenceGuardService implements OnModuleInit {
    private readonly hooks;
    constructor(hooks: PostingHooksService);
    onModuleInit(): void;
}
