import { setTimeout as sleep } from 'node:timers/promises';
import { dispatchNotification } from './notifications';
import { Pool } from 'pg';
import { required, workerConfig } from '../config';
class WorkerBusy extends Error {}
const MAX_BYTES=29*1024*1024;
type Job={id:string;account_id:string;modality:string;model:string;input:Record<string,unknown>};
type InferenceResult={png_base64:string;thumbnail_base64?:string}|{wav_base64:string;audio_ms:number}|{mp4_base64:string;video_ms:number}|{transcript:{text:string;segments:unknown[]}};
type Attachment={id:string;mime:string;base64:string};
export function wavDuration(bytes:Buffer){
  if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE'||bytes.readUInt32LE(4)!==bytes.length-8)throw new Error('Invalid WAV');
  let rate=0,size=0;
  for(let offset=12;offset+8<=bytes.length;){const tag=bytes.toString('ascii',offset,offset+4),n=bytes.readUInt32LE(offset+4),begin=offset+8;if(begin+n>bytes.length)throw new Error('Invalid WAV chunk');
    if(tag==='fmt '){if(n<16||bytes.readUInt16LE(begin)!==1)throw new Error('Expected PCM WAV');rate=bytes.readUInt32LE(begin+8);}
    if(tag==='data')size=n;offset=begin+n+(n%2);}
  if(!rate||!size||size/rate>180)throw new Error('Invalid WAV duration');
  return Math.ceil(size/rate*1000);
}
export async function runInference(job:Job,config:NonNullable<ReturnType<typeof workerConfig>>,attachments:Attachment[]=[]):Promise<InferenceResult> {
  const response=await fetch(config.url+'/infer',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},
    body:JSON.stringify({job_id:job.id,modality:job.modality,model:job.model,input:job.input,attachments}),
    signal:AbortSignal.timeout(10*60*1000)
  });
  if(response.status===429)throw new WorkerBusy();
  if(!response.ok) throw new Error('Worker rejected request');
  const reader=response.body?.getReader();
  if(!reader) throw new Error('Missing worker response');
  let size=0; const chunks:Buffer[]=[];
  try{
    for(;;){const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>MAX_BYTES)throw new Error('Worker response too large');chunks.push(Buffer.from(value));}
  }finally{await reader.cancel().catch(()=>undefined);}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(job.input.operation==='stt'){
    if(typeof data.transcript?.text!=='string'||data.transcript.text.length>200000||!Array.isArray(data.transcript.segments)||data.transcript.segments.length>10000)throw new Error('Invalid transcript');
    const segments=data.transcript.segments.map((x:unknown)=>{if(!x||typeof x!=='object')throw new Error('Invalid segment');const s=x as Record<string,unknown>;if(typeof s.text!=='string'||s.text.length>10000)throw new Error('Invalid segment');return {text:s.text,start:typeof s.start==='number'&&Number.isFinite(s.start)?s.start:null,end:typeof s.end==='number'&&Number.isFinite(s.end)?s.end:null};});
    return {transcript:{text:data.transcript.text,segments}};
  }
  if(job.modality==='video'){
    if(typeof data.mp4_base64!=='string'||!/^[A-Za-z0-9+/=]+$/.test(data.mp4_base64)||Buffer.from(data.mp4_base64,'base64').toString('ascii',4,8)!=='ftyp'||!Number.isSafeInteger(data.video_ms)||data.video_ms<=0||data.video_ms>180000)throw new Error('Invalid video payload');
    return {mp4_base64:data.mp4_base64,video_ms:data.video_ms};
  }
  if(job.modality==='audio'){
    if(typeof data.wav_base64!=='string'||!/^[A-Za-z0-9+/=]+$/.test(data.wav_base64))throw new Error('Invalid audio payload');
    return {wav_base64:data.wav_base64,audio_ms:wavDuration(Buffer.from(data.wav_base64,'base64'))};
  }
  if(job.modality!=='image')throw new Error('Unknown modality');
  if(typeof data.png_base64!=='string'||!/^[A-Za-z0-9+/=]+$/.test(data.png_base64))throw new Error('Invalid image payload');
  const png=Buffer.from(data.png_base64,'base64');
  if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Invalid PNG');
  let thumbnail:string|undefined;
  if(typeof data.thumbnail_base64==='string'&&data.thumbnail_base64.length<=350000&&/^[A-Za-z0-9+/=]+$/.test(data.thumbnail_base64)){const b=Buffer.from(data.thumbnail_base64,'base64');if(b.length<=256*1024&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP')thumbnail=data.thumbnail_base64;}
  return {png_base64:data.png_base64,...(thumbnail?{thumbnail_base64:thumbnail}:{})};
}
export async function dispatchOne(pool:Pool,config:NonNullable<ReturnType<typeof workerConfig>>) {
  const job=(await pool.query<Job>(`UPDATE generation_jobs SET status='running',started_at=now(),progress_events=jsonb_build_array(jsonb_build_object('at',now(),'state',jsonb_build_object('stage','running')))
        WHERE id=(SELECT id FROM generation_jobs WHERE status='queued' ORDER BY queue_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING id,account_id,modality,model,input`)).rows[0];
  if(!job)return false;
  const start=performance.now();
  let result:Awaited<ReturnType<typeof runInference>>|null=null;
  let polling=false;let cancelledSent=false;
  const poll=setInterval(()=>{if(polling)return;polling=true;void (async()=>{try{
    const row=(await pool.query("SELECT cancel_requested_at FROM generation_jobs WHERE id=$1 AND status='running'",[job.id])).rows[0];if(!row)return;
    const headers={Authorization:'Bearer '+config.token};
    if(row.cancel_requested_at){if(!cancelledSent){const r=await fetch(config.url+'/jobs/'+job.id+'/cancel',{method:'POST',headers,signal:AbortSignal.timeout(3000)});cancelledSent=r.ok;}}
    const response=await fetch(config.url+'/jobs/'+job.id,{headers,signal:AbortSignal.timeout(3000)});if(response.ok){const p=await response.json();if(typeof p.stage==='string'&&['preparing','running','denoising','speech','saving'].includes(p.stage)){const progress={stage:p.stage,...(Number.isInteger(p.step)&&Number.isInteger(p.total)&&p.step>=0&&p.total>0&&p.step<=p.total&&p.total<=1000?{step:p.step,total:p.total}:{})};await pool.query("UPDATE generation_jobs SET progress=$2,progress_events=CASE WHEN progress IS DISTINCT FROM $2::jsonb AND jsonb_array_length(progress_events)<220 THEN progress_events||jsonb_build_array(jsonb_build_object('at',now(),'state',$2::jsonb)) ELSE progress_events END WHERE id=$1 AND status='running'",[job.id,JSON.stringify(progress)]);}}
  }catch{}finally{polling=false;}})();},2000);poll.unref();
  try{
    const ids=[...new Set([...(Array.isArray(job.input.referenceIds)?job.input.referenceIds:[]),job.input.sourceId,job.input.soundtrackId].filter((x):x is string=>typeof x==='string'))];
    const attachments:Attachment[]=[];let total=0;
    for(const id of ids){const row=(await pool.query('SELECT mime,content FROM studio_assets WHERE id=$1 AND account_id=$2 AND deleted_at IS NULL',[id,job.account_id])).rows[0];if(!row)throw new Error('Missing reference asset');total+=row.content.length;if(total>40*1024*1024)throw new Error('References exceed 40 MiB');attachments.push({id,mime:row.mime,base64:row.content.toString('base64')});}
    result=await runInference(job,config,attachments);
  }catch(e){if(e instanceof WorkerBusy){await pool.query("UPDATE generation_jobs SET status=CASE WHEN cancel_requested_at IS NULL THEN 'queued' ELSE 'cancelled' END,started_at=NULL,finished_at=CASE WHEN cancel_requested_at IS NULL THEN NULL ELSE now() END WHERE id=$1 AND status='running'",[job.id]);return false;}console.error('Inference failed',job.id);}finally{clearInterval(poll);}
  const elapsed=Math.round(performance.now()-start);
  const pixels=result&&job.modality==='image'?Number(job.input.width)*Number(job.input.height)*Number(job.input.steps):0;
  const audioMs=result&&'audio_ms' in result?result.audio_ms:0;
  const videoMs=result&&'video_ms' in result?result.video_ms:0;
  await pool.query(`WITH completed AS (
    UPDATE generation_jobs SET status=CASE WHEN cancel_requested_at IS NOT NULL THEN 'cancelled' ELSE $2 END,result=CASE WHEN cancel_requested_at IS NOT NULL THEN NULL ELSE $3::jsonb END,error=CASE WHEN cancel_requested_at IS NOT NULL THEN NULL ELSE $4 END,finished_at=now(),compute_ms=$5,progress_events=progress_events||jsonb_build_array(jsonb_build_object('at',now(),'state',jsonb_build_object('stage',CASE WHEN cancel_requested_at IS NOT NULL THEN 'cancelled' ELSE $2 END)))
    WHERE id=$1 AND status='running' RETURNING *
  ), auto_media AS (
    INSERT INTO studio_assets(account_id,name,mime,content,source_job_id,sensitive,auto_generated)
    SELECT account_id,id::text||CASE WHEN modality='audio' THEN '.wav' ELSE '.mp4' END,CASE WHEN modality='audio' THEN 'audio/wav' ELSE 'video/mp4' END,decode(COALESCE(result->>'wav_base64',result->>'mp4_base64'),'base64'),id,sensitive,true FROM completed WHERE status='succeeded' AND modality IN ('audio','video') AND COALESCE(result->>'wav_base64',result->>'mp4_base64') IS NOT NULL
    ON CONFLICT DO NOTHING RETURNING id
  ) INSERT INTO inference_usage(job_id,account_id,modality,model,outcome,elapsed_ms,output_count,pixel_steps,audio_ms,video_ms)
  SELECT id,account_id,modality,model,status,compute_ms,CASE WHEN status='cancelled' THEN 0 ELSE $6::int END,CASE WHEN status='cancelled' THEN 0 ELSE $7::bigint END,CASE WHEN status='cancelled' THEN 0 ELSE $8::bigint END,CASE WHEN status='cancelled' THEN 0 ELSE $9::bigint END FROM completed`,
    [job.id,result?'succeeded':'failed',result?JSON.stringify(result):null,result?null:'Inference failed',elapsed,result?1:0,pixels,audioMs,videoMs]);
  return true;
}
async function main(){
  const config=workerConfig(); if(!config)throw new Error('Configure INFERENCE_WORKER_URL before starting job runner');
  const pool=new Pool({connectionString:required('DATABASE_URL'),max:2});
  let stopped=false;
  process.once('SIGTERM',()=>{stopped=true;});
  process.once('SIGINT',()=>{stopped=true;});
  try{
    while(!stopped){
      // Stale leases are recorded as failed (not blindly retried).
      await pool.query(`WITH expired AS (
        UPDATE generation_jobs SET status='failed',error='Worker lease expired',finished_at=now(),
          compute_ms=GREATEST(0,(EXTRACT(EPOCH FROM now()-started_at)*1000)::bigint)
        WHERE status='running' AND started_at<now()-interval '15 minutes'
        RETURNING *
      ) INSERT INTO inference_usage(job_id,account_id,modality,model,outcome,elapsed_ms,output_count,pixel_steps)
      SELECT id,account_id,modality,model,'lease_expired',compute_ms,0,0 FROM expired ON CONFLICT DO NOTHING`);
      const delivered=await dispatchNotification(pool);
      if(!await dispatchOne(pool,config)&&!delivered)await sleep(1000);
    }
  }finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error('Job runner stopped unexpectedly');process.exitCode=1;});
