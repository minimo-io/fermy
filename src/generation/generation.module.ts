import { Body, Controller, Delete, Get, Headers, HttpCode, Module, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiQuery, ApiBody, ApiExtraModels, getSchemaPath, ApiAcceptedResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { ApiKeyGuard, AuthModule, LabRequest } from '../auth/auth.module';
import { ImageInput, ImageDraft, JobReceipt, SpeechInput } from './generation.dto';
import { GenerationService, models, modelCatalog, clearModelReadiness } from './generation.service';
import { MediaService } from './media.service';
import { AssetInput, AssetFavoriteInput, MediaInput, WebpInput } from './media.dto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { workerConfig } from '../config';
import { PreferencesService } from './preferences.service';
import { StudioService } from './studio.service';
import { StudioMcpController } from './studio-mcp.controller';
import { GalleryUpdate, PromptInput, RetryInput, QueueOrder, PreferencesInput, UnlockInput, BulkDeleteInput } from './studio.dto';
function sendMedia(reply:FastifyReply,bytes:Buffer,mime:string,range?:string){
  reply.type(mime).header('X-Content-Type-Options','nosniff').header('Accept-Ranges','bytes');
  if(!range)return reply.send(bytes);
  const match=/^bytes=(\d*)-(\d*)$/.exec(range);if(!match||!match[1]&&!match[2])return reply.code(416).header('Content-Range','bytes */'+bytes.length).send();
  const size=bytes.length,start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2])),end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return reply.code(416).header('Content-Range','bytes */'+size).send();
  return reply.code(206).header('Content-Range','bytes '+start+'-'+end+'/'+size).send(bytes.subarray(start,end+1));
}
@ApiExtraModels(SpeechInput,MediaInput) @ApiTags('Generation') @ApiBearerAuth() @ApiUnauthorizedResponse()
@Controller('v1/generation')
@UseGuards(ApiKeyGuard)
class GenerationController {
  constructor(private readonly generation:GenerationService,private readonly studio:StudioService,private readonly media:MediaService,private readonly preferences:PreferencesService) {}
  @Get('models') @ApiOperation({summary:'List enabled model capabilities'}) catalog(){return modelCatalog();}
  @Post('image/:model') @ApiHeader({name:'idempotency-key',required:false,description:'Optional request deduplication key'}) @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  async submit(@Req() req:LabRequest,@Param('model') model:string,@Body() body:ImageInput,@Headers('idempotency-key') key?:string){
    for(const id of body.referenceIds??[])await this.preferences.assertAsset(req,id);return this.generation.submit(req.principal!.id,req.auditId,model,body,key);
  }
  @Post('audio/:model') @ApiHeader({name:'idempotency-key',required:false,description:'Optional request deduplication key'}) @ApiBody({schema:{oneOf:[{$ref:getSchemaPath(SpeechInput)},{$ref:getSchemaPath(MediaInput)}]}}) @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  async speech(@Req() req:LabRequest,@Param('model') model:string,@Body() body:unknown,@Headers('idempotency-key') key?:string){
    if(model==='macos-speech'){const dto=plainToInstance(SpeechInput,body);if(!dto||typeof dto!=='object'||Array.isArray(dto)||validateSync(dto,{whitelist:true,forbidNonWhitelisted:true,forbidUnknownValues:true}).length)throw new BadRequestException('Invalid speech input');return this.generation.submitSpeech(req.principal!.id,req.auditId,model,dto,key);}
    const dto=plainToInstance(MediaInput,body);if(!dto||typeof dto!=='object'||Array.isArray(dto)||validateSync(dto,{whitelist:true,forbidNonWhitelisted:true,forbidUnknownValues:true}).length)throw new BadRequestException('Invalid media input');if(dto.sourceId)await this.preferences.assertAsset(req,dto.sourceId);if(dto.soundtrackId)await this.preferences.assertAsset(req,dto.soundtrackId);return this.generation.submitMedia(req.principal!.id,req.auditId,'audio',model,dto,key);
  }
  @Post('video/:model') @ApiHeader({name:'idempotency-key',required:false,description:'Optional request deduplication key'}) @HttpCode(202) @ApiAcceptedResponse({type:JobReceipt})
  async video(@Req() req:LabRequest,@Param('model') model:string,@Body() body:MediaInput,@Headers('idempotency-key') key?:string){if(body.sourceId)await this.preferences.assertAsset(req,body.sourceId);if(body.soundtrackId)await this.preferences.assertAsset(req,body.soundtrackId);return this.generation.submitMedia(req.principal!.id,req.auditId,'video',model,body,key);}
  @Post('tools/webp') @HttpCode(200) async webp(@Body() body:WebpInput){
    const config=workerConfig();if(!config)throw new ServiceUnavailableException('Private converter unavailable');
    const bytes=Buffer.from(body.base64,'base64');if(!bytes.length||bytes.length>20*1024*1024||bytes.toString('base64')!==body.base64)throw new BadRequestException('Invalid image bytes');
    let response:Response;try{response=await fetch(config.url+'/tools/webp',{method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(50000)});}catch{throw new ServiceUnavailableException('Private converter unavailable');}
    if(response.status===429)throw new ServiceUnavailableException('Converter busy');if(!response.ok)throw new BadRequestException('Image conversion failed');
    const result=await response.json();if(typeof result.base64!=='string'||result.base64.length>27962028||!['lossless','lossy'].includes(result.mode)||body.mode!=='auto'&&result.mode!==body.mode)throw new ServiceUnavailableException('Invalid converter output');
    const out=Buffer.from(result.base64,'base64');if(out.length<12||out.length>20*1024*1024||out.toString('ascii',0,4)!=='RIFF'||out.toString('ascii',8,12)!=='WEBP')throw new ServiceUnavailableException('Invalid converter output');
    return {base64:result.base64,mode:result.mode};
  }
  @Get('assets') async assets(@Req() req:LabRequest){return this.media.list(req.principal!.id,await this.preferences.unlocked(req));}
  @Post('assets') asset(@Req() req:LabRequest,@Body() body:AssetInput){return this.media.upload(req.principal!.id,body);}
  @Post('assets/from-job/:id') async fromJob(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){await this.preferences.assertJob(req,id);return this.media.fromJob(req.principal!.id,id);}
  @Get('assets/:id') async assetOutput(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Res() reply:FastifyReply){await this.preferences.assertAsset(req,id);const a=await this.media.get(req.principal!.id,id);return sendMedia(reply,a.content,a.mime,req.headers.range);}
  @Patch('assets/:id/favorite') async favoriteAsset(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:AssetFavoriteInput){await this.preferences.assertAsset(req,id);return this.media.favorite(req.principal!.id,id,body.favorite);}
  @Delete('assets/:id') deleteAsset(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.media.remove(req.principal!.id,id);}
  @Get('models/:model') async modelHelp(@Param('model') model:string){const result=(await modelCatalog()).find(m=>m.id===model);if(!result)throw new BadRequestException('Unknown model');return result;}
  @Get('models/:model/estimate') estimate(@Req() req:LabRequest,@Param('model') model:string){return this.generation.estimate(req.principal!.id,model);}
  @Get('draft') async draft(@Req() req:LabRequest){return {draft:await this.studio.draft(req.principal!.id)};}
  @Patch('draft') async saveDraft(@Req() req:LabRequest,@Body() body:ImageDraft){if(await this.preferences.unlocked(req))throw new ForbiddenException('Draft saving is disabled while sensitive media is unlocked');return this.studio.saveDraft(req.principal!.id,body);}
  @Delete('draft') deleteDraft(@Req() req:LabRequest){return this.studio.deleteDraft(req.principal!.id);}
  @Get('settings') async settings(@Req() req:LabRequest){return {...await this.preferences.read(req.principal!.id),unlocked:await this.preferences.unlocked(req),admin:req.principal!.role==='admin'&&req.authKind==='session'};}
  @Get('admin/runtime') async runtime(@Req() req:LabRequest){if(req.principal!.role!=='admin'||req.authKind!=='session')throw new ForbiddenException('Administrator session required');const config=workerConfig();if(!config)return {configured:false};try{const response=await fetch(config.url+'/management/status',{headers:{Authorization:'Bearer '+config.token},signal:AbortSignal.timeout(5000)});if(!response.ok)throw new Error();return {configured:true,runtime:await response.json()};}catch{throw new ServiceUnavailableException('Private inference runtime unavailable');}}
  @Post('admin/models/:model/:action') @HttpCode(202) async manageModel(@Req() req:LabRequest,@Param('model') model:string,@Param('action') action:string){if(req.principal!.role!=='admin'||req.authKind!=='session')throw new ForbiddenException('Administrator session required');if(!models().some(m=>m.id===model)||!['install','delete'].includes(action))throw new BadRequestException('Unknown model or action');const config=workerConfig();if(!config)throw new ServiceUnavailableException('Private inference runtime unavailable');let response:Response;try{response=await fetch(config.url+'/management/models/'+model+'/'+action,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+config.token},signal:AbortSignal.timeout(5000)});}catch{throw new ServiceUnavailableException('Private inference runtime unavailable');}if(response.status===409)throw new ConflictException('Runtime busy');if(!response.ok)throw new BadRequestException('Model not approved for management');clearModelReadiness();return {model,action,status:'running'};}
  @Patch('settings') settingsUpdate(@Req() req:LabRequest,@Body() body:PreferencesInput){return this.preferences.update(req.principal!.id,body);}
  @Get('settings/notifications') notificationHistory(@Req() req:LabRequest){return this.preferences.notificationHistory(req.principal!.id);}
  @Post('settings/notifications/:channel/test') @HttpCode(202) testNotification(@Req() req:LabRequest,@Param('channel') channel:string){return this.preferences.testNotification(req.principal!.id,channel);}
  @Post('sensitive/unlock') @HttpCode(200) unlock(@Req() req:LabRequest,@Body() body:UnlockInput){return this.preferences.unlock(req,body.password);}
  @Post('sensitive/lock') @HttpCode(200) lock(@Req() req:LabRequest){return this.preferences.lock(req);}
  @Post('gallery/delete-many') @HttpCode(200) bulkDelete(@Req() req:LabRequest,@Body() body:BulkDeleteInput){return this.studio.bulkDelete(req.principal!.id,body.ids,body.includeFavorites);}
  @Get('jobs') async history(@Req() req:LabRequest){return this.generation.history(req.principal!.id,await this.preferences.unlocked(req));}
  @Get('jobs/:id') status(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.generation.status(req.principal!.id,id);}
  @Get('jobs/:id/references') async references(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){await this.preferences.assertJob(req,id,true);return this.studio.referenceDetails(req.principal!.id,id);}
  @Get('jobs/:id/references/:index') async reference(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Param('index',ParseIntPipe) index:number,@Res() reply:FastifyReply){await this.preferences.assertJob(req,id,true);const ids=await this.studio.references(req.principal!.id,id);if(index<0||index>=ids.length)throw new BadRequestException('Invalid reference index');const asset=await this.media.get(req.principal!.id,ids[index]);return reply.type(asset.mime).header('X-Content-Type-Options','nosniff').send(asset.content);}
  @Get('jobs/:id/related') async related(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){await this.preferences.assertJob(req,id);return this.studio.related(req.principal!.id,id,await this.preferences.unlocked(req));}
  @Get('gallery') async gallery(@Req() req:LabRequest){return this.studio.gallery(req.principal!.id,await this.preferences.unlocked(req));}
  @Patch('gallery/:id') async updateGallery(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:GalleryUpdate){await this.preferences.assertJob(req,id);return this.studio.updateGallery(req.principal!.id,id,body);}
  @Delete('gallery/:id') removeGallery(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.removeGallery(req.principal!.id,id);}
  @Post('jobs/reorder') @HttpCode(200) reorder(@Req() req:LabRequest,@Body() body:QueueOrder){return this.studio.reorder(req.principal!.id,body);}
  @Post('jobs/:id/cancel') @HttpCode(200) cancel(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.cancel(req.principal!.id,id);}
  @Post('jobs/:id/retry') @ApiHeader({name:'idempotency-key',required:false,description:'Optional request deduplication key'}) @HttpCode(202) async retry(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:RetryInput,@Headers('idempotency-key') key?:string){await this.preferences.assertJob(req,id,true);return this.studio.retry(req.principal!.id,req.auditId,id,body,key);}
  @Post('jobs/:id/dismiss') @HttpCode(200) dismiss(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.dismiss(req.principal!.id,id);}
  @Get('prompts') prompts(@Req() req:LabRequest){return this.studio.prompts(req.principal!.id);}
  @Post('prompts') savePrompt(@Req() req:LabRequest,@Body() body:PromptInput){return this.studio.savePrompt(req.principal!.id,body);}
  @Patch('prompts/:id') updatePrompt(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:PromptInput){return this.studio.updatePrompt(req.principal!.id,id,body);}
  @Delete('prompts/:id') deletePrompt(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string){return this.studio.deletePrompt(req.principal!.id,id);}
  @Get('statistics') statistics(@Req() req:LabRequest){return this.studio.statistics(req.principal!.id);}
  @Get('jobs/:id/thumbnail') async thumbnail(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Res() reply:FastifyReply){await this.preferences.assertJob(req,id);const media=await this.generation.thumbnail(req.principal!.id,id);return reply.type(media.type).send(media.bytes);}
  @Get('jobs/:id/output') @ApiQuery({name:'download',required:false,type:String,description:'Set to 1 to download the output as an attachment'}) async output(@Req() req:LabRequest,@Param('id',new ParseUUIDPipe()) id:string,@Query('download') download:string,@Res() reply:FastifyReply){
    await this.preferences.assertJob(req,id);const output=await this.generation.output(req.principal!.id,id);
    if(download==='1'){await this.generation.countDownload(req.principal!.id,id);reply.header('Content-Disposition','attachment; filename="'+id+'.'+(output.type==='image/png'?'png':output.type==='audio/wav'?'wav':output.type==='video/mp4'?'mp4':'json')+'"');}
    return sendMedia(reply,output.bytes,output.type,req.headers.range);
  }
}
@Module({imports:[AuthModule],controllers:[GenerationController,StudioMcpController],providers:[GenerationService,StudioService,MediaService,PreferencesService],exports:[GenerationService]})
export class GenerationModule {}
