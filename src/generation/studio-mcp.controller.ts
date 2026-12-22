import { Body, Controller, Headers, Post, Req, Res, UseGuards, HttpException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FastifyReply } from 'fastify';
import { plainToInstance, ClassConstructor } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ApiKeyGuard, LabRequest } from '../auth/auth.module';
import { GenerationService, modelCatalog } from './generation.service';
import { StudioService } from './studio.service';
import { MediaService } from './media.service';
import { PreferencesService } from './preferences.service';
import { ImageInput, SpeechInput } from './generation.dto';
import { MediaInput } from './media.dto';

const uuid = {type:'string',format:'uuid'};
const str = {type:'string'};
const num = {type:'number'};
const bool = {type:'boolean'};
const spec = (name:string,description:string,properties:Record<string,unknown>={},required:string[]=[]) => ({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}});
const tools = [
  spec('studio_models','List model capabilities and availability'),
  spec('studio_assets','List your uploaded reference assets'),
  spec('studio_statistics','Your generation statistics'),
  spec('studio_jobs','List your recent generation jobs'),
  spec('studio_gallery','List your generated media'),
  spec('studio_job','Get status and output URL',{id:uuid},['id']),
  spec('studio_cancel_job','Cancel your queued or running generation',{id:uuid},['id']),
  spec('studio_generate_image','Queue image generation or editing',{model:str,prompt:str,width:num,height:num,steps:num,seed:num,referenceIds:{type:'array',items:uuid},strength:num,cfg:num,negativePrompt:str,offload:bool,collection:str},['model','prompt']),
  spec('studio_submit_job','Queue audio, video or image generation',{model:str,modality:{enum:['image','audio','video']},input:{type:'object'}},['model','modality','input']),
];
type Obj=Record<string,unknown>;
function object(value:unknown):Obj {if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Expected object');return value as Obj;}
function dto<T extends object>(type:ClassConstructor<T>,value:unknown):T {const parsed=plainToInstance(type,object(value));if(validateSync(parsed,{whitelist:true,forbidNonWhitelisted:true,forbidUnknownValues:true}).length)throw new Error('Invalid generation input');return parsed;}
function jobId(value:unknown):string {if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))throw new Error('Invalid job id');return value;}
@ApiTags('Studio MCP') @ApiBearerAuth()
@Controller('v1/mcp') @UseGuards(ApiKeyGuard)
export class StudioMcpController {
  constructor(private readonly generation:GenerationService,private readonly studio:StudioService,private readonly media:MediaService,private readonly preferences:PreferencesService){}
  @Post()
  async rpc(@Body() body:unknown,@Req() req:LabRequest,@Res() reply:FastifyReply,@Headers('idempotency-key') key?:string){
    const msg=body as Obj|null;
    const id=msg?.id;
    const error=(code:number,message:string)=>reply.code(200).send({jsonrpc:'2.0',id:id??null,error:{code,message}});
    if(!msg||Array.isArray(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||(id!==undefined&&typeof id!=='string'&&typeof id!=='number'))return error(-32600,'Invalid request');
    if(id===undefined)return reply.code(202).send();
    const result=(value:unknown)=>reply.code(200).send({jsonrpc:'2.0',id,result:value});
    if(msg.method==='initialize'){const requested=(msg.params as Obj)?.protocolVersion;return result({protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(String(requested))?requested:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'fermy-studio',version:'1.0.0'}});}
    if(msg.method==='ping')return result({});
    if(msg.method==='tools/list')return result({tools});
    if(msg.method!=='tools/call')return error(-32601,'Method not found');
    try{
      const p=object(msg.params),args=object(p.arguments??{});
      const value=await this.call(req,p.name,args,key);
      return result({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:{result:value}});
    }catch(e){return result({isError:true,content:[{type:'text',text:e instanceof HttpException?e.message:e instanceof Error&&['Expected object','Invalid generation input','Invalid job id','Invalid model','Invalid modality','Unknown tool'].includes(e.message)?e.message:'Tool request failed'}]});}
  }
  private async call(req:LabRequest,name:unknown,args:Obj,key?:string){
    const owner=req.principal!.id;
    switch(name){
      case 'studio_models':return modelCatalog();
      case 'studio_assets':return this.media.list(owner,await this.preferences.unlocked(req));
      case 'studio_statistics':return this.studio.statistics(owner);
      case 'studio_jobs':return this.generation.history(owner,await this.preferences.unlocked(req));
      case 'studio_gallery':return this.studio.gallery(owner,await this.preferences.unlocked(req));
      case 'studio_job':return this.generation.status(owner,jobId(args.id));
      case 'studio_cancel_job':return this.studio.cancel(owner,jobId(args.id));
      case 'studio_generate_image':{const {model,...input}=args;return this.submit(req,'image',model,input,key);}
      case 'studio_submit_job':return this.submit(req,args.modality,args.model,args.input,key);
      default:throw new Error('Unknown tool');
    }
  }
  private async submit(req:LabRequest,modality:unknown,model:unknown,input:unknown,key?:string){
    const owner=req.principal!.id;
    if(typeof model!=='string')throw new Error('Invalid model');
    if(modality==='image'){const body=dto(ImageInput,input);for(const id of body.referenceIds??[])await this.preferences.assertAsset(req,id);return this.generation.submit(owner,req.auditId,model,body,key);}
    if(modality!=='audio'&&modality!=='video')throw new Error('Invalid modality');
    if(modality==='audio'&&model==='macos-speech')return this.generation.submitSpeech(owner,req.auditId,model,dto(SpeechInput,input),key);
    const body=dto(MediaInput,input);if(body.sourceId)await this.preferences.assertAsset(req,body.sourceId);if(body.soundtrackId)await this.preferences.assertAsset(req,body.soundtrackId);
    return this.generation.submitMedia(owner,req.auditId,modality,model,body,key);
  }
}
