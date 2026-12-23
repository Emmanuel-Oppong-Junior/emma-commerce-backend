import { Field, ID, InputType } from '@nestjs/graphql';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

@InputType()
export class CloseMyAccountInput {
  @Field(() => String, {
    description:
      'Your current password. A social-only account has none: whatever it sends is refused with PASSWORD_REQUIRED ' +
      'until it sets one with forgotPassword',
  })
  @IsString()
  @MaxLength(200)
  password: string;
}

@InputType()
export class CloseCustomerAccountInput {
  @Field(() => ID)
  @IsString()
  userId: string;

  @Field({ description: "The customer's request, e.g. how and when they asked (audited)" })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}
