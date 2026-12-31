import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { COUNTRIES, COUNTRY_GROUPS, COUNTRY_STATES } from '@nusa-erp/core-manifest';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  UpsertBankDto,
  UpsertCountryDto,
  UpsertCountryGroupDto,
  UpsertCountryStateDto,
  UpsertIndustryDto,
  UpsertPartnerBankAccountDto,
} from './dto/contacts-config.dto';

const DEFAULT_INDUSTRIES = [
  { name: 'Agriculture', fullName: 'A - AGRICULTURE, FORESTRY AND FISHING' },
  { name: 'Mining', fullName: 'B - MINING AND QUARRYING' },
  { name: 'Manufacturing', fullName: 'C - MANUFACTURING' },
  { name: 'Energy', fullName: 'D - ELECTRICITY, GAS, STEAM AND AIR CONDITIONING SUPPLY' },
  { name: 'Water supply', fullName: 'E - WATER SUPPLY; SEWERAGE, WASTE MANAGEMENT' },
  { name: 'Construction', fullName: 'F - CONSTRUCTION' },
  { name: 'Wholesale/Retail', fullName: 'G - WHOLESALE AND RETAIL TRADE; REPAIR OF MOTOR VEHICLES' },
  { name: 'Transportation/Logistics', fullName: 'H - TRANSPORTATION AND STORAGE' },
  { name: 'Food/Hospitality', fullName: 'I - ACCOMMODATION AND FOOD SERVICE ACTIVITIES' },
  { name: 'IT/Communication', fullName: 'J - INFORMATION AND COMMUNICATION' },
  { name: 'Finance/Insurance', fullName: 'K - FINANCIAL AND INSURANCE ACTIVITIES' },
  { name: 'Real Estate', fullName: 'L - REAL ESTATE ACTIVITIES' },
  { name: 'Scientific', fullName: 'M - PROFESSIONAL, SCIENTIFIC AND TECHNICAL ACTIVITIES' },
  { name: 'Public Administration', fullName: 'O - PUBLIC ADMINISTRATION AND DEFENCE' },
  { name: 'Education', fullName: 'P - EDUCATION' },
  { name: 'Health/Social', fullName: 'Q - HUMAN HEALTH AND SOCIAL WORK ACTIVITIES' },
  { name: 'Garment/Textile', fullName: 'C14 - MANUFACTURE OF WEARING APPAREL & TEXTILE' },
];

const DEFAULT_BANKS = [
  { name: 'Bank Central Asia (BCA)', bic: 'CENAIDJA', countryCode: 'ID' },
  { name: 'Bank Mandiri', bic: 'BMRIIDJA', countryCode: 'ID' },
  { name: 'Bank Rakyat Indonesia (BRI)', bic: 'BRINIDJA', countryCode: 'ID' },
  { name: 'Bank Negara Indonesia (BNI)', bic: 'BNINIDJA', countryCode: 'ID' },
  { name: 'CIMB Niaga', bic: 'BNIAIDJA', countryCode: 'ID' },
  { name: 'Bank Permata', bic: 'BBBAIDJA', countryCode: 'ID' },
];

const PHONE_META: Record<string, { phoneCode: string; currency: string; vatLabel: string }> = {
  ID: { phoneCode: '62', currency: 'IDR', vatLabel: 'NPWP' },
  SG: { phoneCode: '65', currency: 'SGD', vatLabel: 'UEN / GST' },
  MY: { phoneCode: '60', currency: 'MYR', vatLabel: 'TIN / SST' },
  TH: { phoneCode: '66', currency: 'THB', vatLabel: 'Tax ID' },
  VN: { phoneCode: '84', currency: 'VND', vatLabel: 'MST' },
  PH: { phoneCode: '63', currency: 'PHP', vatLabel: 'TIN' },
  AU: { phoneCode: '61', currency: 'AUD', vatLabel: 'ABN' },
  US: { phoneCode: '1', currency: 'USD', vatLabel: 'EIN / TIN' },
  GB: { phoneCode: '44', currency: 'GBP', vatLabel: 'VAT' },
  JP: { phoneCode: '81', currency: 'JPY', vatLabel: 'Corporate No.' },
};

/** Contacts > Configuration master data with lazy Odoo-parity defaults per tenant/company */
@Injectable()
export class ContactsConfigService {
  constructor(private readonly prisma: PrismaService) {}

  async listMemberLevels(tenantId: string, companyId: string) {
    return this.prisma.crmMemberLevel.findMany({
      where: { tenantId, companyId, isActive: true },
      orderBy: [{ sequence: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, sequence: true, levelWeight: true },
    });
  }

  async listAccounts(tenantId: string, companyId: string) {
    return this.prisma.financialAccount.findMany({
      where: { tenantId, companyId, isActive: true, type: { in: ['ASSET', 'LIABILITY'] } },
      orderBy: [{ code: 'asc' }],
      select: { id: true, code: true, name: true, type: true, role: true },
    });
  }

  async listIndustries(tenantId: string, companyId: string) {
    const count = await this.prisma.partnerIndustry.count({ where: { tenantId, companyId } });
    if (count === 0) {
      await this.prisma.partnerIndustry.createMany({
        data: DEFAULT_INDUSTRIES.map((i) => ({ tenantId, companyId, name: i.name, fullName: i.fullName })),
        skipDuplicates: true,
      });
    }
    return this.prisma.partnerIndustry.findMany({ where: { tenantId, companyId }, orderBy: { name: 'asc' } });
  }

  async createIndustry(tenantId: string, companyId: string, dto: UpsertIndustryDto) {
    const name = dto.name.trim();
    const dup = await this.prisma.partnerIndustry.findFirst({ where: { companyId, name } });
    if (dup) throw new BadRequestException(`Industry "${name}" already exists`);
    return this.prisma.partnerIndustry.create({
      data: { tenantId, companyId, name, fullName: dto.fullName?.trim() || null, isActive: dto.isActive ?? true },
    });
  }

  async updateIndustry(tenantId: string, companyId: string, id: string, dto: UpsertIndustryDto) {
    const existing = await this.prisma.partnerIndustry.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Industry not found');
    const name = dto.name.trim();
    if (name !== existing.name) {
      const dup = await this.prisma.partnerIndustry.findFirst({ where: { companyId, name, id: { not: id } } });
      if (dup) throw new BadRequestException(`Industry "${name}" already exists`);
    }
    return this.prisma.partnerIndustry.update({
      where: { id },
      data: { name, fullName: dto.fullName === undefined ? existing.fullName : dto.fullName?.trim() || null, isActive: dto.isActive ?? existing.isActive },
    });
  }

  async deleteIndustry(tenantId: string, companyId: string, id: string) {
    const { count } = await this.prisma.partnerIndustry.deleteMany({ where: { id, tenantId, companyId } });
    if (!count) throw new NotFoundException('Industry not found');
    return { deleted: true };
  }

  async listBanks(tenantId: string, companyId: string) {
    const count = await this.prisma.partnerBank.count({ where: { tenantId, companyId } });
    if (count === 0) {
      await this.prisma.partnerBank.createMany({
        data: DEFAULT_BANKS.map((b) => ({ tenantId, companyId, name: b.name, bic: b.bic, countryCode: b.countryCode })),
        skipDuplicates: true,
      });
    }
    const rows = await this.prisma.partnerBank.findMany({
      where: { tenantId, companyId },
      include: { intermediaryBank: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ intermediaryBank, ...b }) => ({ ...b, intermediaryBankName: intermediaryBank?.name ?? null }));
  }

  async getBankById(tenantId: string, companyId: string, id: string) {
    const row = await this.prisma.partnerBank.findFirst({
      where: { id, tenantId, companyId },
      include: { intermediaryBank: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException('Bank not found');
    const { intermediaryBank, ...b } = row;
    return { ...b, intermediaryBankName: intermediaryBank?.name ?? null };
  }

  private async validateIntermediaryBank(tenantId: string, companyId: string, intermediaryBankId: string | null | undefined, selfId?: string) {
    if (!intermediaryBankId) return null;
    if (selfId && intermediaryBankId === selfId) {
      throw new BadRequestException('A bank cannot be its own intermediary bank.');
    }
    const found = await this.prisma.partnerBank.findFirst({ where: { id: intermediaryBankId, tenantId, companyId } });
    if (!found) throw new BadRequestException('Intermediary bank not found in active company');
    return intermediaryBankId;
  }

  async createBank(tenantId: string, companyId: string, dto: UpsertBankDto) {
    const name = dto.name.trim();
    const dup = await this.prisma.partnerBank.findFirst({ where: { companyId, name } });
    if (dup) throw new BadRequestException(`Bank "${name}" already exists`);
    const intermediaryBankId = await this.validateIntermediaryBank(tenantId, companyId, dto.intermediaryBankId);
    const created = await this.prisma.partnerBank.create({
      data: {
        tenantId,
        companyId,
        name,
        bic: dto.bic?.trim() || null,
        intermediaryBankId,
        street: dto.street?.trim() || null,
        street2: dto.street2?.trim() || null,
        city: dto.city?.trim() || null,
        province: dto.province?.trim() || null,
        postalCode: dto.postalCode?.trim() || null,
        countryCode: dto.countryCode?.trim() || null,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim() || null,
        isActive: dto.isActive ?? true,
      },
      include: { intermediaryBank: { select: { name: true } } },
    });
    const { intermediaryBank, ...b } = created;
    return { ...b, intermediaryBankName: intermediaryBank?.name ?? null };
  }

  async updateBank(tenantId: string, companyId: string, id: string, dto: UpsertBankDto) {
    const existing = await this.prisma.partnerBank.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Bank not found');
    const name = dto.name.trim();
    if (name !== existing.name) {
      const dup = await this.prisma.partnerBank.findFirst({ where: { companyId, name, id: { not: id } } });
      if (dup) throw new BadRequestException(`Bank "${name}" already exists`);
    }
    const intermediaryBankId =
      dto.intermediaryBankId === undefined
        ? existing.intermediaryBankId
        : await this.validateIntermediaryBank(tenantId, companyId, dto.intermediaryBankId, id);
    const updated = await this.prisma.partnerBank.update({
      where: { id },
      data: {
        name,
        bic: dto.bic === undefined ? existing.bic : dto.bic?.trim() || null,
        intermediaryBankId,
        street: dto.street === undefined ? existing.street : dto.street?.trim() || null,
        street2: dto.street2 === undefined ? existing.street2 : dto.street2?.trim() || null,
        city: dto.city === undefined ? existing.city : dto.city?.trim() || null,
        province: dto.province === undefined ? existing.province : dto.province?.trim() || null,
        postalCode: dto.postalCode === undefined ? existing.postalCode : dto.postalCode?.trim() || null,
        countryCode: dto.countryCode === undefined ? existing.countryCode : dto.countryCode?.trim() || null,
        phone: dto.phone === undefined ? existing.phone : dto.phone?.trim() || null,
        email: dto.email === undefined ? existing.email : dto.email?.trim() || null,
        isActive: dto.isActive ?? existing.isActive,
      },
      include: { intermediaryBank: { select: { name: true } } },
    });
    const { intermediaryBank, ...b } = updated;
    return { ...b, intermediaryBankName: intermediaryBank?.name ?? null };
  }

  async deleteBank(tenantId: string, companyId: string, id: string) {
    const { count } = await this.prisma.partnerBank.deleteMany({ where: { id, tenantId, companyId } });
    if (!count) throw new NotFoundException('Bank not found');
    return { deleted: true };
  }

  private mapBankAccount(r: any) {
    return {
      id: r.id,
      contactId: r.contactId,
      contactName: r.contact?.name ?? null,
      companyId: r.companyId,
      companyName: r.company?.name ?? null,
      bankId: r.bankId,
      bankName: r.bankName,
      accountNumber: r.accountNumber,
      clearingNumber: r.clearingNumber ?? null,
      accountHolder: r.accountHolder,
      branch: r.branch,
      currency: r.currency,
      allowOutPayment: r.allowOutPayment,
      isPrimary: r.isPrimary,
      isActive: r.isActive,
      note: r.note ?? null,
    };
  }

  async listPartnerBankAccounts(tenantId: string, companyId: string) {
    const rows = await this.prisma.contactBankAccount.findMany({
      where: { tenantId, companyId },
      include: { contact: { select: { name: true } }, company: { select: { name: true } } },
      orderBy: [{ contact: { name: 'asc' } }, { isPrimary: 'desc' }],
    });
    return rows.map((r) => this.mapBankAccount(r));
  }

  async getPartnerBankAccountById(tenantId: string, companyId: string, id: string) {
    const row = await this.prisma.contactBankAccount.findFirst({
      where: { id, tenantId, companyId },
      include: { contact: { select: { name: true } }, company: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException('Bank account not found');
    return this.mapBankAccount(row);
  }

  async createPartnerBankAccount(tenantId: string, companyId: string, dto: UpsertPartnerBankAccountDto) {
    const contact = await this.prisma.contact.findFirst({ where: { id: dto.contactId, tenantId, companyId } });
    if (!contact) throw new BadRequestException('Contact not found in active company');
    const created = await this.prisma.contactBankAccount.create({
      data: {
        tenantId,
        companyId,
        contactId: dto.contactId,
        bankId: dto.bankId || null,
        bankName: dto.bankName.trim(),
        accountNumber: dto.accountNumber.trim(),
        clearingNumber: dto.clearingNumber?.trim() || null,
        accountHolder: dto.accountHolder.trim(),
        branch: dto.branch?.trim() || null,
        currency: dto.currency?.trim() || 'IDR',
        allowOutPayment: dto.allowOutPayment ?? true,
        isPrimary: dto.isPrimary ?? false,
        isActive: dto.isActive ?? true,
        note: dto.note?.trim() || null,
      },
      include: { contact: { select: { name: true } }, company: { select: { name: true } } },
    });
    return this.mapBankAccount(created);
  }

  async updatePartnerBankAccount(tenantId: string, companyId: string, id: string, dto: UpsertPartnerBankAccountDto) {
    const existing = await this.prisma.contactBankAccount.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Bank account not found');
    const updated = await this.prisma.contactBankAccount.update({
      where: { id },
      data: {
        contactId: dto.contactId,
        bankId: dto.bankId === undefined ? existing.bankId : dto.bankId || null,
        bankName: dto.bankName.trim(),
        accountNumber: dto.accountNumber.trim(),
        clearingNumber: dto.clearingNumber === undefined ? existing.clearingNumber : dto.clearingNumber?.trim() || null,
        accountHolder: dto.accountHolder.trim(),
        branch: dto.branch === undefined ? existing.branch : dto.branch?.trim() || null,
        currency: dto.currency?.trim() || existing.currency,
        allowOutPayment: dto.allowOutPayment ?? existing.allowOutPayment,
        isPrimary: dto.isPrimary ?? existing.isPrimary,
        isActive: dto.isActive ?? existing.isActive,
        note: dto.note === undefined ? existing.note : dto.note?.trim() || null,
      },
      include: { contact: { select: { name: true } }, company: { select: { name: true } } },
    });
    return this.mapBankAccount(updated);
  }

  async deletePartnerBankAccount(tenantId: string, companyId: string, id: string) {
    const { count } = await this.prisma.contactBankAccount.deleteMany({ where: { id, tenantId, companyId } });
    if (!count) throw new NotFoundException('Bank account not found');
    return { deleted: true };
  }

  private async ensureGeoSeeded(tenantId: string) {
    const count = await this.prisma.geoCountry.count({ where: { tenantId } });
    if (count === 0) {
      await this.prisma.geoCountry.createMany({
        data: COUNTRIES.map((c) => {
          const meta = PHONE_META[c.code];
          return {
            tenantId,
            code: c.code,
            name: c.name,
            phoneCode: meta?.phoneCode ?? null,
            currency: meta?.currency ?? null,
            vatLabel: meta?.vatLabel ?? 'Tax ID',
          };
        }),
        skipDuplicates: true,
      });
    }
    const stateCount = await this.prisma.geoCountryState.count({ where: { tenantId } });
    if (stateCount === 0) {
      const countries = await this.prisma.geoCountry.findMany({ where: { tenantId } });
      const byCode = new Map(countries.map((c) => [c.code, c.id]));
      const rows = COUNTRY_STATES.filter((s) => byCode.has(s.countryCode)).map((s) => ({
        tenantId,
        countryId: byCode.get(s.countryCode)!,
        code: s.code,
        name: s.name,
      }));
      if (rows.length) await this.prisma.geoCountryState.createMany({ data: rows, skipDuplicates: true });
    }
  }

  async listCountries(tenantId: string) {
    await this.ensureGeoSeeded(tenantId);
    const countries = await this.prisma.geoCountry.findMany({
      where: { tenantId },
      include: { _count: { select: { states: true } } },
      orderBy: { name: 'asc' },
    });
    return countries.map(({ _count, ...c }) => ({ ...c, statesCount: _count.states }));
  }

  async createCountry(tenantId: string, dto: UpsertCountryDto) {
    const code = dto.code.trim().toUpperCase();
    const dup = await this.prisma.geoCountry.findFirst({ where: { tenantId, code } });
    if (dup) throw new BadRequestException(`Country code "${code}" already exists`);
    return this.prisma.geoCountry.create({
      data: {
        tenantId,
        code,
        name: dto.name.trim(),
        phoneCode: dto.phoneCode?.trim() || null,
        currency: dto.currency?.trim().toUpperCase() || null,
        vatLabel: dto.vatLabel?.trim() || null,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateCountry(tenantId: string, id: string, dto: UpsertCountryDto) {
    const existing = await this.prisma.geoCountry.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('Country not found');
    const code = dto.code.trim().toUpperCase();
    return this.prisma.geoCountry.update({
      where: { id },
      data: {
        code,
        name: dto.name.trim(),
        phoneCode: dto.phoneCode === undefined ? existing.phoneCode : dto.phoneCode?.trim() || null,
        currency: dto.currency === undefined ? existing.currency : dto.currency?.trim().toUpperCase() || null,
        vatLabel: dto.vatLabel === undefined ? existing.vatLabel : dto.vatLabel?.trim() || null,
        isActive: dto.isActive ?? existing.isActive,
      },
    });
  }

  async listStates(tenantId: string, countryId?: string) {
    await this.ensureGeoSeeded(tenantId);
    const states = await this.prisma.geoCountryState.findMany({
      where: { tenantId, ...(countryId ? { countryId } : {}) },
      include: { country: { select: { code: true, name: true } } },
      orderBy: [{ country: { name: 'asc' } }, { name: 'asc' }],
    });
    return states.map(({ country, ...s }) => ({ ...s, countryCode: country.code, countryName: country.name }));
  }

  async createState(tenantId: string, dto: UpsertCountryStateDto) {
    const country = await this.prisma.geoCountry.findFirst({ where: { id: dto.countryId, tenantId } });
    if (!country) throw new BadRequestException('Country not found');
    const code = dto.code.trim().toUpperCase();
    const dup = await this.prisma.geoCountryState.findFirst({ where: { countryId: country.id, code } });
    if (dup) throw new BadRequestException(`State code "${code}" already exists in ${country.name}`);
    const created = await this.prisma.geoCountryState.create({
      data: { tenantId, countryId: country.id, code, name: dto.name.trim(), isActive: dto.isActive ?? true },
      include: { country: { select: { code: true, name: true } } },
    });
    return { ...created, countryCode: created.country.code, countryName: created.country.name };
  }

  async updateState(tenantId: string, id: string, dto: UpsertCountryStateDto) {
    const existing = await this.prisma.geoCountryState.findFirst({ where: { id, tenantId } });
    if (!existing) throw new NotFoundException('State not found');
    const updated = await this.prisma.geoCountryState.update({
      where: { id },
      data: { countryId: dto.countryId, code: dto.code.trim().toUpperCase(), name: dto.name.trim(), isActive: dto.isActive ?? existing.isActive },
      include: { country: { select: { code: true, name: true } } },
    });
    return { ...updated, countryCode: updated.country.code, countryName: updated.country.name };
  }

  async deleteState(tenantId: string, id: string) {
    const { count } = await this.prisma.geoCountryState.deleteMany({ where: { id, tenantId } });
    if (!count) throw new NotFoundException('State not found');
    return { deleted: true };
  }

  async listCountryGroups(tenantId: string, companyId: string) {
    const count = await this.prisma.geoCountryGroup.count({ where: { tenantId, companyId } });
    if (count === 0) {
      await this.prisma.geoCountryGroup.createMany({
        data: COUNTRY_GROUPS.map((g) => ({ tenantId, companyId, name: g.name, code: g.code, countryCodes: g.countries })),
        skipDuplicates: true,
      });
    }
    return this.prisma.geoCountryGroup.findMany({ where: { tenantId, companyId }, orderBy: { name: 'asc' } });
  }

  async getCountryGroupById(tenantId: string, companyId: string, id: string) {
    const row = await this.prisma.geoCountryGroup.findFirst({ where: { id, tenantId, companyId } });
    if (!row) throw new NotFoundException('Country group not found');
    return row;
  }

  async createCountryGroup(tenantId: string, companyId: string, dto: UpsertCountryGroupDto) {
    const name = dto.name.trim();
    const dup = await this.prisma.geoCountryGroup.findFirst({ where: { companyId, name } });
    if (dup) throw new BadRequestException(`Country group "${name}" already exists`);
    return this.prisma.geoCountryGroup.create({
      data: {
        tenantId,
        companyId,
        name,
        code: dto.code?.trim().toUpperCase() || null,
        countryCodes: Array.from(new Set(dto.countryCodes ?? [])),
        excludeStateIds: Array.from(new Set(dto.excludeStateIds ?? [])),
        priceListIds: Array.from(new Set(dto.priceListIds ?? [])),
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateCountryGroup(tenantId: string, companyId: string, id: string, dto: UpsertCountryGroupDto) {
    const existing = await this.prisma.geoCountryGroup.findFirst({ where: { id, tenantId, companyId } });
    if (!existing) throw new NotFoundException('Country group not found');
    return this.prisma.geoCountryGroup.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        code: dto.code === undefined ? existing.code : dto.code?.trim().toUpperCase() || null,
        countryCodes: dto.countryCodes ? Array.from(new Set(dto.countryCodes)) : existing.countryCodes,
        excludeStateIds: dto.excludeStateIds ? Array.from(new Set(dto.excludeStateIds)) : existing.excludeStateIds,
        priceListIds: dto.priceListIds ? Array.from(new Set(dto.priceListIds)) : existing.priceListIds,
        isActive: dto.isActive ?? existing.isActive,
      },
    });
  }

  async deleteCountryGroup(tenantId: string, companyId: string, id: string) {
    const { count } = await this.prisma.geoCountryGroup.deleteMany({ where: { id, tenantId, companyId } });
    if (!count) throw new NotFoundException('Country group not found');
    return { deleted: true };
  }
}
