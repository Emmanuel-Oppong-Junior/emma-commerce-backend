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
    description:
      'Filter by phone number: a Ghana number in any form (0XX..., 233..., +233..., spaces ignored), else exact',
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
    description:
      'Filter by name: every word must appear in the name, in any order, ignoring case ("Nana Appiah" finds "Nana Yaw Appiah")',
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
