import { Body, Controller, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiAcceptedResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { ApiKeyGuard, AuthModule, LabRequest } from '../auth/auth.module';
import { ImageInput, JobReceipt } from './generation.dto';
import { GenerationService, models } from './generation.service';
@ApiTags('Generation') @ApiBearerAuth() @ApiUnauthorizedResponse()
@Controller('v1/generation')
@UseGuards(ApiKeyGuard)
class GenerationController {
  constructor(private readonly generation:GenerationService) {}
  @Get('models') @ApiOperation({summary:'List enabled model capabilities'}) catalog(){return models();}
  @Post('image/:model') @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  submit(@Req() req:LabRequest,@Param('model') model:string,@Body() body:ImageInput,@Headers('idempotency-key') key?:string){
    return this.generation.submit(req.principal!.id,req.auditId,model,body,key);
  }
  @Get('jobs') history(@Req() req:LabRequest){return this.generation.history(req.principal!.id);}
  @Get('jobs/:id') status(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.generation.status(req.principal!.id,id);}
  @Get('jobs/:id/output') async output(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Res() reply:FastifyReply){
    const output=await this.generation.output(req.principal!.id,id);
    return reply.type('image/png').header('X-Content-Type-Options','nosniff').send(output);
  }
}
@Module({imports:[AuthModule],controllers:[GenerationController],providers:[GenerationService],exports:[GenerationService]})
export class GenerationModule {}
