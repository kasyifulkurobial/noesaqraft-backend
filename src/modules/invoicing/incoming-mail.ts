/** Incoming mail needs a mailbox (IMAP_*) and the domain its aliases live on (MAIL_ALIAS_DOMAIN) */
export function incomingMailDomain(): string | null {
  const domain = process.env.MAIL_ALIAS_DOMAIN?.trim().toLowerCase();
  return domain && process.env.IMAP_HOST?.trim() ? domain : null;
}

/** The alias names a message is addressed to */
export function aliasesOf(recipients: string[], domain: string): string[] {
  const suffix = `@${domain}`;
  return [...new Set(recipients.map((r) => r.trim().toLowerCase()).filter((r) => r.endsWith(suffix)).map((r) => r.slice(0, -suffix.length)))];
}
