import { BadRequestException } from '@nestjs/common';

export { currencyOf } from '../../common/currency';

export { documentDateOf } from '../../common/document-date';

/** A vendor price cannot end before it starts */
export function assertValidityRange(validFrom: Date | null, validTo: Date | null): void {
  if (validFrom && validTo && validFrom.getTime() > validTo.getTime()) {
    throw new BadRequestException('The price cannot be valid-to before it is valid-from');
  }
}
