import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

/** What happened to purchase order lines elsewhere: goods received (Inventory) and vendor bills (Invoicing), per order line */
export interface PurchaseLineQuantities {
  /** Received quantity per line, in the unit of the line */
  received: Map<string, Prisma.Decimal>;
  /** Billed quantity per line (vendor bills and credit notes), in the unit of the line */
  billed: Map<string, Prisma.Decimal>;
}

type PurchaseQuantitiesProvider = (db: Db, q: { tenantId: string; lineIds: string[] }) => Promise<PurchaseLineQuantities>;

/**
 * Lets Purchase show how far its lines were received and billed without reading the tables of Inventory and Invoicing: the module that
 * owns those documents registers the provider. With none registered (or the modules not installed) the quantities are empty.
 */
@Injectable()
export class OrderFulfilmentService {
  private purchaseProvider: PurchaseQuantitiesProvider | null = null;

  registerPurchaseQuantities(provider: PurchaseQuantitiesProvider): void {
    this.purchaseProvider = provider;
  }

  async purchaseQuantities(db: Db, q: { tenantId: string; lineIds: string[] }): Promise<PurchaseLineQuantities> {
    if (!this.purchaseProvider || q.lineIds.length === 0) return { received: new Map(), billed: new Map() };
    return this.purchaseProvider(db, q);
  }
}
