import { BadRequestException, Injectable } from '@nestjs/common';
import { Db } from '../db/db.module';
export type ReportQuery={endpoint?:string;account?:string;days?:string;page?:string};
@Injectable()
export class ReportsService{
  constructor(private readonly db:Db){}
  async report(query:ReportQuery){
    if(Object.values(query).some(v=>v!==undefined&&typeof v!=='string'))throw new BadRequestException('Invalid report filter');
    const endpoint=query.endpoint?.trim()||null;
    const account=query.account?.trim().toLowerCase()||null;
    if((endpoint?.length??0)>180||(account?.length??0)>254)throw new BadRequestException('Invalid report filter');
    const days=query.days??'30';
    if(!['7','30','90','all'].includes(days))throw new BadRequestException('Invalid report period');
    const page=Number(query.page??'1');
    if(!Number.isSafeInteger(page)||page<1||page>1000)throw new BadRequestException('Invalid page');
    const period=days==='all'?null:Number(days);
    const filters=[period,endpoint,account];
    const where=`WHERE ($1::int IS NULL OR r.started_at>now()-make_interval(days=>$1))
      AND ($2::text IS NULL OR r.endpoint=$2)
      AND ($3::text IS NULL OR a.email=$3)`;
    const endpoints=(await this.db.query(`SELECT r.method,r.endpoint,count(*)::int AS calls,count(*) FILTER (WHERE r.status>=400)::int AS errors,
      count(*) FILTER (WHERE r.status IS NULL)::int AS incomplete,round(avg(r.elapsed_ms)) AS avg_ms,
      round(percentile_cont(0.95) WITHIN GROUP (ORDER BY r.elapsed_ms)) AS p95_ms,count(DISTINCT r.account_id)::int AS users
      FROM api_requests r LEFT JOIN accounts a ON a.id=r.account_id ${where} GROUP BY r.method,r.endpoint ORDER BY calls DESC`,filters)).rows;
    const inference=(await this.db.query(`SELECT u.model,u.outcome,count(*)::int AS jobs,sum(u.elapsed_ms) AS compute_ms,
      sum(u.output_count) AS outputs,sum(u.pixel_steps) AS pixel_steps,sum(u.audio_ms) AS audio_ms,sum(u.video_ms) AS video_ms,sum(u.charge_micros) AS charge_micros
      FROM inference_usage u JOIN accounts a ON a.id=u.account_id
      WHERE ($1::int IS NULL OR u.created_at>now()-make_interval(days=>$1)) AND ($2::text IS NULL OR a.email=$2)
      GROUP BY u.model,u.outcome ORDER BY jobs DESC`,[period,account])).rows;
    const recent=(await this.db.query(`SELECT r.id,r.method,r.endpoint,r.status,r.auth_kind,r.elapsed_ms,r.started_at,a.email,k.prefix AS key_prefix
      FROM api_requests r LEFT JOIN accounts a ON a.id=r.account_id LEFT JOIN api_keys k ON k.id=r.key_id
      ${where} ORDER BY r.started_at DESC,r.id DESC LIMIT 101 OFFSET $4`,[...filters,(page-1)*100])).rows;
    const routeOptions=(await this.db.query('SELECT DISTINCT endpoint FROM api_requests ORDER BY endpoint LIMIT 500')).rows.map(r=>({endpoint:r.endpoint,selected:r.endpoint===endpoint}));
    const url=(p:number)=>'/admin?'+new URLSearchParams({days,endpoint:endpoint??'',account:account??'',page:String(p)});
    return {endpoints,inference,recent:recent.slice(0,100),routeOptions,account,days,
      periods:['7','30','90','all'].map(v=>({value:v,label:v==='all'?'All time':v+' days',selected:v===days})),
      page,previous:page>1?url(page-1):null,next:recent.length>100&&page<1000?url(page+1):null};
  }
}
