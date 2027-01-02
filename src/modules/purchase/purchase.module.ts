import { PurchaseReferenceGuardService } from './purchase-reference-guard.service.js';
import { CompaniesModule } from '../../core/companies/companies.module';
import { TaxesModule } from '../../core/taxes/taxes.module';
import { Module } from '@nestjs/common';
import { PurchaseController } from './purchase.controller.js';
import { PurchaseService } from './purchase.service.js';
import { PurchaseAgreementsService } from './purchase-agreements.service.js';
import { PurchaseRepository } from './purchase.repository.js';
import { PrismaModule } from '../../core/prisma/prisma.module.js';
import { AuditModule } from '../../core/audit/audit.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { ProductsModule } from '../products/products.module.js';
import { PdfService } from '../../common/pdf/pdf.service.js';
import { MailService } from '../../common/mail/mail.service.js';

@Module({
  imports: [CompaniesModule, TaxesModule, PrismaModule, AuditModule, ContactsModule, ProductsModule],
  controllers: [PurchaseController],
  providers: [PurchaseService, PurchaseAgreementsService,
    PurchaseReferenceGuardService, PurchaseRepository, PdfService, MailService],
  exports: [PurchaseService, PurchaseAgreementsService, PurchaseRepository],
})
export class PurchaseModule {}
