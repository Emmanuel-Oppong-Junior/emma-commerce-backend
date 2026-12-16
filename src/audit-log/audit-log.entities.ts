import { ArgsType, Field, GraphQLISODateTime, ID, Int, ObjectType } from '@nestjs/graphql';
import { IsDate, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import GraphQLJSON from 'graphql-type-json';

export const AUDIT_LOG_PAGE_MAX = 100;

@ObjectType({ description: 'The account that made an audited change' })
export class AuditActor {
  @Field(() => ID)
  id: string;

  @Field(() => String, { nullable: true })
  name: string | null;

  @Field()
  email: string;
}

@ObjectType({ description: 'One audited change: what changed, who changed it, when, and the details recorded' })
export class AuditLogEntry {
  @Field(() => ID)
  id: string;

  @Field({ description: 'The kind of record changed, e.g. Variant, Order, StaffRole, Store' })
  entity: string;

  @Field(() => ID, { description: 'The id of the record changed' })
  entityId: string;

  @Field({ description: 'What was done, e.g. CREATE, UPDATE, DELETE, REFUND, ROLE_ASSIGN' })
  action: string;

  @Field(() => AuditActor, {
    nullable: true,
    description: 'Who did it; null for system changes and for accounts deleted since',
  })
  actor: AuditActor | null;

  @Field(() => GraphQLJSON, {
    nullable: true,
    description: 'What was recorded with the change (before/after values, reasons, amounts); never secrets',
  })
  details: unknown;

  @Field(() => GraphQLISODateTime)
  createdAt: Date;
}

@ObjectType()
export class AuditLogPage {
  @Field(() => [AuditLogEntry])
  nodes: AuditLogEntry[];

  @Field(() => Int, { description: 'Entries matching the filters' })
  totalCount: number;

  @Field({ description: 'Pass the last node id as `after` to read the next page' })
  hasNextPage: boolean;
}

@ArgsType()
export class AuditLogArgs {
  @Field(() => Int, { defaultValue: 20, description: `1-${AUDIT_LOG_PAGE_MAX}` })
  @IsInt()
  @Min(1)
  @Max(AUDIT_LOG_PAGE_MAX)
  first: number = 20;

  @Field(() => ID, { nullable: true, description: 'Id of the last entry of the previous page' })
  @IsOptional()
  @IsString()
  after?: string;

  @Field(() => String, { nullable: true, description: 'Exact kind of record, e.g. Variant' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entity?: string;

  @Field(() => ID, { nullable: true, description: 'Exact record id' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entityId?: string;

  @Field(() => String, { nullable: true, description: 'Exact action, e.g. UPDATE' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @Field(() => ID, { nullable: true, description: 'Only changes made by this account' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  actorId?: string;

  @Field(() => GraphQLISODateTime, { nullable: true, description: 'Changes at or after this time' })
  @IsOptional()
  @IsDate()
  from?: Date;

  @Field(() => GraphQLISODateTime, { nullable: true, description: 'Changes before this time' })
  @IsOptional()
  @IsDate()
  to?: Date;
}
