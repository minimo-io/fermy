import { Body, Controller, Delete, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiExtraModels, getSchemaPath, ApiAcceptedResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { ApiKeyGuard, AuthModule, LabRequest } from '../auth/auth.module';
import { ImageInput, JobReceipt, SpeechInput } from './generation.dto';
import { GenerationService, models } from './generation.service';
import { MediaService } from './media.service';
import { AssetInput, MediaInput } from './media.dto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { StudioService } from './studio.service';
import { GalleryUpdate, PromptInput, RetryInput, QueueOrder } from './studio.dto';
@ApiExtraModels(SpeechInput,MediaInput) @ApiTags('Generation') @ApiBearerAuth() @ApiUnauthorizedResponse()
@Controller('v1/generation')
@UseGuards(ApiKeyGuard)
class GenerationController {
  constructor(private readonly generation:GenerationService,private readonly studio:StudioService,private readonly media:MediaService) {}
  @Get('models') @ApiOperation({summary:'List enabled model capabilities'}) catalog(){return models();}
  @Post('image/:model') @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  submit(@Req() req:LabRequest,@Param('model') model:string,@Body() body:ImageInput,@Headers('idempotency-key') key?:string){
    return this.generation.submit(req.principal!.id,req.auditId,model,body,key);
  }
  @Post('audio/:model') @ApiBody({schema:{oneOf:[{$ref:getSchemaPath(SpeechInput)},{$ref:getSchemaPath(MediaInput)}]}}) @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  speech(@Req() req:LabRequest,@Param('model') model:string,@Body() body:unknown,@Headers('idempotency-key') key?:string){
    if(model==='macos-speech'){const dto=plainToInstance(SpeechInput,body);if(!dto||typeof dto!=='object'||Array.isArray(dto)||validateSync(dto,{whitelist:true,forbidNonWhitelisted:true,forbidUnknownValues:true}).length)throw new BadRequestException('Invalid speech input');return this.generation.submitSpeech(req.principal!.id,req.auditId,model,dto,key);}
    const dto=plainToInstance(MediaInput,body);if(!dto||typeof dto!=='object'||Array.isArray(dto)||validateSync(dto,{whitelist:true,forbidNonWhitelisted:true,forbidUnknownValues:true}).length)throw new BadRequestException('Invalid media input');return this.generation.submitMedia(req.principal!.id,req.auditId,'audio',model,dto,key);
  }
  @Post('video/:model') @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  video(@Req() req:LabRequest,@Param('model') model:string,@Body() body:MediaInput,@Headers('idempotency-key') key?:string){return this.generation.submitMedia(req.principal!.id,req.auditId,'video',model,body,key);}
  @Get('assets') assets(@Req() req:LabRequest){return this.media.list(req.principal!.id);}
  @Post('assets') asset(@Req() req:LabRequest,@Body() body:AssetInput){return this.media.upload(req.principal!.id,body);}
  @Post('assets/from-job/:id') fromJob(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.media.fromJob(req.principal!.id,id);}
  @Get('assets/:id') async assetOutput(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Res() reply:FastifyReply){const a=await this.media.get(req.principal!.id,id);return reply.type(a.mime).header('X-Content-Type-Options','nosniff').send(a.content);}
  @Delete('assets/:id') deleteAsset(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.media.remove(req.principal!.id,id);}
  @Get('jobs') history(@Req() req:LabRequest){return this.generation.history(req.principal!.id);}
  @Get('jobs/:id') status(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.generation.status(req.principal!.id,id);}
  @Get('gallery') gallery(@Req() req:LabRequest){return this.studio.gallery(req.principal!.id);}
  @Patch('gallery/:id') updateGallery(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:GalleryUpdate){return this.studio.updateGallery(req.principal!.id,id,body);}
  @Delete('gallery/:id') removeGallery(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.removeGallery(req.principal!.id,id);}
  @Post('jobs/reorder') @HttpCode(200) reorder(@Req() req:LabRequest,@Body() body:QueueOrder){return this.studio.reorder(req.principal!.id,body);}
  @Post('jobs/:id/cancel') @HttpCode(200) cancel(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.cancel(req.principal!.id,id);}
  @Post('jobs/:id/retry') @HttpCode(202) retry(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:RetryInput,@Headers('idempotency-key') key?:string){return this.studio.retry(req.principal!.id,req.auditId,id,body,key);}
  @Post('jobs/:id/dismiss') @HttpCode(200) dismiss(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.dismiss(req.principal!.id,id);}
  @Get('prompts') prompts(@Req() req:LabRequest){return this.studio.prompts(req.principal!.id);}
  @Post('prompts') savePrompt(@Req() req:LabRequest,@Body() body:PromptInput){return this.studio.savePrompt(req.principal!.id,body);}
  @Patch('prompts/:id') updatePrompt(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:PromptInput){return this.studio.updatePrompt(req.principal!.id,id,body);}
  @Delete('prompts/:id') deletePrompt(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.deletePrompt(req.principal!.id,id);}
  @Get('statistics') statistics(@Req() req:LabRequest){return this.studio.statistics(req.principal!.id);}
  @Get('jobs/:id/output') async output(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Res() reply:FastifyReply){
    const output=await this.generation.output(req.principal!.id,id);
    return reply.type(output.type).header('X-Content-Type-Options','nosniff').send(output.bytes);
  }
}
@Module({imports:[AuthModule],controllers:[GenerationController],providers:[GenerationService,StudioService,MediaService],exports:[GenerationService]})
export class GenerationModule {}
