import { IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class CreateSupportTicketDto {
  @IsString() @MinLength(5) @MaxLength(160) subject!: string;
  @IsString() @IsIn(["ACCOUNT", "PAYMENTS", "BOOKING", "PROVIDER", "SAFETY", "TECHNICAL", "OTHER"]) category!: string;
  @IsString() @MinLength(5) @MaxLength(4000) message!: string;
}

export class ReplySupportTicketDto {
  @IsString() @MinLength(1) @MaxLength(4000) body!: string;
  @IsOptional() staffOnly?: boolean;
}

export class UpdateSupportTicketDto {
  @IsOptional() @IsIn(["OPEN", "IN_PROGRESS", "WAITING_ON_CUSTOMER", "RESOLVED", "CLOSED"]) status?: string;
  @IsOptional() @IsIn(["LOW", "NORMAL", "HIGH", "URGENT"]) priority?: string;
  @IsOptional() @IsString() @MaxLength(1000) resolutionNote?: string;
}
