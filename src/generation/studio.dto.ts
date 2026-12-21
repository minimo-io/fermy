import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, ArrayUnique, ArrayMinSize, Length, MaxLength } from 'class-validator';
export class GalleryUpdate {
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
  @ApiProperty({type:[String],minItems:1,maxItems:3}) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsUUID('4',{each:true}) ids!:string[];
}
