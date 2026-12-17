import { CreateAddressInput } from './create-address.input';
import { InputType, OmitType, PartialType } from '@nestjs/graphql';

// skipNullProperties: false keeps validating an explicit null, so null on a required field (street, region, ...) is
// rejected instead of reaching the database; optional fields keep their own @IsOptional and accept null to clear.
// The default is changed only with setDefaultAddress, so a user always keeps one.
@InputType()
export class UpdateAddressInput extends PartialType(OmitType(CreateAddressInput, ['isDefault'] as const), {
  skipNullProperties: false,
  omitDefaultValues: true,
}) {}
