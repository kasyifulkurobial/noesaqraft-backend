import { Module } from '@nestjs/common';
import { ContactsController } from './contacts.controller';
import { ContactsConfigController } from './contacts-config.controller';
import { ContactsService } from './contacts.service';
import { ContactsConfigService } from './contacts-config.service';
import { ContactsRepository } from './contacts.repository';
import { ContactMergeService } from './contact-merge.service';
import { PrismaModule } from '../../core/prisma/prisma.module';
import { AuditModule } from '../../core/audit/audit.module';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [ContactsConfigController, ContactsController],
  providers: [ContactsService, ContactsConfigService, ContactsRepository, ContactMergeService],
  exports: [ContactsService, ContactsConfigService, ContactsRepository],
})
export class ContactsModule {}
