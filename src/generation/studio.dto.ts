import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, ArrayUnique, ArrayMinSize, Length, MaxLength } from 'class-validator';
export class GalleryUpdate {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() featured?:boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sensitive?:boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() favorite?:boolean;
  @ApiPropertyOptional({type:[String],maxItems:20}) @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({each:true}) @Length(1,48,{each:true}) tags?:string[];
  @ApiPropertyOptional({maxLength:80}) @IsOptional() @IsString() @MaxLength(80) collection?:string;
}
export class PromptInput {
  @ApiProperty({maxLength:120}) @IsString() @Length(1,120) title!:string;
  @ApiProperty({maxLength:4000}) @IsString() @Length(1,4000) prompt!:string;
}
export class RetryInput {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() lite?:boolean;
}
export class QueueOrder {
  @ApiProperty({type:[String],minItems:1,maxItems:21}) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(21) @ArrayUnique() @IsUUID('4',{each:true}) ids!:string[];
}

export class PreferencesInput {
 @ApiPropertyOptional({type:[String]}) @IsOptional() @IsArray() @ArrayMaxSize(64) @ArrayUnique() @IsString({each:true}) @Length(1,80,{each:true}) hiddenModels?:string[];
 @ApiPropertyOptional({enum:['system','light','dark']}) @IsOptional() @IsIn(['system','light','dark']) theme?:string;
 @ApiPropertyOptional() @IsOptional() @IsBoolean() notifications?:boolean;
 @ApiPropertyOptional() @IsOptional() @IsBoolean() telegramNotifications?:boolean;
 @ApiPropertyOptional() @IsOptional() @IsBoolean() telegramPhotos?:boolean;
 @ApiPropertyOptional() @IsOptional() @IsBoolean() emailNotifications?:boolean;
}
export class UnlockInput {
 @ApiProperty() @IsString() @Length(1,256) password!:string;
}
export class BulkDeleteInput {
 @ApiPropertyOptional() @IsOptional() @IsBoolean() includeFavorites?:boolean;
 @ApiProperty({type:[String]}) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ArrayUnique() @IsUUID('4',{each:true}) ids!:string[];
}
