import { Field, InputType } from '@nestjs/graphql';
import { IsBoolean, IsDate, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { Role } from '../enums/role.enum';
import { PaginationArgs } from '../../commons/dto/paginate.args';

@InputType()
export class UserPaginateArgs extends PaginationArgs {
  @Field(() => String, {
    nullable: true,
    description: 'Filter by email (partial match, case-insensitive)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @Field(() => String, {
    nullable: true,
    description: 'Filter by phone number (exact match)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phoneNumber?: string;

  @Field(() => Role, {
    nullable: true,
    description: 'Filter by user role (USER or ADMIN)',
  })
  @IsOptional()
  @IsEnum(Role)
  role?: Role;

  @Field(() => Boolean, {
    nullable: true,
    description: 'Filter by active status (true for active, false for inactive)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @Field(() => String, {
    nullable: true,
    description: 'Filter by name (partial match, case-insensitive)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @Field(() => Date, {
    nullable: true,
    description: 'Filter by creation date (users created on or after this date)',
  })
  @IsOptional()
  @IsDate()
  createdAfter?: Date;
}
