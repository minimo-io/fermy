import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
/** Test-only readiness protocol; never runs inference or downloads. */
export async function runtimeFixture(){
  const ids=['flux-2','mflux-flux2','mflux-flux2-edit','mflux-flux3','mflux-flux3-edit','flux3','flux3-edit','flux1','qwen-image','moss-image','moss-image-edit','macos-speech','kokoro','qwen3-voice','parakeet','whisper','ffmpeg-audio','stable-audio','ltx-video','ffmpeg-video'];
  const server=createServer((req,res)=>{if(req.url!=='/management/status'){res.writeHead(404).end();return;}res.setHeader('Content-Type','application/json');res.end(JSON.stringify({models:ids.map(id=>({id,ready:true,managed:false}))}));});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  return {url:'http://127.0.0.1:'+(server.address() as AddressInfo).port,close:()=>new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}
