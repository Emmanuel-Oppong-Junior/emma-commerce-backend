import { ArgsType, Field, ID, InputType, Int } from '@nestjs/graphql';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { SupportThreadStatus } from '../generated/prisma/client';
import { trim } from '../review/dto/create-review.input';
import { ContentPageArgs } from '../review/dto/review-list.args';

export const MIN_SUBJECT_LENGTH = 3;
export const MAX_SUBJECT_LENGTH = 120;
export const MAX_MESSAGE_LENGTH = 2000;

@InputType()
export class OpenSupportThreadInput {
  @Field(() => ID, { nullable: true, description: 'One of your orders; leave out for a general question' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  orderId?: string;

  @Field({ description: `${MIN_SUBJECT_LENGTH}-${MAX_SUBJECT_LENGTH} characters, trimmed` })
  @IsString()
  @Transform(trim)
  @MinLength(MIN_SUBJECT_LENGTH)
  @MaxLength(MAX_SUBJECT_LENGTH)
  subject: string;

  @Field({ description: `The first message: up to ${MAX_MESSAGE_LENGTH} characters, trimmed` })
  @IsString()
  @Transform(trim)
  @IsNotEmpty()
  @MaxLength(MAX_MESSAGE_LENGTH)
  body: string;
}

@InputType()
export class SupportMessageInput {
  @Field(() => ID)
  @IsString()
  @IsNotEmpty()
  threadId: string;

  @Field({ description: `Up to ${MAX_MESSAGE_LENGTH} characters, trimmed` })
  @IsString()
  @Transform(trim)
  @IsNotEmpty()
  @MaxLength(MAX_MESSAGE_LENGTH)
  body: string;
}

@ArgsType()
export class SupportThreadsArgs extends ContentPageArgs {
  @Field(() => SupportThreadStatus, {
    defaultValue: SupportThreadStatus.OPEN,
    description:
      'OPEN: longest waiting for the store first; AWAITING_CUSTOMER: longest since the store replied first; CLOSED: latest closed first',
  })
  @IsEnum(SupportThreadStatus)
  status: SupportThreadStatus = SupportThreadStatus.OPEN;

  @Field(() => ID, { nullable: true, description: 'Only the threads about this order' })
  @IsOptional()
  @IsString()
  orderId?: string;
}

@ArgsType()
export class SupportMessagesArgs {
  @Field(() => Int, { defaultValue: 50, description: '1-100' })
  @IsInt()
  @Min(1)
  @Max(100)
  first: number = 50;

  @Field(() => ID, { nullable: true, description: 'The id of the last message of the previous page' })
  @IsOptional()
  @IsString()
  after?: string;
}
