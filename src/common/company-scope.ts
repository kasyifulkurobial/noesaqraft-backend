import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../core/prisma/prisma.service';

type DbClient = Prisma.TransactionClient | PrismaService;

export interface CompanyScopedActor {
  tenantId: string;
  companyId: string;
  userId?: string | null;
  isSystemAdmin?: boolean;
}

/**
 * Verifies a user-supplied `companyId` belongs to `actor.tenantId` and (when non-admin) that the actor has an active
 * membership in that company. Rejects `companyId: null` tenant-wide globals for non-system-admin callers.
 */
export async function assertActorCompanyAccess(
  db: DbClient,
  actor: CompanyScopedActor,
  companyId: string | null | undefined,
  options: { allowNull?: boolean; resourceLabel: string },
): Promise<void> {
  if (companyId === undefined) return;
  if (companyId === null) {
    if (!options.allowNull) {
      throw new BadRequestException(`Company is required for ${options.resourceLabel}`);
    }
    if (actor.userId && actor.isSystemAdmin === false) {
      throw new BadRequestException(`Only a system administrator can manage tenant-wide ${options.resourceLabel}`);
    }
    return;
  }

  const company = await db.company.findFirst({
    where: { id: companyId, tenantId: actor.tenantId },
    select: { id: true },
  });
  if (!company) {
    throw new BadRequestException('Selected company does not belong to your tenant');
  }
  if (actor.userId && actor.isSystemAdmin === false && companyId !== actor.companyId) {
    const membership = await db.membership.findFirst({
      where: { userId: actor.userId, companyId, isActive: true },
      select: { id: true },
    });
    if (!membership) {
      throw new ForbiddenException('You do not have access to the selected company');
    }
  }
}
