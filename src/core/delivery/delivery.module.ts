import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DeliveryCarriersService } from './delivery-carriers.service';
import { DeliveryCarriersController } from './delivery-carriers.controller';

@Module({
  imports: [PrismaModule],
  controllers: [DeliveryCarriersController],
  providers: [DeliveryCarriersService],
  exports: [DeliveryCarriersService],
})
export class DeliveryModule {}
