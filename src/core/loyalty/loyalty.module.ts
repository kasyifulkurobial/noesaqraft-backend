import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { GiftCardsEwalletService } from './gift-cards-ewallet.service';
import { GiftCardsEwalletController } from './gift-cards-ewallet.controller';
import { LoyaltyProgramsService } from './loyalty-programs.service';
import { LoyaltyProgramsController } from './loyalty-programs.controller';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [GiftCardsEwalletController, LoyaltyProgramsController],
  providers: [GiftCardsEwalletService, LoyaltyProgramsService],
  exports: [GiftCardsEwalletService, LoyaltyProgramsService],
})
export class LoyaltyModule {}
