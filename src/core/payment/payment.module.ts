import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PaymentProvidersService } from './payment-providers.service';
import { PaymentProvidersController } from './payment-providers.controller';
import { PaymentMethodsService } from './payment-methods.service';
import { PaymentMethodsController } from './payment-methods.controller';

@Module({
  imports: [PrismaModule],
  controllers: [PaymentProvidersController, PaymentMethodsController],
  providers: [PaymentProvidersService, PaymentMethodsService],
  exports: [PaymentProvidersService, PaymentMethodsService],
})
export class PaymentModule {}
