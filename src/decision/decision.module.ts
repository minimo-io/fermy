import { Body, Controller, HttpCode, Module, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { ApiKeyGuard, AuthModule } from '../auth/auth.module';
export class SpamInput {
  @ApiProperty({example:'Congratulations! Claim your prize now.'}) @IsString() @Length(1,8000) text!:string;
}
export function classifySpam(text:string) {
  // Transparent demo baseline, not a trained classifier and not an accuracy claim.
  const signals=['claim your prize','urgent payment','click here','guaranteed income'];
  const matches=signals.filter(signal=>text.toLowerCase().includes(signal));
  return {is_spam:matches.length>0,method:'heuristic-v1',signals:matches};
}
@ApiTags('Decision') @ApiBearerAuth() @UseGuards(ApiKeyGuard)
@Controller('v1/decision')
class DecisionController {
  @Post('is-spam') @HttpCode(200) classify(@Body() input:SpamInput){return classifySpam(input.text);}
}
@Module({imports:[AuthModule],controllers:[DecisionController]})
export class DecisionModule{}
