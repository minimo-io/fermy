import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Db } from '../db/db.module';
import { AssetInput } from './media.dto';
const MAX_ASSET=20*1024*1024,MAX_STORAGE=100*1024*1024;
export const assetSignature=(mime:string,b:Buffer)=>{
  const ascii=(start:number,end:number)=>b.toString('ascii',start,end);
  if(mime==='image/png')return b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(mime==='image/jpeg')return b[0]===255&&b[1]===216&&b[2]===255;
  if(mime==='image/webp')return ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP';
  if(mime==='audio/wav')return ascii(0,4)==='RIFF'&&ascii(8,12)==='WAVE';
  if(mime==='audio/flac')return ascii(0,4)==='fLaC';
  if(mime==='audio/mpeg')return ascii(0,3)==='ID3'||(b[0]===255&&((b[1]??0)&224)===224);
  if(mime==='audio/mp4'||mime==='video/mp4')return ascii(4,8)==='ftyp';
  if(mime==='video/webm')return b.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
  return false;
};
@Injectable()
export class MediaService {
  constructor(private readonly db:Db){}
  async list(owner:string,unlocked=false){return (await this.db.query("SELECT id,CASE WHEN sensitive AND NOT $2 THEN 'Sensitive asset' ELSE name END AS name,mime,octet_length(content) AS bytes,created_at,source_job_id,sensitive,favorite,auto_generated FROM studio_assets WHERE account_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC",[owner,unlocked])).rows;}
  async get(owner:string,id:string){const a=(await this.db.query('SELECT content,mime FROM studio_assets WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,id])).rows[0];if(!a)throw new NotFoundException('Asset not found');return a;}
  async upload(owner:string,body:AssetInput){
    if(!/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64)||body.base64.length%4!==0)throw new BadRequestException('Invalid base64');
    return this.persist(owner,body.name,body.mime,Buffer.from(body.base64,'base64'));
  }
  async fromJob(owner:string,id:string){
    const row=(await this.db.query("SELECT modality,result,sensitive FROM generation_jobs WHERE account_id=$1 AND id=$2 AND status='succeeded' AND deleted_at IS NULL",[owner,id])).rows[0];
    const mime=row?.result?.png_base64?'image/png':row?.result?.wav_base64?'audio/wav':row?.result?.mp4_base64?'video/mp4':null;
    if(!mime)throw new NotFoundException('Media output not found');
    const b64=row.result.png_base64??row.result.wav_base64??row.result.mp4_base64;
    return this.persist(owner,id+'.'+(mime==='image/png'?'png':mime==='audio/wav'?'wav':'mp4'),mime,Buffer.from(b64,'base64'),id,row.sensitive);
  }
  private async persist(owner:string,name:string,mime:string,content:Buffer,job?:string,sensitive=false){
    if(!name.trim()||/[\x00-\x1f\x7f]/.test(name)||!content.length||content.length>MAX_ASSET||!assetSignature(mime,content))throw new BadRequestException('Invalid media file or exceeds 20 MiB');
    const c=await this.db.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);if(job){const existing=(await c.query('SELECT id,name,mime,octet_length(content) AS bytes,created_at,source_job_id,sensitive,auto_generated FROM studio_assets WHERE account_id=$1 AND source_job_id=$2 AND deleted_at IS NULL ORDER BY created_at LIMIT 1',[owner,job])).rows[0];if(existing){await c.query('COMMIT');return existing;}}const usage=(await c.query('SELECT count(*)::int AS count,COALESCE(sum(octet_length(content)),0)::bigint AS bytes FROM studio_assets WHERE account_id=$1 AND deleted_at IS NULL AND NOT auto_generated',[owner])).rows[0];if(usage.count>=200||Number(usage.bytes)+content.length>MAX_STORAGE)throw new ConflictException('Asset library storage limit reached');
    const row=(await c.query('INSERT INTO studio_assets(account_id,name,mime,content,source_job_id,sensitive) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,mime,octet_length(content) AS bytes,created_at,source_job_id,sensitive',[owner,name.trim(),mime,content,job??null,sensitive])).rows[0];await c.query('COMMIT');return row;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }
  async favorite(owner:string,id:string,value:boolean){const row=(await this.db.query("UPDATE studio_assets SET favorite=$3 WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id,favorite",[owner,id,value])).rows[0];if(!row)throw new NotFoundException('Asset not found');return row;}
  async remove(owner:string,id:string){const c=await this.db.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);const used=await c.query("SELECT id FROM generation_jobs WHERE account_id=$1 AND status IN ('queued','running') AND (input->>'sourceId'=$2 OR input->>'soundtrackId'=$2 OR input->'referenceIds' ? $2)",[owner,id]);if(used.rowCount)throw new ConflictException('Asset is in use by an active job');const row=(await c.query("UPDATE studio_assets SET deleted_at=now(),content=''::bytea,name='Deleted asset' WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL AND NOT favorite RETURNING id",[owner,id])).rows[0];if(!row){const found=(await c.query('SELECT favorite FROM studio_assets WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,id])).rows[0];if(found?.favorite)throw new ConflictException('Unfavorite asset before deleting');throw new NotFoundException('Asset not found');}await c.query("DELETE FROM studio_assets a WHERE a.account_id=$1 AND a.id=$2 AND a.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM generation_jobs j WHERE j.account_id=$1 AND (j.input->>'sourceId'=$2::text OR j.input->>'soundtrackId'=$2::text OR j.input->'referenceIds' ? $2::text))",[owner,id]);await c.query('COMMIT');return row;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
}
