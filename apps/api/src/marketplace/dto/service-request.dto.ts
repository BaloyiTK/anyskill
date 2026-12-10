import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsNumber,
  Min,
  Max,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";

export class CreateServiceRequestDto {
  @IsString()
  @MinLength(5)
  @MaxLength(120)
  title!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(100)
  skillCategory!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsUrl({ require_protocol: true }, { each: true })
  imageUrls?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsUUID("4", { each: true })
  imageAssetIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  location?: string;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsString() @MinLength(5) @MaxLength(500)
  pickupLocation?: string;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90)
  pickupLatitude?: number;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180)
  pickupLongitude?: number;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsString() @MinLength(5) @MaxLength(500)
  destinationLocation?: string;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90)
  destinationLatitude?: number;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180)
  destinationLongitude?: number;

  @ValidateIf((input: CreateServiceRequestDto) => String(input.skillCategory ?? "").trim().toLocaleLowerCase("en-ZA") === "driving")
  @IsIn(["PASSENGER_E_HAILING", "DELIVERY", "OTHER"])
  drivingServiceType?: "PASSENGER_E_HAILING" | "DELIVERY" | "OTHER";

  @IsIn(["ONSITE", "REMOTE", "EITHER"])
  deliveryMode!: "ONSITE" | "REMOTE" | "EITHER";

  @ValidateIf((input: CreateServiceRequestDto) => input.deliveryMode !== "REMOTE")
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90)
  latitude?: number;

  @ValidateIf((input: CreateServiceRequestDto) => input.deliveryMode !== "REMOTE")
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180)
  longitude?: number;

  @IsOptional()
  @IsIn([5, 10, 20, 50])
  searchRadiusKm?: number;

  @IsOptional()
  @IsDateString()
  preferredStartAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;
}

export class ScheduleServiceRequestDto {
  @IsDateString()
  preferredStartAt!: string;
}


export class UpdateProviderProfileDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  publicName!: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(1000000)
  hourlyRate?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1000000)
  assessmentFee!: number;

  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  skillCategories!: string[];

  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  serviceAreas!: string[];

  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(["ONSITE", "REMOTE", "EITHER"], { each: true })
  deliveryModes!: string[];

  @IsIn([true, false])
  isAvailable!: boolean;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(1)
  @Max(200)
  maxTravelDistanceKm?: number;

  // Going online is atomic with the first reliable GPS fix. Offline profile
  // edits do not need to provide coordinates.
  @ValidateIf((input: UpdateProviderProfileDto) => input.isAvailable)
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90)
  latitude?: number;

  @ValidateIf((input: UpdateProviderProfileDto) => input.isAvailable)
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180)
  longitude?: number;

  @ValidateIf((input: UpdateProviderProfileDto) => input.isAvailable)
  @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(50)
  accuracyM?: number;

}

export class RegisterPushDeviceDto {
  @IsString()
  @MaxLength(255)
  expoPushToken!: string;

  @IsUUID()
  installationId!: string;

  @IsIn(["ios", "android", "huawei-android"])
  platform!: string;
}


export class SelectProviderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  responseId!: string;
}

export class SubmitEstimateDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.25)
  @Max(10000)
  estimatedHours!: number;

  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  notes!: string;
}

export class DecideEstimateDto {
  @IsIn([true, false])
  approved!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RequestAdditionalHoursDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.25)
  @Max(10000)
  additionalHours!: number;

  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason!: string;
}

export class DecideAdditionalHoursDto {
  @IsIn([true, false])
  approved!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class SubmitJobCompletionDto {
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  notes?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsUUID("4", { each: true })
  evidenceAssetIds?: string[];
}

export class DecideJobCompletionDto {
  @IsIn([true, false])
  approved!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class OpenJobDisputeDto {
  @IsString() @MinLength(20) @MaxLength(2000) reason!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsUUID("4", { each: true }) evidenceAssetIds?: string[];
}
export class PostJobDisputeMessageDto {
  @IsString() @MinLength(10) @MaxLength(2000) body!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsUUID("4", { each: true }) evidenceAssetIds?: string[];
}
export class ResolveJobDisputeDto {
  @IsIn(["PROVIDER", "SEEKER", "CANCELLED"]) outcome!: "PROVIDER" | "SEEKER" | "CANCELLED";
  @IsString() @MinLength(20) @MaxLength(2000) note!: string;
}
export class UpdateHomeLocationDto {
  @IsString() @MinLength(3) @MaxLength(500) label!: string;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90) latitude!: number;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180) longitude!: number;
}

export class UpdateLiveLocationDto {
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90) latitude!: number;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180) longitude!: number;
  @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(1000) accuracyM!: number;
}


export class SubmitProviderReviewDto {
  @IsNumber({ maxDecimalPlaces: 0 })
  @Min(1)
  @Max(5)
  skillRating!: number;

  @IsNumber({ maxDecimalPlaces: 0 })
  @Min(1)
  @Max(5)
  platformRating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  comment?: string;
}


export class SubmitSeekerReviewDto {
  @IsNumber({ maxDecimalPlaces: 0 })
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  comment?: string;
}
