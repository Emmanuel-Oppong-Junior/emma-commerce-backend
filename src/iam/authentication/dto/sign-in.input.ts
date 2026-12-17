import { Field, InputType } from '@nestjs/graphql';
import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { IsPasswordAttempt } from '../password-policy';

@InputType()
export class SignInInput {
  @Field(() => String, { description: 'Email address' })
  @IsEmail({}, { message: 'Please enter a valid email address.' })
  @Transform(({ value }) => value?.trim().toLowerCase())
  email: string;

  @Field(() => String, { description: 'Password' })
  @IsPasswordAttempt()
  password: string;

  @Field(() => String, {
    nullable: true,
    description:
      'A guest cart token (createGuestCart.guestCartToken): its lines are added to the account cart once signed in, ' +
      'with the usual sale and stock checks, and the guest cart is deleted. The outcome is AuthEntity.guestCartMerge',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  guestCartToken?: string;
}
