import { SalesReferenceGuardService } from './sales-reference-guard.service';
import { CompaniesModule } from '../../core/companies/companies.module';
import { TaxesModule } from '../../core/taxes/taxes.module';
import { Module } from '@nestjs/common';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';
import { SalesRepository } from './sales.repository';
import { CollaborationModule } from '../../core/collaboration/collaboration.module';
import { PaymentModule } from '../../core/payment/payment.module';
import { DeliveryModule } from '../../core/delivery/delivery.module';
import { LoyaltyModule } from '../../core/loyalty/loyalty.module';
import { SubscriptionsModule } from '../../core/subscriptions/subscriptions.module';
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
import { ProductTagsController } from './product-tags.controller';
import { ComboChoicesController } from './combo-choices.controller';
import { HeadersFootersController } from './headers-footers.controller';
import { HeadersFootersService } from './headers-footers.service';
import { PaymentProvidersController } from './payment-providers.controller';
import { PaymentMethodsController } from './payment-methods.controller';
import { MailTemplatesController } from './mail-templates.controller';
import { SubscriptionsController } from './subscriptions.controller';
import { SalesRewardsService } from './sales-rewards.service';
import { SalesShippingService } from './sales-shipping.service';
import { GiftCardsEwalletController } from './gift-cards-ewallet.controller';
import { CommissionsController } from './commissions.controller';
import { CommissionsService } from './commissions.service';

@Module({
  imports: [
    CompaniesModule,
    TaxesModule,
    CollaborationModule,
    PaymentModule,
    DeliveryModule,
    LoyaltyModule,
    SubscriptionsModule,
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
    HeadersFootersService,
    SalesRewardsService,
    SalesShippingService,
    CommissionsService,
  ],
  exports: [
    SalesService,
    SalesRepository,
    MailService,
    QuotationTemplatesService,
    HeadersFootersService,
    CommissionsService,
  ],
})
export class SalesModule {}
