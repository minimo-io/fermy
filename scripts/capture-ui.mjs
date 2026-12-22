/* Screenshots of the actual application, against CI's disposable database. */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {createApp}=require('../dist/src/main.js');
const {Db}=require('../dist/src/db/db.module.js');
const {runtimeFixture}=require('../dist/test/runtime-fixture.js');
if(!process.env.DATABASE_URL||!new URL(process.env.DATABASE_URL).pathname.endsWith('_test'))throw Error('A disposable test database is required');
const origin='http://127.0.0.1:3187';
Object.assign(process.env,{PUBLIC_ORIGIN:origin,SIGNUP_ENABLED:'true',INFERENCE_WORKER_URL:'http://127.0.0.1:8099',INFERENCE_WORKER_TOKEN:'capture-fixture-token-no-real-inference',ENABLE_STUDIO_MEDIA:'kokoro,whisper,ltx-video,ffmpeg-audio,ffmpeg-video,mflux-flux2-edit'});
const runtime=await runtimeFixture();process.env.INFERENCE_WORKER_URL=runtime.url;
const app=await createApp(),profile=mkdtempSync(join(tmpdir(),'fermy-capture-'));
const out=process.env.SCREENSHOT_DIR||'screenshots';mkdirSync(out,{recursive:true});
let chrome,ws;
async function until(fn,description){for(let i=0;i<150;i++){try{const value=await fn();if(value)return value;}catch{}await sleep(100);}throw Error('Timed out: '+description);}
try{
 await app.listen(3187,'127.0.0.1');
 const result=await fetch(origin+'/signup',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({email:'preview-'+randomUUID()+'@example.test',password:'PreviewPassword-1234'}),redirect:'manual'});
 if(result.status!==303)throw Error('Fixture signup failed');
 const token=result.headers.getSetCookie().find(x=>x.startsWith('lab_session='))?.split(';')[0].split('=')[1];if(!token)throw Error('Missing preview session');
 chrome=spawn(process.env.CHROME_BIN||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 let spawnError;chrome.on('error',e=>spawnError=e);
 const port=await until(()=>{if(spawnError)throw spawnError;const fn=join(profile,'DevToolsActivePort');return existsSync(fn)&&readFileSync(fn,'utf8').split('\n')[0];},'Chrome launch');
 const target=await until(async()=>{const r=await fetch('http://127.0.0.1:'+port+'/json/list');return (await r.json()).find(x=>x.type==='page');},'browser page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
 let serial=0;const pending=new Map(),errors=[];ws.addEventListener('message',e=>{const r=JSON.parse(e.data);if(r.method==='Runtime.exceptionThrown')errors.push(r.params.exceptionDetails.text);if(r.id&&pending.has(r.id)){const {resolve,reject}=pending.get(r.id);pending.delete(r.id);r.error?reject(Error(r.error.message)):resolve(r.result);}});
 function cdp(method,params={}){return new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
 async function evaluate(expression){const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;}
 async function viewport(width,height,mobile=false){await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});}
 async function go(path,ready){await cdp('Page.navigate',{url:origin+path});await until(()=>evaluate('document.readyState==="complete" && location.pathname==='+JSON.stringify(path.split('#')[0])+(ready?' && Boolean(document.querySelector('+JSON.stringify(ready)+'))':'')),'navigation '+path);await sleep(400);}
 async function click(selector){await evaluate('document.querySelector('+JSON.stringify(selector)+').click()');await sleep(350);}
 async function cap(name){await sleep(350);const {data}=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false,fromSurface:true});writeFileSync(join(out,name+'.png'),Buffer.from(data,'base64'));console.log('Captured '+name);}
 await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable');await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'},{name:'prefers-reduced-motion',value:'reduce'}]});await viewport(1440,1000);
 await go('/','.hero');await cap('01-homepage');
 await go('/docs','.docs-operation');await cap('02-documentation');
 await click('a[href="#post-v1-generation-image-model"]');await until(()=>evaluate('!document.querySelector("#docs-detail").hidden && document.querySelector("#docs-detail .docs-code")!==null'),'endpoint view');await cap('03-api-endpoint');
 await click('#docs-detail .docs-code-toolbar button:nth-child(2)');if(!await evaluate('document.querySelector("#docs-detail pre").textContent.includes("fetch(")'))throw Error('Example language switch failed');
 await evaluate('document.querySelector("#docs-search").value="is-spam";document.querySelector("#docs-search").dispatchEvent(new Event("input"))');if(await evaluate('document.querySelectorAll("#docs-operations a").length')!==1)throw Error('Endpoint filtering failed');
 await go('/blog','.article-list');await cap('04-research');
 await cdp('Network.setCookie',{name:'lab_session',value:token,url:origin,httpOnly:true,sameSite:'Strict'});
 await go('/dashboard','main h1');await cap('05-dashboard');
 await go('/studio','#workspace-images');await until(()=>evaluate('document.querySelector("#model").options.length>0'),'Studio model catalog');await cap('06-studio-gallery');
 await click('#mini-apps-open');await cap('19-studio-mini-apps');await click('[data-mini-app="generate"]');await cap('07-studio-image');
 await evaluate("document.querySelector('#prompt').value='CI progress fixture';document.querySelector('#generation-collection').value='CI collection';document.querySelector('#prompt').dispatchEvent(new Event('input',{bubbles:true}))");
 await sleep(1200);if(!await evaluate("fetch('/v1/generation/draft').then(r=>r.json()).then(x=>x.draft?.prompt==='CI progress fixture')"))throw Error('Draft not persisted: '+await evaluate("document.querySelector('#studio-message').textContent"));
 await evaluate("document.querySelector('#generation-resolution').value='1024';document.querySelector('#generation-ratio').value='1024,576';resizeGeneration()");
 if(!await evaluate("document.querySelector('#width').value==='1024'&&document.querySelector('#height').value==='576'"))throw Error('Resolution preset mismatch');
 await click('#generate');await until(()=>evaluate("document.querySelector('#generation-modal').open&&!document.querySelector('#generation-run').hidden"),'generation progress modal');
 const job=await until(()=>evaluate("fetch('/v1/generation/jobs').then(r=>r.json()).then(x=>x.find(j=>j.input?.prompt==='CI progress fixture')?.id)"),'queued fixture');
 const db=app.get(Db);
 await db.query("UPDATE generation_jobs SET status='running',started_at=now(),progress=$2 WHERE id=$1",[job,JSON.stringify({stage:'denoising',step:2,total:4})]);
 await evaluate('refreshJobs()');if(!await evaluate("document.querySelector('#run-progress').value===2&&document.querySelector('#run-progress').max===4"))throw Error('Live progress mismatch');
 await cap('17-studio-progress');
 await db.query("UPDATE generation_jobs SET status='succeeded',finished_at=now(),result=$2 WHERE id=$1",[job,JSON.stringify({png_base64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNVsAAAAASUVORK5CYII='})]);
 await evaluate('refreshJobs()');if(!await evaluate("!document.querySelector('#run-preview').hidden&&document.querySelector('#run-progress').value===100"))throw Error('Completed image preview missing');
 await cap('18-studio-completed');

 await click('[data-close="generation-modal"]');
 await evaluate('refreshGallery()');
 await evaluate('openImage('+JSON.stringify(job)+')');await click('#lb-info-open');if(!await evaluate("!document.querySelector('#lb-info').hidden"))throw Error('Image info missing');await cap('20-studio-image-info');
 await click('#lb-info-back');await click('#lb-edit');if(!await evaluate("document.querySelector('#edit-model-modal').open"))throw Error('Edit model picker missing');await cap('21-studio-edit-model');await click('[data-close="edit-model-modal"]');await click('[data-close="lightbox"]');
 await click('[data-workspace="assets"]');await click('#open-media-library');await until(()=>evaluate("document.querySelector('#media-picker-grid .media-tile')!==null"),'unified media picker');await cap('22-studio-media-picker');await click('[data-close="media-picker"]');
 await click('[data-workspace="audio"]');await cap('08-studio-audio');
 await click('[data-workspace="video"]');await cap('09-studio-video');
 await click('[data-workspace="assets"]');await cap('10-studio-media');
 await click('[data-workspace="queue"]');await cap('11-studio-queue');
 await click('[data-workspace="prompts"]');await cap('12-studio-prompts');
 await click('[data-workspace="tools"]');await cap('13-studio-tools');
 await click('[data-workspace="settings"]');await cap('14-studio-settings');
 await viewport(390,844,true);await go('/docs','.docs-operation');await cap('15-docs-mobile');await click('#docs-mobile-toggle');if(!await evaluate('document.querySelector("#docs-mobile-toggle").getAttribute("aria-expanded")==="true"'))throw Error('Mobile navigation did not open');await cap('16-docs-mobile-navigation');
 if(errors.length)throw Error('Browser exceptions: '+errors.join(', '));
}finally{ws?.close();chrome?.kill();await app.close();await runtime.close();await sleep(300);rmSync(profile,{recursive:true,force:true});}
