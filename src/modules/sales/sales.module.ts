import { SalesReferenceGuardService } from './sales-reference-guard.service';
import { CompaniesModule } from '../../core/companies/companies.module';
import { TaxesModule } from '../../core/taxes/taxes.module';
import { Module } from '@nestjs/common';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';
import { SalesRepository } from './sales.repository';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { AuditModule } from '../../core/audit/audit.module';
import { ContactsModule } from '../contacts/contacts.module';
import { ProductsModule } from '../products/products.module';
import { InvoicingModule } from '../invoicing/invoicing.module';

import { PdfService } from '../../common/pdf/pdf.service.js';
import { MailService } from '../../common/mail/mail.service.js';
import { QuotationTemplatesController } from './quotation-templates.controller';
import { QuotationTemplatesService } from './quotation-templates.service';
import { DeliveryCarriersController } from './delivery-carriers.controller';
import { DeliveryCarriersService } from './delivery-carriers.service';
import { ProductTagsController } from './product-tags.controller';
import { ProductTagsService } from './product-tags.service';
import { ComboChoicesController } from './combo-choices.controller';
import { ComboChoicesService } from './combo-choices.service';
import { HeadersFootersController } from './headers-footers.controller';
import { HeadersFootersService } from './headers-footers.service';
import { PaymentProvidersController } from './payment-providers.controller';
import { PaymentProvidersService } from './payment-providers.service';
import { PaymentMethodsController } from './payment-methods.controller';
import { PaymentMethodsService } from './payment-methods.service';
import { MailTemplatesController } from './mail-templates.controller';
import { MailTemplatesService } from './mail-templates.service';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';
import { LoyaltyProgramsService } from './loyalty-programs.service';
import { SalesRewardsService } from './sales-rewards.service';
import { GiftCardsEwalletController } from './gift-cards-ewallet.controller';
import { GiftCardsEwalletService } from './gift-cards-ewallet.service';
import { CommissionsController } from './commissions.controller';
import { CommissionsService } from './commissions.service';

@Module({
  imports: [
    CompaniesModule,
    TaxesModule,
    PrismaModule,
    AuditModule,
    ContactsModule,
    ProductsModule,
    InvoicingModule,
  ],
  controllers: [
    SalesController,
    QuotationTemplatesController,
    DeliveryCarriersController,
    ProductTagsController,
    ComboChoicesController,
    HeadersFootersController,
    PaymentProvidersController,
    PaymentMethodsController,
    MailTemplatesController,
    SubscriptionsController,
    GiftCardsEwalletController,
    CommissionsController,
  ],
  providers: [
    SalesService,
    SalesReferenceGuardService,
    SalesRepository,
    PdfService,
    MailService,
    QuotationTemplatesService,
    DeliveryCarriersService,
    ProductTagsService,
    ComboChoicesService,
    HeadersFootersService,
    PaymentProvidersService,
    PaymentMethodsService,
    MailTemplatesService,
    SubscriptionsService,
    LoyaltyProgramsService,
    SalesRewardsService,
    GiftCardsEwalletService,
    CommissionsService,
  ],
  exports: [
    SalesService,
    SalesRepository,
    MailService,
    QuotationTemplatesService,
    DeliveryCarriersService,
    ProductTagsService,
    ComboChoicesService,
    HeadersFootersService,
    PaymentProvidersService,
    PaymentMethodsService,
    MailTemplatesService,
    SubscriptionsService,
    GiftCardsEwalletService,
    CommissionsService,
  ],
})
export class SalesModule {}
