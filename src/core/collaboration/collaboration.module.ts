import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MailService } from '../../common/mail/mail.service';
import { ActivitiesService } from './activities.service';
import { ActivitiesController } from './activities.controller';
import { ChatterService } from './chatter.service';
import { ChatterController } from './chatter.controller';
import { MailTemplatesService } from './mail-templates.service';
import { MailTemplatesController } from './mail-templates.controller';

@Module({
  imports: [PrismaModule],
  controllers: [ActivitiesController, ChatterController, MailTemplatesController],
  providers: [ActivitiesService, ChatterService, MailService, MailTemplatesService],
  exports: [ActivitiesService, ChatterService, MailTemplatesService],
})
export class CollaborationModule {}
