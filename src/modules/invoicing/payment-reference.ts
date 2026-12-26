import type { JournalReferenceModel, JournalReferenceType } from '@nusa-erp/core-manifest';

/** ISO 11649 creditor reference: "RF", two check digits, then the data (letters and digits only) */
export function rfReference(data: string): string {
  const body = data.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-21);
  const digits = `${body}RF00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return `RF${String(98 - rest).padStart(2, '0')}${body}`;
}

/** The reference a customer quotes when paying (Odoo "Communication Type" and "Communication Standard") */
export function paymentReference(type: JournalReferenceType, model: JournalReferenceModel, documentNumber: string, partnerId: string): string {
  const source = type === 'PARTNER' ? partnerId.slice(0, 8).toUpperCase() : documentNumber;
  if (model === 'EUROPEAN') return rfReference(source);
  if (model === 'NUMBER') {
    // A partner id has letters: spell it as digits so two partners do not collapse into the same few numbers
    // The journal code of INV/EXP/2026/000001 is spelled as digits too, or it would read like INV/2026/000001
    return type === 'PARTNER' ? String(parseInt(source, 16)) : source.replace(/\/([^/]+)(?=\/\d{4}\/)/, (_, code) => `/${parseInt(code, 36)}`).replace(/\D/g, '');
  }
  return type === 'PARTNER' ? `CUST/${source}` : source;
}
