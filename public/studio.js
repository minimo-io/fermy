'use strict';
const byId=id=>document.getElementById(id);
const status=byId('status');
let previewUrl;
async function request(path,options={}) {
  const response=await fetch(path,{...options,credentials:'same-origin'});
  if(!response.ok){const err=await response.json().catch(()=>({}));throw new Error(Array.isArray(err.message)?err.message.join('; '):err.message||'Request failed');}
  return response;
}
async function show(id){
  const response=await request('/v1/generation/jobs/'+encodeURIComponent(id)+'/output');
  const blob=await response.blob();
  if(previewUrl)URL.revokeObjectURL(previewUrl);
  previewUrl=URL.createObjectURL(blob);
  byId('preview').src=previewUrl;byId('preview').hidden=false;byId('empty').hidden=true;
}
async function refresh(){
  const jobs=await (await request('/v1/generation/jobs')).json();
  byId('history').replaceChildren();
  for(const job of jobs){
    const el=document.createElement(job.has_output?'button':'p');
    if(job.has_output){el.type='button';el.addEventListener('click',()=>show(job.id).catch(e=>status.textContent=e.message));}
    el.textContent=job.model+' · '+job.status+' · '+new Date(job.created_at).toLocaleString();
    byId('history').append(el);
  }
}
async function poll(id){
  for(let i=0;i<360;i++){
    const result=await(await request('/v1/generation/jobs/'+encodeURIComponent(id))).json();
    status.textContent=result.status;
    if(result.status==='succeeded'){await show(id);return;}
    if(result.status==='failed'){throw new Error(result.error||'Generation failed');}
    await new Promise(resolve=>setTimeout(resolve,2500));
  }
  throw new Error('Job is still pending. Check recent generations later.');
}
byId('generation-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=byId('generate');button.disabled=true;
  try{
    const input={prompt:byId('prompt').value,width:Number(byId('width').value),height:Number(byId('height').value),steps:Number(byId('steps').value)};
    if(byId('seed').value!=='')input.seed=Number(byId('seed').value);
    const response=await request('/v1/generation/image/'+encodeURIComponent(byId('model').value),{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(input)});
    const job=await response.json();await poll(job.id);
  }catch(e){status.textContent=e.message;}finally{button.disabled=false;await refresh().catch(()=>{});}
});
(async()=>{
  try{
    const models=await(await request('/v1/generation/models')).json();
    for(const m of models.filter(m=>m.available&&m.modality==='image')){
      const option=document.createElement('option');option.value=m.id;option.textContent=m.id;byId('model').append(option);
    }
    byId('generate').disabled=!byId('model').options.length;
    if(byId('generate').disabled)status.textContent='Inference worker is not configured.';
    await refresh();
  }catch(e){status.textContent=e.message;}
})();
