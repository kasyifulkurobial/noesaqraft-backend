import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;
type Scope = { tenantId: string; companyId: string };

export interface ProductionRef {
  id: string;
  number: string;
  status: string;
  productId: string;
  salesOrderLineId: string;
  expectedAt: Date | null;
}

/** A manufacturing order as Quality sees it */
export interface ProductionDocument {
  id: string;
  number: string;
  productId: string;
  uomId: string;
  quantity: Prisma.Decimal;
  /** Confirmed and not finished: checks can be added and corrected */
  isOpen: boolean;
}

/** An open manufacturing order as something that needs goods; quantities in base units */
export interface ProductionNeed {
  id: string;
  number: string;
  status: string;
  scheduledAt: Date;
  locationId: string;
  components: Array<{ productId: string; need: Prisma.Decimal; held: Prisma.Decimal }>;
}

/** A manufacturing order as something that brings goods; quantities in base units */
export interface ProductionOutput {
  id: string;
  number: string;
  status: string;
  expectedAt: Date;
  locationId: string;
  /** The stock operation that put the goods away, once it is done */
  operationId: string | null;
  /** Made for a sale that waits for it */
  forSale: boolean;
  goods: Array<{ productId: string; quantity: Prisma.Decimal }>;
}

interface Source {
  /** Which of the products have a recipe and are made here */
  makes(db: Db, scope: Scope, productIds: string[]): Promise<Set<string>>;
  /** Base quantity made so far for each sales line, by `<sales line>|<product>` */
  made(db: Db, scope: Scope, salesOrderId: string): Promise<Map<string, Prisma.Decimal>>;
  orders(db: Db, scope: Scope, salesOrderId: string): Promise<ProductionRef[]>;
  documents(db: Db, scope: Scope, ids: string[]): Promise<ProductionDocument[]>;
  /** The open orders among `ids`, or that need one of the products */
  needs(db: Db, scope: Scope, of: { ids: string[] } | { productIds: string[] }): Promise<ProductionNeed[]>;
  outputs(db: Db, scope: Scope, ids: string[]): Promise<ProductionOutput[]>;
  /** Waits for whoever works on the orders among `ids`, and keeps others out until the transaction ends */
  lock(tx: Prisma.TransactionClient, scope: Scope, ids: string[]): Promise<void>;
  /** Reserves the components again; with `change` no more than what was held before plus that */
  hold(tx: Prisma.TransactionClient, actor: Scope & { userId: string | null }, id: string, change?: Map<string, Prisma.Decimal>): Promise<void>;
}

/** Lets Manufacturing tell Inventory about its orders, without Inventory importing it. Nothing is made while it is silent. */
@Injectable()
export class ProductionSupplyService {
  private source: Source | null = null;

  register(source: Source): void {
    this.source = source;
  }

  async makes(db: Db, scope: Scope, productIds: string[]): Promise<Set<string>> {
    return productIds.length && this.source ? this.source.makes(db, scope, productIds) : new Set();
  }

  async made(db: Db, scope: Scope, salesOrderId: string): Promise<Map<string, Prisma.Decimal>> {
    return this.source ? this.source.made(db, scope, salesOrderId) : new Map();
  }

  async orders(db: Db, scope: Scope, salesOrderId: string): Promise<ProductionRef[]> {
    return this.source ? this.source.orders(db, scope, salesOrderId) : [];
  }

  async documents(db: Db, scope: Scope, ids: string[]): Promise<ProductionDocument[]> {
    return ids.length && this.source ? this.source.documents(db, scope, ids) : [];
  }

  async needs(db: Db, scope: Scope, of: { ids: string[] } | { productIds: string[] }): Promise<ProductionNeed[]> {
    return Object.values(of)[0]!.length && this.source ? this.source.needs(db, scope, of) : [];
  }

  async outputs(db: Db, scope: Scope, ids: string[]): Promise<ProductionOutput[]> {
    return ids.length && this.source ? this.source.outputs(db, scope, ids) : [];
  }

  async lock(tx: Prisma.TransactionClient, scope: Scope, ids: string[]): Promise<void> {
    await this.source?.lock(tx, scope, ids);
  }

  async hold(tx: Prisma.TransactionClient, actor: Scope & { userId: string | null }, id: string, change?: Map<string, Prisma.Decimal>): Promise<void> {
    await this.source?.hold(tx, actor, id, change);
  }
}
