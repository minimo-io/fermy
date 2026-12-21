import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { required, workerConfig } from '../config';
const MAX_BYTES=8*1024*1024;
type Job={id:string;account_id:string;modality:string;model:string;input:Record<string,unknown>};
type InferenceResult={png_base64:string}|{wav_base64:string;audio_ms:number};
export function wavDuration(bytes:Buffer){
  if(bytes.length<44||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WAVE'||bytes.readUInt32LE(4)!==bytes.length-8)throw new Error('Invalid WAV');
  let rate=0,size=0;
  for(let offset=12;offset+8<=bytes.length;){const tag=bytes.toString('ascii',offset,offset+4),n=bytes.readUInt32LE(offset+4),begin=offset+8;if(begin+n>bytes.length)throw new Error('Invalid WAV chunk');
    if(tag==='fmt '){if(n<16||bytes.readUInt16LE(begin)!==1)throw new Error('Expected PCM WAV');rate=bytes.readUInt32LE(begin+8);}
    if(tag==='data')size=n;offset=begin+n+(n%2);}
  if(!rate||!size||size/rate>180)throw new Error('Invalid WAV duration');
  return Math.ceil(size/rate*1000);
}
export async function runInference(job:Job,config:NonNullable<ReturnType<typeof workerConfig>>):Promise<InferenceResult> {
  const response=await fetch(config.url+'/infer',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},
    body:JSON.stringify({job_id:job.id,modality:job.modality,model:job.model,input:job.input}),
    signal:AbortSignal.timeout(10*60*1000)
  });
  if(!response.ok) throw new Error('Worker rejected request');
  const reader=response.body?.getReader();
  if(!reader) throw new Error('Missing worker response');
  let size=0; const chunks:Buffer[]=[];
  try{
    for(;;){const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>MAX_BYTES)throw new Error('Worker response too large');chunks.push(Buffer.from(value));}
  }finally{await reader.cancel().catch(()=>undefined);}
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(job.modality==='audio'){
    if(typeof data.wav_base64!=='string'||!/^[A-Za-z0-9+/=]+$/.test(data.wav_base64))throw new Error('Invalid audio payload');
    return {wav_base64:data.wav_base64,audio_ms:wavDuration(Buffer.from(data.wav_base64,'base64'))};
  }
  if(job.modality!=='image')throw new Error('Unknown modality');
  if(typeof data.png_base64!=='string'||!/^[A-Za-z0-9+/=]+$/.test(data.png_base64))throw new Error('Invalid image payload');
  const png=Buffer.from(data.png_base64,'base64');
  if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Invalid PNG');
  return {png_base64:data.png_base64};
}
export async function dispatchOne(pool:Pool,config:NonNullable<ReturnType<typeof workerConfig>>) {
  const job=(await pool.query<Job>(`UPDATE generation_jobs SET status='running',started_at=now()
        WHERE id=(SELECT id FROM generation_jobs WHERE status='queued' ORDER BY queue_at,id FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING id,account_id,modality,model,input`)).rows[0];
  if(!job)return false;
  const start=performance.now();
  let result:Awaited<ReturnType<typeof runInference>>|null=null;
  try{result=await runInference(job,config);}catch{console.error('Inference failed',job.id);}
  const elapsed=Math.round(performance.now()-start);
  const pixels=result&&job.modality==='image'?Number(job.input.width)*Number(job.input.height)*Number(job.input.steps):0;
  const audioMs=result&&'audio_ms' in result?result.audio_ms:0;
  await pool.query(`WITH completed AS (
    UPDATE generation_jobs SET status=$2,result=$3,error=$4,finished_at=now(),compute_ms=$5
    WHERE id=$1 AND status='running' RETURNING *
  ) INSERT INTO inference_usage(job_id,account_id,modality,model,outcome,elapsed_ms,output_count,pixel_steps,audio_ms)
  SELECT id,account_id,modality,model,status,compute_ms,$6,$7,$8 FROM completed`,
    [job.id,result?'succeeded':'failed',result?JSON.stringify(result):null,result?null:'Inference failed',elapsed,result?1:0,pixels,audioMs]);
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
      if(!await dispatchOne(pool,config))await sleep(1000);
    }
  }finally{await pool.end();}
}
if(require.main===module)main().catch(()=>{console.error('Job runner stopped unexpectedly');process.exitCode=1;});
