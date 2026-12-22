import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException, HttpException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { Db } from '../db/db.module';
import { workerConfig } from '../config';
import { digest } from '../auth/crypto';
import { MediaInput } from './media.dto';
import { mediaModels, mediaEnabled, additionalImages } from './media-catalog';
import { ImageInput, SpeechInput } from './generation.dto';

export const models = ():Array<{id:string;modality:string;available:boolean;capabilities:string[];defaults:{width?:number;height?:number;steps?:number;speedPercent?:number;strength?:number;cfg?:number;offload?:boolean};checkpoint?:string|null}> => [
  {id:'flux-2',modality:'image',available:!!workerConfig()&&process.env.ENABLE_FLUX2_CUDA!=='false',capabilities:['text-to-image'],defaults:{width:768,height:768,steps:4}},
  {id:'mflux-flux2',modality:'image',available:!!workerConfig()&&process.env.ENABLE_MFLUX_FLUX2==='true',capabilities:['text-to-image','image-to-image'],defaults:{width:1024,height:1024,steps:4,strength:.4}},
  {id:'mflux-flux2-edit',modality:'image',available:!!workerConfig()&&mediaEnabled('mflux-flux2-edit'),capabilities:['image-edit'],defaults:{width:768,height:768,steps:4}},
  ...additionalImages.map(m=>({id:m.id,modality:'image',available:!!workerConfig()&&mediaEnabled(m.id),capabilities:m.capabilities,defaults:{width:m.width,height:m.height,steps:m.steps,...(m.id==='flux1'?{strength:.8}:{}),...(m.capabilities.includes('cfg')?{cfg:m.id.startsWith('moss')?3:4}:{}),...(m.capabilities.includes('offload')?{offload:m.id.endsWith('-edit')||m.id.startsWith('moss')||m.id==='qwen-image'}:{})}})),
  ...mediaModels.map(m=>({id:m.id,modality:m.modality,available:!!workerConfig()&&mediaEnabled(m.id),capabilities:m.operations,checkpoint:m.checkpoint,defaults:{}})),
  {id:'macos-speech',modality:'audio',available:!!workerConfig()&&process.env.ENABLE_MACOS_SPEECH==='true',capabilities:['text-to-speech'],defaults:{speedPercent:100}},
];
type RuntimeModel={id:string;ready?:boolean;local_checkpoint?:boolean;managed?:boolean;bytes?:number;reason?:string};
let readinessCache:{url:string;at:number;rows:RuntimeModel[]}|undefined;
let readinessPending:Promise<RuntimeModel[]|null>|undefined;
export function clearModelReadiness(){readinessCache=undefined;}
async function runtimeReadiness():Promise<RuntimeModel[]|null>{
  const config=workerConfig();if(!config)return null;
  if(readinessCache?.url===config.url&&Date.now()-readinessCache.at<4000)return readinessCache.rows;
  if(readinessPending)return readinessPending;
  readinessPending=(async()=>{try{
    const r=await fetch(config.url+'/management/status',{headers:{Authorization:'Bearer '+config.token},redirect:'error',signal:AbortSignal.timeout(3000)});
    if(!r.ok)return null;const data=await r.json();if(!Array.isArray(data.models))return null;
    const rows=data.models.filter((m:any)=>typeof m?.id==='string').map((m:any)=>({id:m.id,ready:m.ready===true,managed:m.managed===true,bytes:Number.isSafeInteger(m.bytes)&&m.bytes>=0?m.bytes:0,reason:typeof m.reason==='string'?m.reason.slice(0,100):undefined}));
    readinessCache={url:config.url,at:Date.now(),rows};return rows;
  }catch{return null;}finally{readinessPending=undefined;}})();
  return readinessPending;
}
export async function modelCatalog(){
  const readiness=await runtimeReadiness();
  return models().map(m=>{const r=readiness?.find(x=>x.id===m.id);const extra=additionalImages.find(x=>x.id===m.id);const family=m.id.includes('flux')?'FLUX':m.id.includes('moss')?'MOSS':m.id.includes('qwen')?'Qwen':m.modality==='audio'?'Audio':'Video';return {...m,family,configured:m.available,available:m.available&&r?.ready===true,readiness:!m.available?'disabled':!readiness?'offline':r?.ready?'ready':'not-installed',managed:r?.managed===true,storage_bytes:r?.bytes??0,maxReferences:extra?.maxRefs??(m.id==='mflux-flux2-edit'?4:m.id==='mflux-flux2'?1:0),requiresReferences:extra?.required??m.id==='mflux-flux2-edit',runtime:m.id.startsWith('mflux')?'mflux · Apple Silicon':m.modality==='image' && m.id!=='flux-2'?'stable-diffusion.cpp':m.id==='macos-speech'?'macOS Speech':m.id.startsWith('ffmpeg')?'FFmpeg':'Private Python worker'};});
}
async function assertModelReady(id:string){const rows=await runtimeReadiness();if(!rows)throw new ServiceUnavailableException('Inference worker unavailable');if(!rows.find(m=>m.id===id)?.ready)throw new ConflictException('Model is not installed or runtime is unavailable');}
@Injectable()
export class GenerationService {
  constructor(private readonly db: Db) {}
  async submit(owner:string, requestId:string|undefined, model:string, body:ImageInput, key?:string) {
    const entry=models().find(m=>m.modality==='image'&&m.id===model);
    if(!entry)throw new NotFoundException('Unknown image model');
    if(!entry.available)throw new ServiceUnavailableException('Inference worker not configured');
    if(!body.prompt.trim()) throw new BadRequestException('Prompt cannot be blank');
    const refs=body.referenceIds??[],extra=additionalImages.find(m=>m.id===model);const max=extra?.maxRefs??(model==='mflux-flux2-edit'?4:model==='mflux-flux2'?1:0);if(refs.length>max||(extra?.required||model==='mflux-flux2-edit')&&!refs.length)throw new BadRequestException('Invalid reference count for model');if((body.cfg!=null&&!entry.capabilities.includes('cfg'))||(body.negativePrompt!=null&&!entry.capabilities.includes('negative-prompt'))||(body.offload!=null&&!entry.capabilities.includes('offload')))throw new BadRequestException('Unsupported model option');
    const input={prompt:body.prompt.trim(),width:body.width??entry.defaults.width??768,height:body.height??entry.defaults.height??768,steps:body.steps??entry.defaults.steps??4,seed:body.seed??null,...(refs.length?{referenceIds:refs,strength:body.strength??entry.defaults.strength??.4}:{}),...(entry.capabilities.includes('cfg')?{cfg:body.cfg??entry.defaults.cfg??4}:{}),...(body.negativePrompt!=null?{negativePrompt:body.negativePrompt}:{}),...(entry.capabilities.includes('offload')?{offload:body.offload??entry.defaults.offload??false}:{})};
    return this.admit(owner,requestId,'image',model,input,key,body.collection?.trim()??'');
  }
  async submitSpeech(owner:string,requestId:string|undefined,model:string,body:SpeechInput,key?:string){
    if(model!=='macos-speech')throw new NotFoundException('Unknown audio model');
    if(!models().find(m=>m.id===model)?.available)throw new ServiceUnavailableException('Speech provider not configured');
    if(!body.text.trim())throw new BadRequestException('Text cannot be blank');
    if(body.voice!=null&&!/^[A-Za-z][A-Za-z0-9 _()-]{0,59}$/.test(body.voice))throw new BadRequestException('Invalid voice name');
    return this.admit(owner,requestId,'audio',model,{text:body.text.trim(),voice:body.voice??'Samantha',speedPercent:body.speedPercent??100},key);
  }
  async submitMedia(owner:string,requestId:string|undefined,modality:string,model:string,body:MediaInput,key?:string){
    const entry=mediaModels.find(m=>m.id===model&&m.modality===modality);
    if(!entry)throw new NotFoundException('Unknown media model');
    if(!entry.operations.includes(body.operation))throw new BadRequestException('Operation not supported by this model');
    if(!workerConfig()||!mediaEnabled(model))throw new ServiceUnavailableException('Media provider not configured');
    const text=body.text?.trim()??'',ref=body.referenceText?.trim()??'';
    if(['tts','clone','music','i2v','t2v'].includes(body.operation)&&!text)throw new BadRequestException('Text is required');
    if(['stt','clone','edit','i2v'].includes(body.operation)&&!body.sourceId)throw new BadRequestException('Source asset is required');
    if(body.operation==='clone'&&!ref)throw new BadRequestException('Reference transcript required');
    if(body.soundtrackId&&(modality!=='video'||body.operation!=='edit'||body.mute))throw new BadRequestException('Soundtrack only supported for unmuted video editing');
    const frames=body.frames??25;if((frames-1)%8)throw new BadRequestException('Frames must be 8n+1');
    const duration=body.duration??5;if(body.operation==='music'&&duration>30)throw new BadRequestException('Music duration maximum is 30 seconds');
    const voice=body.voice??'af_heart',language=body.language??'a';if(!/^[A-Za-z][A-Za-z0-9 _()-]{0,59}$/.test(voice)||! /^[A-Za-z0-9_-]{1,20}$/.test(language))throw new BadRequestException('Invalid voice or language');
    const input={operation:body.operation,text,referenceText:ref,voice,language,speed:body.speed??1,start:body.start??0,duration,volume:body.volume??1,normalize:body.normalize??false,mute:body.mute??false,seed:body.seed??0,steps:body.steps??20,width:body.width??256,height:body.height??256,frames,fps:body.fps??24,...(body.sourceId?{sourceId:body.sourceId}:{}),...(body.soundtrackId?{soundtrackId:body.soundtrackId}:{})};
    return this.admit(owner,requestId,modality,model,input,key);
  }
  private async admit(owner:string,requestId:string|undefined,modality:string,model:string,input:Record<string,unknown>,key?:string,collection=''){
    if(key && !/^[A-Za-z0-9_-]{1,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    const hash=digest(JSON.stringify(collection?{...input,collection}:input));
    const conn=await this.db.connect();
    try {
      await conn.query('BEGIN');
      await conn.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);
      const references:Array<[unknown,string]>=[];
      if(Array.isArray(input.referenceIds))for(const id of input.referenceIds)references.push([id,'image']);
      if(input.sourceId)references.push([input.sourceId,input.operation==='i2v'?'image':modality]);
      if(input.soundtrackId)references.push([input.soundtrackId,'audio']);
      let sensitive=false;let referenceBytes=0;for(const [id,kind] of references){const r=await conn.query('SELECT octet_length(content) AS bytes,sensitive FROM studio_assets WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL AND mime LIKE $3',[owner,id,kind+'/%']);if(!r.rowCount)throw new NotFoundException('Reference asset not found or wrong media type');referenceBytes+=Number(r.rows[0].bytes);sensitive||=r.rows[0].sensitive;}if(referenceBytes>40*1024*1024)throw new BadRequestException('References exceed 40 MiB');
      // Bound global queue admission and per-account limits in one transaction.
      await conn.query('SELECT pg_advisory_xact_lock(6912031)');
      let job=key ? (await conn.query('SELECT id,status,modality,model,input_hash FROM generation_jobs WHERE account_id=$1 AND idempotency_key=$2',[owner,key])).rows[0] : undefined;
      if(job) {
        if(job.modality!==modality||job.model!==model||job.input_hash!==hash) throw new ConflictException('Idempotency key already used with different input');
        await conn.query('COMMIT');
        delete job.input_hash;
        return job;
      }
      await assertModelReady(model);
      const stats=(await conn.query("SELECT count(*) FILTER(WHERE status IN ('queued','running'))::int AS pending, count(*) FILTER(WHERE account_id=$1 AND status IN ('queued','running'))::int AS owned_pending, count(*) FILTER(WHERE account_id=$1 AND created_at>now()-interval '1 day')::int AS daily FROM generation_jobs",[owner])).rows[0];
      if(stats.pending>=100 || stats.owned_pending>=21 || stats.daily>=100) throw new HttpException('Free-tier generation limit reached',429);
      if(modality==='image'&&input.seed==null)input={...input,seed:randomInt(0,2147483648)};
      job=(await conn.query("INSERT INTO generation_jobs(account_id,request_id,modality,model,input,idempotency_key,input_hash,sensitive,collection) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,status,modality,model",[owner,requestId??null,modality,model,JSON.stringify(input),key??null,hash,sensitive,collection])).rows[0];
      await conn.query('COMMIT');
      return job;
    } catch(e) { await conn.query('ROLLBACK'); throw e; } finally { conn.release(); }
  }
  async status(owner:string,id:string) {
    const row=(await this.db.query('SELECT id,status,modality,model,error,progress,progress_events,cancel_requested_at,created_at,started_at,finished_at,compute_ms,(result IS NOT NULL) AS has_output FROM generation_jobs WHERE account_id=$1 AND id=$2',[owner,id])).rows[0];
    if(!row) throw new NotFoundException('Job not found');
    return {...row,output:row.has_output?'/v1/generation/jobs/'+id+'/output':null};
  }
  async estimate(owner:string,model:string){const entry=models().find(m=>m.id===model);if(!entry)throw new NotFoundException('Unknown model');const row=(await this.db.query("SELECT count(*)::int AS samples,round(avg(compute_ms))::int AS mean_ms FROM generation_jobs WHERE account_id=$1 AND model=$2 AND status='succeeded' AND compute_ms IS NOT NULL",[owner,model])).rows[0];return {model,samples:row.samples,estimated_ms:row.mean_ms??null,available:entry.available};}
  async countDownload(owner:string,id:string){await this.db.query('UPDATE generation_jobs SET download_count=download_count+1 WHERE account_id=$1 AND id=$2',[owner,id]);}
  async thumbnail(owner:string,id:string){
    const row=(await this.db.query("SELECT result->>'thumbnail_base64' AS thumbnail FROM generation_jobs WHERE id=$1 AND account_id=$2 AND modality='image' AND status='succeeded' AND deleted_at IS NULL",[id,owner])).rows[0];if(!row)throw new NotFoundException('Image not found');
    if(row.thumbnail)return {type:'image/webp',bytes:Buffer.from(row.thumbnail,'base64')};return this.output(owner,id);
  }
  async output(owner:string,id:string) {
    const row=(await this.db.query("SELECT modality,result FROM generation_jobs WHERE account_id=$1 AND id=$2 AND status='succeeded'",[owner,id])).rows[0];
    if(row?.result?.transcript)return {type:'application/json',bytes:Buffer.from(JSON.stringify(row.result.transcript))};
    const encoded=row?.result?.wav_base64??row?.result?.mp4_base64??row?.result?.png_base64;
    if(!encoded)throw new NotFoundException('Output not found');
    return {type:row.result.wav_base64?'audio/wav':row.result.mp4_base64?'video/mp4':'image/png',bytes:Buffer.from(encoded,'base64')};
  }
  async history(owner:string,unlocked=false) {
    return (await this.db.query("SELECT id,status,modality,model,CASE WHEN sensitive AND NOT $2 THEN '{}'::jsonb ELSE input END AS input,collection,sensitive,error,progress,progress_events,cancel_requested_at,created_at,queue_at,started_at,finished_at,compute_ms,(result IS NOT NULL) AS has_output FROM generation_jobs WHERE account_id=$1 AND dismissed_at IS NULL AND deleted_at IS NULL ORDER BY CASE WHEN status='running' THEN 0 WHEN status='queued' THEN 1 ELSE 2 END, CASE WHEN status='queued' THEN queue_at END ASC, created_at DESC LIMIT 200",[owner,unlocked])).rows;
  }
}
