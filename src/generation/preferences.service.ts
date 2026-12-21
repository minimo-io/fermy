import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Db } from '../db/db.module';
import { AuthService, LabRequest, SESSION_COOKIE } from '../auth/auth.module';
import { digest } from '../auth/crypto';
import { models } from './generation.service';
import { PreferencesInput } from './studio.dto';
@Injectable()
export class PreferencesService{
  constructor(private readonly db:Db,private readonly auth:AuthService){}
  private credential(req:LabRequest){return req.principal!.key_id?'key:'+req.principal!.key_id:'session:'+digest(req.cookies[SESSION_COOKIE]??'');}
  async read(owner:string){return (await this.db.query('SELECT hidden_models,theme,notifications FROM studio_preferences WHERE account_id=$1',[owner])).rows[0]??{hidden_models:[],theme:'system',notifications:false};}
  async update(owner:string,body:PreferencesInput){if(body.hiddenModels?.some(id=>!models().some(m=>m.id===id)))throw new BadRequestException('Unknown model');const row=(await this.db.query("INSERT INTO studio_preferences(account_id,hidden_models,theme,notifications) VALUES($1,COALESCE($2::text[],'{}'::text[]),COALESCE($3,'system'),COALESCE($4,false)) ON CONFLICT(account_id) DO UPDATE SET hidden_models=COALESCE($2::text[],studio_preferences.hidden_models),theme=COALESCE($3,studio_preferences.theme),notifications=COALESCE($4,studio_preferences.notifications) RETURNING hidden_models,theme,notifications",[owner,body.hiddenModels??null,body.theme??null,body.notifications??null])).rows[0];return row;}
  async unlocked(req:LabRequest){return !!(await this.db.query('SELECT 1 FROM studio_reveals WHERE account_id=$1 AND credential=$2 AND expires_at>now()',[req.principal!.id,this.credential(req)])).rowCount;}
  async unlock(req:LabRequest,password:string){await this.auth.login(req.principal!.email,password);const owner=req.principal!.id;await this.db.query("INSERT INTO studio_reveals(account_id,credential,expires_at) VALUES($1,$2,now()+interval '15 minutes') ON CONFLICT(account_id,credential) DO UPDATE SET expires_at=excluded.expires_at",[owner,this.credential(req)]);return {unlocked:true};}
  async lock(req:LabRequest){await this.db.query('DELETE FROM studio_reveals WHERE account_id=$1 AND credential=$2',[req.principal!.id,this.credential(req)]);return {unlocked:false};}
  async assertJob(req:LabRequest,id:string,checkReferences=false){const row=(await this.db.query('SELECT sensitive,input FROM generation_jobs WHERE account_id=$1 AND id=$2',[req.principal!.id,id])).rows[0];if(row?.sensitive&&!await this.unlocked(req))throw new ForbiddenException('Unlock sensitive media first');if(checkReferences&&row){for(const ref of [...(row.input.referenceIds??[]),row.input.sourceId,row.input.soundtrackId].filter(Boolean))await this.assertAsset(req,ref);}}
  async assertAsset(req:LabRequest,id:string){const row=(await this.db.query('SELECT sensitive FROM studio_assets WHERE account_id=$1 AND id=$2',[req.principal!.id,id])).rows[0];if(row?.sensitive&&!await this.unlocked(req))throw new ForbiddenException('Unlock sensitive media first');}
}
