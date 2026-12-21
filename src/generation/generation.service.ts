import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException, HttpException } from '@nestjs/common';
import { Db } from '../db/db.module';
import { workerConfig } from '../config';
import { digest } from '../auth/crypto';
import { ImageInput } from './generation.dto';

export const models = () => [{id:'flux-2',modality:'image',available:!!workerConfig(),capabilities:['text-to-image'],defaults:{width:768,height:768,steps:4}}];
@Injectable()
export class GenerationService {
  constructor(private readonly db: Db) {}
  async submit(owner:string, requestId:string|undefined, model:string, body:ImageInput, key?:string) {
    if(!models().some(m=>m.id===model)) throw new NotFoundException('Unknown model');
    if(!workerConfig()) throw new ServiceUnavailableException('Inference worker not configured');
    if(!body.prompt.trim()) throw new BadRequestException('Prompt cannot be blank');
    if(key && !/^[A-Za-z0-9_-]{1,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    const input={prompt:body.prompt.trim(),width:body.width??768,height:body.height??768,steps:body.steps??4,seed:body.seed??null};
    const hash=digest(JSON.stringify(input));
    const conn=await this.db.connect();
    try {
      await conn.query('BEGIN');
      // Bound global queue admission and per-account limits in one transaction.
      await conn.query('SELECT pg_advisory_xact_lock(6912031)');
      let job=key ? (await conn.query('SELECT id,status,modality,model,input_hash FROM generation_jobs WHERE account_id=$1 AND idempotency_key=$2',[owner,key])).rows[0] : undefined;
      if(job) {
        if(job.model!==model||job.input_hash!==hash) throw new ConflictException('Idempotency key already used with different input');
        await conn.query('COMMIT');
        delete job.input_hash;
        return job;
      }
      const stats=(await conn.query("SELECT count(*) FILTER(WHERE status IN ('queued','running'))::int AS pending, count(*) FILTER(WHERE account_id=$1 AND status IN ('queued','running'))::int AS owned_pending, count(*) FILTER(WHERE account_id=$1 AND created_at>now()-interval '1 day')::int AS daily FROM generation_jobs",[owner])).rows[0];
      if(stats.pending>=100 || stats.owned_pending>=3 || stats.daily>=20) throw new HttpException('Free-tier generation limit reached',429);
      job=(await conn.query("INSERT INTO generation_jobs(account_id,request_id,modality,model,input,idempotency_key,input_hash) VALUES($1,$2,'image',$3,$4,$5,$6) RETURNING id,status,modality,model",[owner,requestId??null,model,JSON.stringify(input),key??null,hash])).rows[0];
      await conn.query('COMMIT');
      return job;
    } catch(e) { await conn.query('ROLLBACK'); throw e; } finally { conn.release(); }
  }
  async status(owner:string,id:string) {
    const row=(await this.db.query('SELECT id,status,modality,model,error,created_at,started_at,finished_at,(result IS NOT NULL) AS has_output FROM generation_jobs WHERE account_id=$1 AND id=$2',[owner,id])).rows[0];
    if(!row) throw new NotFoundException('Job not found');
    return {...row,output:row.has_output?'/v1/generation/jobs/'+id+'/output':null};
  }
  async output(owner:string,id:string) {
    const row=(await this.db.query("SELECT result FROM generation_jobs WHERE account_id=$1 AND id=$2 AND status='succeeded'",[owner,id])).rows[0];
    if(!row?.result?.png_base64) throw new NotFoundException('Output not found');
    return Buffer.from(row.result.png_base64,'base64');
  }
  async history(owner:string) {
    return (await this.db.query("SELECT id,status,modality,model,input,error,created_at,queue_at,started_at,finished_at,(result IS NOT NULL) AS has_output FROM generation_jobs WHERE account_id=$1 AND dismissed_at IS NULL AND deleted_at IS NULL ORDER BY CASE WHEN status='running' THEN 0 WHEN status='queued' THEN 1 ELSE 2 END, CASE WHEN status='queued' THEN queue_at END ASC, created_at DESC LIMIT 50",[owner])).rows;
  }
}
