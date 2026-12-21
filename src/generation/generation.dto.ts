import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Length, Max, Min, IsDivisibleBy } from 'class-validator';
export class ImageInput {
  @ApiProperty({minLength:1,maxLength:4000,example:'An astronomical observatory under a clear sky'})
  @IsString() @Length(1,4000) prompt!:string;
  @ApiPropertyOptional({minimum:256,maximum:1024,default:768})
  @IsOptional() @IsInt() @Min(256) @Max(1024) @IsDivisibleBy(16) width?:number;
  @ApiPropertyOptional({minimum:256,maximum:1024,default:768})
  @IsOptional() @IsInt() @Min(256) @Max(1024) @IsDivisibleBy(16) height?:number;
  @ApiPropertyOptional({minimum:1,maximum:30,default:4})
  @IsOptional() @IsInt() @Min(1) @Max(30) steps?:number;
  @ApiPropertyOptional({minimum:0,maximum:2147483647})
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) seed?:number;
}
export class JobReceipt {
  @ApiProperty() id!:string;
  @ApiProperty({enum:['queued','running','succeeded','failed','cancelled']}) status!:string;
  @ApiProperty() model!:string;
  @ApiProperty() modality!:string;
}
