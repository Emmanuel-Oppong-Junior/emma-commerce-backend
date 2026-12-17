import { Field, InputType } from '@nestjs/graphql';
import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUrl, Length } from 'class-validator';
import { Role } from '../enums/role.enum';
import { Transform } from 'class-transformer';
import { GHANA_PHONE_FORMATS_DESCRIPTION, IsGhanaPhone } from '../../commons/phone/ghana-phone';
import { MeetsPasswordPolicy, PASSWORD_POLICY_DESCRIPTION } from '../../iam/authentication/password-policy';

@InputType()
export class CreateUserInput {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Field(() => String, { description: 'User’s name, kept as typed (trimmed)' })
  @IsString()
  @Length(2, 50, { message: 'Name must be between 2 and 50 characters.' })
  name: string;

  @Field(() => String, { description: 'Email address' })
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @Transform(({ value }) => value?.trim().toLowerCase())
  email: string;

  @Field(() => String, { description: `Password (required for manual signup): ${PASSWORD_POLICY_DESCRIPTION}` })
  @IsOptional()
  @MeetsPasswordPolicy()
  password?: string;

  @Field(() => String, { nullable: true, description: `Phone number: ${GHANA_PHONE_FORMATS_DESCRIPTION}.` })
  @IsOptional()
  @IsGhanaPhone()
  phoneNumber?: string | null;

  @Field(() => Boolean, {
    defaultValue: true,
    description: 'Whether the account is active',
  })
  @IsBoolean()
  isActive: boolean;

  @Field(() => String, { nullable: true, description: 'Profile picture URL' })
  @IsOptional()
  @IsString()
  @IsUrl()
  profilePicture?: string;

  @Field(() => Role, { description: 'Role name', defaultValue: 'USER' })
  @IsEnum(Role)
  @IsString()
  role: Role;
}
