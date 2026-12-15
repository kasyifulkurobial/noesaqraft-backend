import type { PosLoyaltyProgramDto } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import { PosActor } from './pos-access';
import { PosConfigService } from './pos-config.service';
import { LoyaltyProgramDto } from './dto/pos.dto';
export declare class PosLoyaltyAdminService {
    private readonly prisma;
    private readonly config;
    constructor(prisma: PrismaService, config: PosConfigService);
    list(actor: PosActor): Promise<Array<PosLoyaltyProgramDto & {
        uses: number;
    }>>;
    get(actor: PosActor, id: string): Promise<PosLoyaltyProgramDto>;
    save(actor: PosActor, id: string | null, dto: LoyaltyProgramDto): Promise<PosLoyaltyProgramDto>;
}
