import type { CourierProviderCode } from '@nusa-erp/core-manifest';
import { BiteshipProvider } from './biteship.provider';
import type { CourierProvider } from './courier-provider';

/** Another provider is one class here, its code in core-manifest and its name on the delivery method form */
const PROVIDERS: Record<CourierProviderCode, CourierProvider> = { BITESHIP: new BiteshipProvider() };

export const courierProvider = (type: string): CourierProvider => PROVIDERS[type as CourierProviderCode];
