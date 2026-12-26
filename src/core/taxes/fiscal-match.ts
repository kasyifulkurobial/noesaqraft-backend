import { BadRequestException } from '@nestjs/common';
import type { FiscalPosition } from '@prisma/client';
import { COUNTRY_GROUPS, COUNTRY_STATES } from '@nusa-erp/core-manifest';

export interface PartnerAddress {
  countryCode: string;
  province: string;
  postalCode: string;
}

const statesOf = (codes: string[]) => COUNTRY_STATES.filter((s) => codes.includes(s.code));

/** Odoo _get_first_matching_fpos: every criterion that is set has to match. */
export function matchesPosition(p: FiscalPosition, address: PartnerAddress, hasVat: boolean): boolean {
  const province = address.province.trim().toLowerCase();
  const zip = address.postalCode.trim();
  return (
    (!p.vatRequired || hasVat) &&
    (!p.zipFrom || !p.zipTo || (zip !== '' && p.zipFrom <= zip && zip <= p.zipTo)) &&
    // The province of a contact is free text: the state name or its code both count
    (!p.stateCodes.length || statesOf(p.stateCodes).some((s) => s.name.toLowerCase() === province || s.code.toLowerCase() === province)) &&
    (!p.countryCode || p.countryCode === address.countryCode) &&
    (!p.countryGroup || Boolean(COUNTRY_GROUPS.find((g) => g.code === p.countryGroup)?.countries.includes(address.countryCode)))
  );
}

type CriteriaInput = Partial<{ countryCode: string | null; countryGroup: string | null; stateCodes: string[]; zipFrom: string | null; zipTo: string | null; foreignVat: string | null }>;

/** The criteria after this change, checked together (Odoo constraints of account.fiscal.position). */
export function positionCriteria(input: CriteriaInput, current: FiscalPosition | null) {
  const pick = (next: string | null | undefined, old: string | null | undefined) => (next === undefined ? (old ?? null) : next?.trim() || null);
  const countryCode = pick(input.countryCode, current?.countryCode);
  const countryGroup = pick(input.countryGroup, current?.countryGroup);
  const foreignVat = pick(input.foreignVat, current?.foreignVat);
  const stateCodes = [...new Set(input.stateCodes ?? current?.stateCodes ?? [])];
  let zipFrom = pick(input.zipFrom, current?.zipFrom);
  let zipTo = pick(input.zipTo, current?.zipTo);

  if (countryGroup && countryCode && !COUNTRY_GROUPS.find((g) => g.code === countryGroup)?.countries.includes(countryCode)) {
    throw new BadRequestException('The country is not part of the selected country group');
  }
  if (statesOf(stateCodes).some((s) => s.countryCode !== countryCode)) throw new BadRequestException('Choose the country of the selected states');
  if (foreignVat && !countryCode) throw new BadRequestException('A foreign tax ID needs a country');
  if (zipFrom || zipTo) {
    if (!zipFrom || !zipTo) throw new BadRequestException('Fill in both ends of the zip range');
    // Compared as text, so numbers are padded to one length
    const width = Math.max(zipFrom.length, zipTo.length);
    const pad = (z: string) => (/^\d+$/.test(z) ? z.padStart(width, '0') : z);
    [zipFrom, zipTo] = [pad(zipFrom), pad(zipTo)];
    if (zipFrom > zipTo) throw new BadRequestException('The zip range must go from a lower to a higher code');
  }
  return { countryCode, countryGroup, stateCodes, zipFrom, zipTo, foreignVat };
}
