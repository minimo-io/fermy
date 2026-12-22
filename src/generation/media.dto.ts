import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min, MaxLength, IsDivisibleBy } from 'class-validator';

export class AssetInput {
  @ApiProperty() @IsString() @Length(1,150) name!:string;
  @ApiProperty() @IsString() @IsIn(['image/png','image/jpeg','image/webp','audio/wav','audio/mpeg','audio/flac','audio/mp4','video/mp4','video/webm']) mime!:string;
  @ApiProperty() @IsString() @Length(1,27962028) base64!:string;
}
export class MediaInput {
  @ApiProperty({enum:['tts','clone','stt','edit','music','i2v','t2v']}) @IsIn(['tts','clone','stt','edit','music','i2v','t2v']) operation!:string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) text?:string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') sourceId?:string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') soundtrackId?:string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) referenceText?:string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1,60) voice?:string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1,20) language?:string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(.5) @Max(2) speed?:number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(600) start?:number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(.1) @Max(180) duration?:number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(4) volume?:number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() mute?:boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() normalize?:boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(2147483647) seed?:number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) steps?:number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(128) @Max(768) @IsDivisibleBy(32) width?:number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(128) @Max(768) @IsDivisibleBy(32) height?:number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(9) @Max(121) frames?:number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(8) @Max(30) fps?:number;
}

export class AssetFavoriteInput { @ApiProperty() @IsBoolean() favorite!:boolean; }

export class WebpInput {
  @ApiProperty() @IsString() @Length(1,27962028) base64!:string;
  @ApiProperty({enum:['auto','lossless','lossy']}) @IsIn(['auto','lossless','lossy']) mode!:string;
  @ApiProperty({minimum:1,maximum:100}) @IsInt() @Min(1) @Max(100) quality!:number;
}
