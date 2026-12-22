import { ImageDraft } from './generation.dto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Db } from '../db/db.module';
import { GenerationService, models } from './generation.service';
import { GalleryUpdate, PromptInput, RetryInput, QueueOrder } from './studio.dto';
@Injectable()
export class StudioService {
  constructor(private readonly db:Db,private readonly generation:GenerationService){}
  async draft(owner:string){
    const row=(await this.db.query('SELECT draft FROM studio_image_drafts WHERE account_id=$1',[owner])).rows[0];
    if(!row)return null;
    if(row.draft.referenceIds?.length){const safe=await this.db.query('SELECT id FROM studio_assets WHERE account_id=$1 AND id=ANY($2::uuid[]) AND NOT sensitive AND deleted_at IS NULL',[owner,row.draft.referenceIds]);if(safe.rowCount!==row.draft.referenceIds.length)return null;}
    return row.draft;
  }
  async saveDraft(owner:string,body:ImageDraft){
    if(!models().some(m=>m.id===body.model&&m.modality==='image'))throw new BadRequestException('Unknown image model');
    if(body.referenceIds?.length){const safe=await this.db.query('SELECT id FROM studio_assets WHERE account_id=$1 AND id=ANY($2::uuid[]) AND NOT sensitive AND deleted_at IS NULL',[owner,body.referenceIds]);if(safe.rowCount!==body.referenceIds.length)throw new BadRequestException('Draft references unavailable');}
    await this.db.query('INSERT INTO studio_image_drafts(account_id,draft) VALUES($1,$2) ON CONFLICT(account_id) DO UPDATE SET draft=excluded.draft',[owner,JSON.stringify(body)]);return {saved:true};
  }
  async deleteDraft(owner:string){await this.db.query('DELETE FROM studio_image_drafts WHERE account_id=$1',[owner]);return {deleted:true};}
  async references(owner:string,id:string){const row=(await this.db.query("SELECT input FROM generation_jobs WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL",[owner,id])).rows[0];if(!row)throw new NotFoundException('Job not found');return [...(row.input.referenceIds??[]),row.input.sourceId,row.input.soundtrackId].filter(Boolean);}
  async referenceDetails(owner:string,id:string){
    const ids=await this.references(owner,id);
    const rows=(await this.db.query('SELECT id,source_job_id,deleted_at FROM studio_assets WHERE account_id=$1 AND id=ANY($2::uuid[])',[owner,ids])).rows;
    return ids.map((asset:string,index:number)=>{const row=rows.find(r=>r.id===asset),available=!!row&&!row.deleted_at;return {asset,index,available,sourceJobId:row?.source_job_id??null,url:available?'/v1/generation/jobs/'+id+'/references/'+index:null};});
  }
  async related(owner:string,id:string,unlocked=false){
    const exists=await this.db.query("SELECT 1 FROM generation_jobs WHERE id=$1 AND account_id=$2 AND deleted_at IS NULL",[id,owner]);if(!exists.rowCount)throw new NotFoundException('Image not found');
    return (await this.db.query("SELECT DISTINCT j.id,j.model,j.created_at,j.sensitive FROM generation_jobs j JOIN studio_assets a ON a.account_id=j.account_id AND a.source_job_id=$2 AND j.input->'referenceIds' ? a.id::text WHERE j.account_id=$1 AND j.status='succeeded' AND j.modality='image' AND j.deleted_at IS NULL AND ($3 OR NOT j.sensitive) ORDER BY j.created_at DESC LIMIT 100",[owner,id,unlocked])).rows;
  }
  async gallery(owner:string,unlocked=false){
    return (await this.db.query("SELECT id,model,modality,CASE WHEN sensitive AND NOT $2 THEN '{}'::jsonb ELSE input END AS input,created_at,finished_at,compute_ms,favorite,tags,collection,featured,sensitive,download_count FROM generation_jobs WHERE account_id=$1 AND status='succeeded' AND result IS NOT NULL AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1000",[owner,unlocked])).rows;
  }
  async updateGallery(owner:string,id:string,body:GalleryUpdate){
    const row=(await this.db.query("UPDATE generation_jobs SET favorite=COALESCE($3,favorite),tags=COALESCE($4,tags),collection=COALESCE($5,collection),featured=COALESCE($6,featured),sensitive=COALESCE($7,sensitive) WHERE account_id=$1 AND id=$2 AND status='succeeded' AND deleted_at IS NULL RETURNING id,favorite,tags,collection,featured,sensitive",[owner,id,body.favorite??null,body.tags==null?null:[...new Set(body.tags.map(t=>t.trim()).filter(Boolean))],body.collection?.trim()??null,body.featured??null,body.sensitive??null])).rows[0];
    if(!row)throw new NotFoundException('Image not found');if(body.sensitive===true)await this.db.query('UPDATE studio_assets SET sensitive=true WHERE account_id=$1 AND source_job_id=$2',[owner,id]);return row;
  }
  async removeGallery(owner:string,id:string){
    const row=(await this.db.query("UPDATE generation_jobs SET result=NULL,deleted_at=now() WHERE account_id=$1 AND id=$2 AND status='succeeded' AND deleted_at IS NULL AND NOT favorite RETURNING id",[owner,id])).rows[0];
    if(!row){const found=(await this.db.query("SELECT favorite FROM generation_jobs WHERE account_id=$1 AND id=$2 AND status='succeeded' AND deleted_at IS NULL",[owner,id])).rows[0];if(found?.favorite)throw new ConflictException('Unfavorite before deleting');throw new NotFoundException('Image not found');}
    return row;
  }
  async bulkDelete(owner:string,ids:string[],includeFavorites=false){const r=await this.db.query("UPDATE generation_jobs SET result=NULL,deleted_at=now() WHERE account_id=$1 AND id=ANY($2::uuid[]) AND status='succeeded' AND deleted_at IS NULL AND ($3 OR NOT favorite) RETURNING id",[owner,ids,includeFavorites]);return {deleted:r.rows.map(x=>x.id),skipped:ids.length-r.rows.length};}
  async cancel(owner:string,id:string){
    const row=(await this.db.query("UPDATE generation_jobs SET status='cancelled',finished_at=now() WHERE account_id=$1 AND id=$2 AND status='queued' RETURNING id,status",[owner,id])).rows[0];
    if(row)return row;const active=(await this.db.query("UPDATE generation_jobs SET cancel_requested_at=COALESCE(cancel_requested_at,now()) WHERE account_id=$1 AND id=$2 AND status='running' RETURNING id,status,cancel_requested_at",[owner,id])).rows[0];if(active)return active;await this.generation.status(owner,id);throw new ConflictException('Job is no longer active');
  }
  async reorder(owner:string,body:QueueOrder){
    const conn=await this.db.connect();try{
      await conn.query('BEGIN');
      // Serialize with admission, and lock waiting jobs against concurrent dispatch.
      await conn.query('SELECT pg_advisory_xact_lock(6912031)');
      const queued=(await conn.query("SELECT id,queue_at::text AS slot FROM generation_jobs WHERE account_id=$1 AND status='queued' ORDER BY queue_at,id FOR UPDATE",[owner])).rows;
      if(queued.length!==body.ids.length||body.ids.some(id=>!queued.some(row=>row.id===id)))throw new ConflictException('Queue changed; refresh before reordering');
      // Reuse only this account’s existing time slots: no jumping other accounts in the shared queue.
      for(let i=0;i<body.ids.length;i++)await conn.query('UPDATE generation_jobs SET queue_at=$3::timestamptz WHERE account_id=$1 AND id=$2',[owner,body.ids[i],queued[i].slot]);
      await conn.query('COMMIT');return {ids:body.ids};
    }catch(e){await conn.query('ROLLBACK');throw e;}finally{conn.release();}
  }
  async retry(owner:string,requestId:string|undefined,id:string,body:RetryInput,key?:string){
    const row=(await this.db.query("SELECT modality,model,input,status,collection FROM generation_jobs WHERE account_id=$1 AND id=$2 AND deleted_at IS NULL",[owner,id])).rows[0];
    if(!row)throw new NotFoundException('Job not found');
    if(!['failed','cancelled'].includes(row.status))throw new ConflictException('Only failed or cancelled jobs can be retried');
    if(row.modality!=='image'){if(body.lite)throw new BadRequestException('Lite retry is only supported for images');return row.model==='macos-speech'?this.generation.submitSpeech(owner,requestId,row.model,row.input,key):this.generation.submitMedia(owner,requestId,row.modality,row.model,row.input,key);}
    const input={...row.input,collection:row.collection};if(body.lite){input.width=Math.max(256,Math.floor(input.width/32)*16);input.height=Math.max(256,Math.floor(input.height/32)*16);input.steps=Math.min(input.steps,4);if(models().find(m=>m.id===row.model)?.capabilities.includes('offload'))input.offload=true;}
    return this.generation.submit(owner,requestId,row.model,input,key);
  }
  async dismiss(owner:string,id:string){
    const row=(await this.db.query("UPDATE generation_jobs SET dismissed_at=now() WHERE account_id=$1 AND id=$2 AND status IN ('failed','cancelled') RETURNING id",[owner,id])).rows[0];
    if(!row){await this.generation.status(owner,id);throw new ConflictException('Only failed or cancelled jobs can be dismissed');}return row;
  }
  async prompts(owner:string){return (await this.db.query('SELECT id,title,prompt,created_at FROM studio_prompts WHERE account_id=$1 ORDER BY created_at DESC LIMIT 200',[owner])).rows;}
  async savePrompt(owner:string,body:PromptInput){
    if(!body.title.trim()||!body.prompt.trim())throw new BadRequestException('Title and prompt cannot be blank');
    const conn=await this.db.connect();try{await conn.query('BEGIN');await conn.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);const count=(await conn.query('SELECT count(*)::int AS n FROM studio_prompts WHERE account_id=$1',[owner])).rows[0].n;if(count>=200)throw new ConflictException('Prompt vault is full');const row=(await conn.query('INSERT INTO studio_prompts(account_id,title,prompt) VALUES($1,$2,$3) RETURNING id,title,prompt,created_at',[owner,body.title.trim(),body.prompt.trim()])).rows[0];await conn.query('COMMIT');return row;}catch(e){await conn.query('ROLLBACK');throw e;}finally{conn.release();}
  }
  async updatePrompt(owner:string,id:string,body:PromptInput){
    if(!body.title.trim()||!body.prompt.trim())throw new BadRequestException('Title and prompt cannot be blank');
    const row=(await this.db.query('UPDATE studio_prompts SET title=$3,prompt=$4 WHERE account_id=$1 AND id=$2 RETURNING id,title,prompt,created_at',[owner,id,body.title.trim(),body.prompt.trim()])).rows[0];
    if(!row)throw new NotFoundException('Prompt not found');return row;
  }
  async deletePrompt(owner:string,id:string){const row=(await this.db.query('DELETE FROM studio_prompts WHERE account_id=$1 AND id=$2 RETURNING id',[owner,id])).rows[0];if(!row)throw new NotFoundException('Prompt not found');return row;}
  async statistics(owner:string){return (await this.db.query("SELECT modality,model,status,count(*)::int AS count,COALESCE(round(avg(compute_ms))::int,0) AS average_ms FROM generation_jobs WHERE account_id=$1 GROUP BY modality,model,status ORDER BY modality,model,status",[owner])).rows;}
}
