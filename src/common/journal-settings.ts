import { BadRequestException } from '@nestjs/common';
import type { FinancialJournalType, Prisma } from '@prisma/client';
import type { JournalSettings } from '@nusa-erp/core-manifest';

export function journalSettings(j: {
  refundSequence: boolean;
  selfBilling: boolean;
  aliasName: string | null;
  copyTo: string | null;
  referenceType: string;
  referenceModel: string;
  paymentSequence: boolean;
  bankAccountNumber: string | null;
  bankFeeds: string;
  inboundMethods: string[];
  outboundMethods: string[];
}): JournalSettings {
  return {
    refundSequence: j.refundSequence,
    selfBilling: j.selfBilling,
    aliasName: j.aliasName,
    copyTo: j.copyTo,
    referenceType: j.referenceType as JournalSettings['referenceType'],
    referenceModel: j.referenceModel as JournalSettings['referenceModel'],
    paymentSequence: j.paymentSequence,
    bankAccountNumber: j.bankAccountNumber,
    bankFeeds: j.bankFeeds as JournalSettings['bankFeeds'],
    inboundMethods: j.inboundMethods,
    outboundMethods: j.outboundMethods,
  };
}

/** The addresses of "Send Copy To" (separated by ';' or ',') */
export function addressList(value: string | null | undefined): string[] {
  return [...new Set((value ?? '').split(/[;,]/).map((a) => a.trim().toLowerCase()).filter(Boolean))];
}

/** Journals money is paid from and into */
export const PAYMENT_JOURNAL_TYPES: FinancialJournalType[] = ['CASH', 'BANK', 'CREDIT'];

/** Checks that each setting fits the kind of journal and returns what to store */
export function journalSettingsData(userId: string | null, type: FinancialJournalType, dto: Partial<JournalSettings>): Prisma.FinancialJournalUncheckedUpdateInput {
  const only = (value: unknown, types: FinancialJournalType[], label: string) => {
    if (value !== undefined && !types.includes(type)) throw new BadRequestException(`${label} is not a setting of this journal`);
  };
  only(dto.refundSequence, ['SALES', 'PURCHASE'], 'A credit note sequence');
  only(dto.selfBilling, ['SALES', 'PURCHASE'], 'Self billing');
  only(dto.aliasName, ['PURCHASE'], 'An email alias');
  only(dto.copyTo, ['SALES', 'PURCHASE', 'GENERAL'], 'Send copy to');
  only(dto.paymentSequence, PAYMENT_JOURNAL_TYPES, 'A payment sequence');
  only(dto.inboundMethods, PAYMENT_JOURNAL_TYPES, 'Incoming payment methods');
  only(dto.outboundMethods, PAYMENT_JOURNAL_TYPES, 'Outgoing payment methods');
  only(dto.bankAccountNumber, ['BANK'], 'A bank account number');
  only(dto.bankFeeds, ['BANK', 'CREDIT'], 'Bank feeds');
  only(dto.referenceType, ['SALES'], 'The communication type');
  only(dto.referenceModel, ['SALES'], 'The communication standard');

  const data: Prisma.FinancialJournalUncheckedUpdateInput = {
    refundSequence: dto.refundSequence,
    selfBilling: dto.selfBilling,
    referenceType: dto.referenceType,
    referenceModel: dto.referenceModel,
    paymentSequence: dto.paymentSequence,
    bankFeeds: dto.bankFeeds,
  };
  const names = (list: string[]) => {
    const clean = list.map((n) => n.trim());
    if (clean.some((n) => !n)) throw new BadRequestException('Every payment method needs a name');
    if (new Set(clean.map((n) => n.toLowerCase())).size !== clean.length) throw new BadRequestException('Payment method names must be different');
    return clean;
  };
  if (dto.inboundMethods !== undefined) data.inboundMethods = names(dto.inboundMethods);
  if (dto.outboundMethods !== undefined) data.outboundMethods = names(dto.outboundMethods);
  if (dto.bankAccountNumber !== undefined) data.bankAccountNumber = dto.bankAccountNumber?.trim() || null;
  if (dto.aliasName !== undefined) {
    const alias = dto.aliasName?.trim().toLowerCase() || null;
    if (alias && !/^[a-z0-9][a-z0-9._-]*$/.test(alias)) throw new BadRequestException('The alias takes letters, digits, dots, hyphens and underscores');
    data.aliasName = alias;
    data.aliasOwnerId = alias ? userId : null;
  }
  if (dto.copyTo !== undefined) {
    const addresses = addressList(dto.copyTo);
    const bad = addresses.find((a) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a));
    if (bad) throw new BadRequestException(`"${bad}" is not an email address`);
    data.copyTo = addresses.join('; ') || null;
  }
  return data;
}
