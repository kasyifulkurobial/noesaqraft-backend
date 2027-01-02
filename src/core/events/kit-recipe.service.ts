import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface KitRecipe {
  /** Base units of the kit that `components` are for */
  kitQuantity: Prisma.Decimal;
  /** Nested kits are already replaced by what is in them; a product appears once. The cost shares add up to 1 */
  components: Array<{ productId: string; uomId: string; baseQuantity: Prisma.Decimal; costShare: Prisma.Decimal }>;
}

type Resolver = (db: Db, scope: { tenantId: string; companyId: string }, productIds: string[]) => Promise<Map<string, KitRecipe>>;

/**
 * Lets Manufacturing, which owns the recipes, tell Inventory which products are kits and what is in them, without Inventory
 * importing it. Products absent from the result are not kits.
 */
@Injectable()
export class KitRecipeService {
  private resolver: Resolver | null = null;

  register(resolver: Resolver): void {
    this.resolver = resolver;
  }

  async resolve(db: Db, scope: { tenantId: string; companyId: string }, productIds: string[]): Promise<Map<string, KitRecipe>> {
    if (!this.resolver || productIds.length === 0) return new Map();
    return this.resolver(db, scope, productIds);
  }
}
