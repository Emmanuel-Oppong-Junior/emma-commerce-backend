import { Field, ID, InputType } from '@nestjs/graphql';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

@InputType()
export class CloseMyAccountInput {
  @Field(() => String, {
    nullable: true,
    description: 'Your current password (required; a social-only account sets one with forgotPassword first)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;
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
