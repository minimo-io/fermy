import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Length, Max, Min, IsDivisibleBy, IsUUID, IsArray, ArrayMaxSize, ArrayUnique, IsNumber, IsBoolean, MaxLength } from 'class-validator';
export class ImageInput {
  @ApiPropertyOptional({maxLength:80}) @IsOptional() @IsString() @MaxLength(80) collection?:string;
  @ApiProperty({minLength:1,maxLength:4000,example:'An astronomical observatory under a clear sky'})
  @IsString() @Length(1,4000) prompt!:string;
  @ApiPropertyOptional({minimum:256,maximum:1024,default:768})
  @IsOptional() @IsInt() @Min(256) @Max(1024) @IsDivisibleBy(16) width?:number;
  @ApiPropertyOptional({minimum:256,maximum:1024,default:768})
  @IsOptional() @IsInt() @Min(256) @Max(1024) @IsDivisibleBy(16) height?:number;
  @ApiPropertyOptional({minimum:1,maximum:100,default:4})
  @IsOptional() @IsInt() @Min(1) @Max(100) steps?:number;
  @ApiPropertyOptional({minimum:0,maximum:2147483647})
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) seed?:number;
  @ApiPropertyOptional({type:[String],maxItems:10}) @IsOptional() @IsArray() @ArrayMaxSize(10) @ArrayUnique() @IsUUID('4',{each:true}) referenceIds?:string[];
  @ApiPropertyOptional({minimum:0,maximum:1}) @IsOptional() @IsNumber() @Min(0) @Max(1) strength?:number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(15) cfg?:number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) negativePrompt?:string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() offload?:boolean;
}
export class JobReceipt {
  @ApiProperty() id!:string;
  @ApiProperty({enum:['queued','running','succeeded','failed','cancelled']}) status!:string;
  @ApiProperty() model!:string;
  @ApiProperty() modality!:string;
}

export class SpeechInput {
  @ApiProperty({minLength:1,maxLength:1000}) @IsString() @Length(1,1000) text!:string;
  @ApiPropertyOptional({minLength:1,maxLength:60}) @IsOptional() @IsString() @Length(1,60) voice?:string;
  @ApiPropertyOptional({minimum:50,maximum:200,default:100}) @IsOptional() @IsInt() @Min(50) @Max(200) speedPercent?:number;
}

export class ImageDraft extends PartialType(OmitType(ImageInput,['prompt'] as const)) {
  @ApiProperty() @IsString() @Length(1,80) model!:string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) prompt?:string;
}
