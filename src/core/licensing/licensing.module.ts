import { Global, Module } from '@nestjs/common';
import { LicensingService } from './licensing.service';
import { EntitlementsService } from './entitlements.service';

@Global()
@Module({
  controllers: [],
  providers: [LicensingService, EntitlementsService],
  exports: [LicensingService, EntitlementsService],
})
export class LicensingModule {}
