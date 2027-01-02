import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DeliveryCarriersService } from './delivery-carriers.service';
import { DeliveryCarriersController } from './delivery-carriers.controller';
import { DeliveryRatesService } from './delivery-rates.service';

@Module({
  imports: [PrismaModule],
  controllers: [DeliveryCarriersController],
  providers: [DeliveryCarriersService, DeliveryRatesService],
  exports: [DeliveryCarriersService, DeliveryRatesService],
})
export class DeliveryModule {}
