/* Offline operator utility for the upstream v9 SQLite image library. No source writes. */
import { DatabaseSync } from 'node:sqlite';
import { realpathSync, statSync, readFileSync } from 'node:fs';
import { resolve, relative, isAbsolute, basename } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {assetSignature}=require('../dist/src/generation/media.service.js');
const {Pool}=pg;
const args=process.argv.slice(2);
if(args.length<4||args.length>5||args.length===5&&args[4]!=='--apply')throw new Error('Usage: node scripts/import-studio.mjs <sqlite> <outputs> <owner-map.json> <source-namespace> [--apply]');
const [database,outputs,mapFile,namespace]=args;
if(!/^[A-Za-z0-9_-]{1,80}$/.test(namespace))throw new Error('Source namespace must be stable and alphanumeric');
const root=realpathSync(outputs),mapping=JSON.parse(readFileSync(mapFile,'utf8')),apply=args.includes('--apply');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const owner=(legacy)=>{if(!Object.hasOwn(mapping,legacy)||!uuid.test(mapping[legacy]))throw new Error('Every source user requires an explicit account UUID mapping');return mapping[legacy];};
const id=(kind,key)=>{const b=createHash('sha256').update(JSON.stringify([namespace,kind,key])).digest().subarray(0,16);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;const h=b.toString('hex');return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');};
function bytes(path,mime,hash){const file=realpathSync(resolve(root,path)),rel=relative(root,file);if(!rel||rel==='..'||rel.startsWith('../')||isAbsolute(rel))throw new Error('Media path outside source root');const size=statSync(file);if(!size.isFile()||size.size>20*1024*1024)throw new Error('Invalid or oversized media');const data=readFileSync(file);if(!assetSignature(mime,data)||hash&&createHash('sha256').update(data).digest('hex')!==hash)throw new Error('Media signature or checksum mismatch');return data;}
const sqlite=new DatabaseSync(database,{readOnly:true});
const query=(s)=>sqlite.prepare(s).all();
const report={mode:apply?'apply':'dry-run',images:0,assets:0,prompts:0,referenceLinks:0,hiddenModels:0,skippedReferences:0,alreadyImported:0};
let pool,conn;
const when=(value)=>new Date(Number(value)*1000);
const mapModel=(name)=>({qwen:'qwen-image','flux1-abliterated':'flux1','moss-image-nsfw':'moss-image','moss-image-nsfw-edit':'moss-image-edit'}[name]??name??'legacy');
try{
 const version=query('PRAGMA user_version')[0].user_version;
 if(version!==9)throw new Error('Expected upstream SQLite schema v9; upgrade the original using its own migration first');
 const users=query('SELECT id FROM users');for(const user of users)owner(user.id);
 const images=query('SELECT i.*,EXISTS(SELECT 1 FROM image_featured f WHERE f.user_id=i.user_id AND f.image_filename=i.filename) AS featured FROM images i');
 const assets=query("SELECT a.*,EXISTS(SELECT 1 FROM media_favorites f WHERE f.user_id=a.user_id AND f.media_type='asset' AND f.media_id=a.id) AS favorite FROM source_assets a WHERE a.deleted_at IS NULL");
 const prompts=query('SELECT * FROM prompt_ideas');
 const refs=query('SELECT * FROM image_sources ORDER BY output_filename,position');
 const hidden=query('SELECT * FROM hidden_models');
 if(!process.env.DATABASE_URL)throw new Error('Set DATABASE_URL to the destination database');
 pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});conn=await pool.connect();await conn.query('BEGIN');
 await conn.query('SELECT pg_advisory_xact_lock(6912032)');
 for(const account of new Set(users.map(u=>owner(u.id)))){const a=await conn.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[account]);if(!a.rowCount)throw new Error('Mapped Fermy account does not exist');}
 const imageMap=new Map(images.map(i=>[i.filename,i])),assetMap=new Map(assets.map(a=>[a.id,a]));
 const linkedAssets=new Map();
 for(const a of assets){const content=bytes(a.relative_path,a.mime_type,a.sha256);const r=await conn.query('INSERT INTO studio_assets(id,account_id,name,mime,content,created_at,favorite) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING RETURNING id',[id('asset',a.id),owner(a.user_id),basename(a.original_name).slice(0,150),a.mime_type,content,when(a.created_at),!!a.favorite]);report.assets+=r.rowCount;report.alreadyImported+=1-r.rowCount;}
 // Create all gallery jobs first; referenced generated images can then be materialized as private assets.
 for(const i of images){const content=bytes(i.filename,'image/png');const tags=JSON.parse(i.tags_json??'[]');const input={prompt:i.prompt??'',width:i.width??768,height:i.height??768,steps:i.steps??4,seed:i.seed??null,...(i.negative_prompt?{negativePrompt:i.negative_prompt}:{}),...(i.cfg!=null?{cfg:i.cfg}:{})};
 const r=await conn.query("INSERT INTO generation_jobs(id,account_id,modality,model,input,status,result,created_at,finished_at,compute_ms,favorite,tags,collection,featured,sensitive,download_count) VALUES($1,$2,'image',$3,$4,'succeeded',$5,$6,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT(id) DO NOTHING RETURNING id",[id('image',i.filename),owner(i.user_id),mapModel(i.model),JSON.stringify(input),JSON.stringify({png_base64:content.toString('base64')}),when(i.imported_at),i.seconds==null?null:Math.max(0,Math.round(i.seconds*1000)),!!i.favorite,Array.isArray(tags)?tags.filter(t=>typeof t==='string').slice(0,20):[],i.collection??'',!!i.featured,!!i.nsfw,Math.max(0,i.downloads??0)]);report.images+=r.rowCount;report.alreadyImported+=1-r.rowCount;}
 // Reject identity collisions (including a changed owner map on reruns) before adding links.
 for(const [kind,rows,key,table] of [['image',images,'filename','generation_jobs'],['asset',assets,'id','studio_assets'],['prompt',prompts,'id','studio_prompts']]){
   for(const row of rows){const found=(await conn.query('SELECT account_id FROM '+table+' WHERE id=$1',[id(kind,row[key])])).rows[0];if(found&&found.account_id!==owner(row.user_id))throw new Error('Existing import has a different owner; use the original mapping');}
 }
 for(const ref of refs){const output=imageMap.get(ref.output_filename);if(!output){report.skippedReferences++;continue;}let target;
 if(ref.asset_id){const a=assetMap.get(ref.asset_id);if(a&&a.user_id===output.user_id)target=id('asset',a.id);}
 else if(ref.source_filename){const source=imageMap.get(ref.source_filename);if(source&&source.user_id===output.user_id){target=id('gallery-source',source.filename);const b=bytes(source.filename,'image/png');await conn.query('INSERT INTO studio_assets(id,account_id,name,mime,content,created_at,source_job_id,sensitive) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING',[target,owner(source.user_id),basename(source.filename).slice(0,150),'image/png',b,when(source.imported_at),id('image',source.filename),!!source.nsfw]);}}
 if(!target){report.skippedReferences++;continue;}const a=linkedAssets.get(output.filename)??[];if(!a.includes(target)){a.push(target);linkedAssets.set(output.filename,a);report.referenceLinks++;}
 }
 for(const [filename,ids] of linkedAssets){const output=imageMap.get(filename);await conn.query("UPDATE generation_jobs SET input=jsonb_set(input,'{referenceIds}',$3::jsonb) WHERE id=$1 AND account_id=$2",[id('image',filename),owner(output.user_id),JSON.stringify(ids)]);}
 for(const p of prompts){const r=await conn.query('INSERT INTO studio_prompts(id,account_id,title,prompt,created_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',[id('prompt',p.id),owner(p.user_id),p.title,p.prompt,when(p.created_at)]);report.prompts+=r.rowCount;report.alreadyImported+=1-r.rowCount;}
 for(const h of hidden){await conn.query("INSERT INTO studio_preferences(account_id,hidden_models) VALUES($1,ARRAY[$2]::text[]) ON CONFLICT(account_id) DO UPDATE SET hidden_models=CASE WHEN $2=ANY(studio_preferences.hidden_models) THEN studio_preferences.hidden_models ELSE array_append(studio_preferences.hidden_models,$2) END",[owner(h.user_id),mapModel(h.model_id)]);report.hiddenModels++;}
 if(apply)await conn.query('COMMIT');else await conn.query('ROLLBACK');
 console.log(JSON.stringify(report,null,2));
}catch(e){if(conn)await conn.query('ROLLBACK').catch(()=>{});console.error('Import aborted:',e instanceof Error?e.message:'unknown error');process.exitCode=1;}
finally{sqlite.close();conn?.release();await pool?.end();}
