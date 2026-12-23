import { Field, InputType, Int } from '@nestjs/graphql';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  IsEnum,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { GhanaRegion } from '../../addresses/enums/ghana-region.enum';
import { GHANA_POST_GPS_DESCRIPTION, IsGhanaPostGps } from '../../addresses/ghana-post-gps';
import { GHANA_PHONE_FORMATS_DESCRIPTION, normaliseGhanaPhone } from '../../commons/phone/ghana-phone';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
// Omitted means unchanged; null is validated (and rejected) because these columns cannot be cleared.
const unlessOmitted = ValidateIf((_: object, value: unknown) => value !== undefined);

@InputType({ description: "The store's business address (Ghana)" })
export class StoreAddressInput {
  @Field({ description: 'Street and building (1-255 characters)' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'street must not be blank' })
  @MaxLength(255)
  street: string;

  @Field(() => String, { nullable: true, description: 'Area, neighbourhood or suburb (up to 100 characters)' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'area must not be blank; omit it or send null' })
  @MaxLength(100)
  area?: string | null;

  @Field({ description: 'City or town (1-100 characters)' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'city must not be blank' })
  @MaxLength(100)
  city: string;

  @Field(() => GhanaRegion)
  @IsEnum(GhanaRegion, { message: 'region must be one of the 16 Ghana regions' })
  region: GhanaRegion;

  @Field(() => String, { nullable: true, description: GHANA_POST_GPS_DESCRIPTION })
  @IsOptional()
  @IsGhanaPostGps()
  ghanaPostGps?: string | null;
}

@InputType({ description: 'Store settings to change; omitted fields keep their value, null clears an optional one' })
export class UpdateStoreSettingsInput {
  @Field(() => String, { nullable: true, description: 'Registered legal name, as printed on receipts' })
  @unlessOmitted
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'legalName must not be blank' })
  @MaxLength(200)
  legalName?: string;

  @Field(() => String, { nullable: true, description: 'Name customers see' })
  @unlessOmitted
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'tradingName must not be blank' })
  @MaxLength(200)
  tradingName?: string;

  // Ghana Card PINs used as TINs contain hyphens (GHA-123456789-0), so they are allowed alongside letters and digits.
  @Field(() => String, { nullable: true, description: 'Taxpayer Identification Number (letters, digits, hyphens)' })
  @IsOptional()
  @Transform(trim)
  @Matches(/^[A-Za-z0-9-]{1,20}$/, { message: 'tin must be 1-20 letters, digits or hyphens' })
  tin?: string | null;

  @Field(() => Boolean, { nullable: true })
  @unlessOmitted
  @IsBoolean()
  vatRegistered?: boolean;

  @Field(() => Boolean, { nullable: true, description: 'Whether product prices already include tax' })
  @unlessOmitted
  @IsBoolean()
  pricesIncludeTax?: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsEmail({}, { message: 'supportEmail must be a valid email address' })
  @MaxLength(254)
  supportEmail?: string | null;

  @Field(() => String, {
    nullable: true,
    description: `${GHANA_PHONE_FORMATS_DESCRIPTION}, or another number in international format (+ and country code)`,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? (normaliseGhanaPhone(value) ?? value.trim()) : value,
  )
  @IsPhoneNumber(undefined, {
    message: 'supportPhone must be a Ghana number (e.g. 0244123456) or a number in international format',
  })
  supportPhone?: string | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Days after delivery goods may be returned in (0-365), unless their product type sets its own',
  })
  @unlessOmitted
  @IsInt()
  @Min(0)
  @Max(365)
  returnWindowDays?: number;

  @Field(() => Int, {
    nullable: true,
    description:
      'Hours a signed-in customer’s cart sits unchanged before the abandoned-cart reminder (1-72; default 4)',
  })
  @unlessOmitted
  @IsInt()
  @Min(1)
  @Max(72)
  abandonedCartReminderDelayHours?: number;

  @Field(() => StoreAddressInput, {
    nullable: true,
    description: 'Business address for invoices, receipts, emails and the contact page; replaces it whole, null clears',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => StoreAddressInput)
  businessAddress?: StoreAddressInput | null;

  @Field(() => Boolean, {
    nullable: true,
    description: 'true removes the logo; upload one with POST /store/logo',
  })
  @unlessOmitted
  @IsBoolean()
  removeLogo?: boolean;
}
