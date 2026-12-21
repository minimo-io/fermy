import { Pool } from 'pg';
import { publicOrigin } from '../config';
type Channel='telegram'|'email';
type Destination={telegram?:string;email?:string};
function destinations(owner:string):Destination {
  // Server operator provisions and verifies these destinations; never accept arbitrary addresses from callers.
  try {const data=JSON.parse(process.env.STUDIO_NOTIFICATION_RECIPIENTS??'{}');return Object.hasOwn(data,owner)?data[owner]??{}:{};}catch{return {};}
}
function emailConfig(owner:string){const address=destinations(owner).email,domain=process.env.STUDIO_MAILGUN_DOMAIN,key=process.env.STUDIO_MAILGUN_KEY,from=process.env.STUDIO_MAILGUN_FROM;if(!address||!/^\S+@\S+\.\S+$/.test(address)||!domain||!/^[a-z0-9.-]+$/i.test(domain)||!key||!from)return null;return {address,domain,key,from};}
function telegramConfig(owner:string){const chat=destinations(owner).telegram,token=process.env.STUDIO_TELEGRAM_TOKEN;if(!chat||! /^-?\d{1,20}$/.test(chat)||!token||! /^\d+:[A-Za-z0-9_-]+$/.test(token))return null;return {chat,token};}
export function notificationCapabilities(owner:string){return {telegram:!!telegramConfig(owner),email:!!emailConfig(owner)};}
export async function dispatchNotification(pool:Pool){
  await pool.query("UPDATE studio_notifications SET status='failed',finished_at=now() WHERE status='sending' AND claimed_at<now()-interval '15 minutes'");
  const row=(await pool.query("UPDATE studio_notifications SET status='sending',claimed_at=now() WHERE id=(SELECT id FROM studio_notifications WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *")).rows[0];
  if(!row)return false;
  let success=false;
  try {
    const status=row.kind==='test'?'test notification':(await pool.query('SELECT status FROM generation_jobs WHERE id=$1 AND account_id=$2',[row.job_id,row.account_id])).rows[0]?.status;
    const channels=(await pool.query('SELECT telegram_notifications,email_notifications FROM studio_preferences WHERE account_id=$1',[row.account_id])).rows[0];
    const channel=row.channel as Channel;
    if(!status||!channels?.[channel+'_notifications'])throw new Error('Notification disabled');
    const message='Fermy Studio: '+status+'. '+publicOrigin()+'/studio';
    const telegram=channel==='telegram'?telegramConfig(row.account_id):null,mail=channel==='email'?emailConfig(row.account_id):null;
    if(telegram){const response=await fetch('https://api.telegram.org/bot'+telegram.token+'/sendMessage',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:telegram.chat,text:message})});success=response.ok;await response.body?.cancel();}
    else if(mail){const response=await fetch('https://api.mailgun.net/v3/'+encodeURIComponent(mail.domain)+'/messages',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Basic '+Buffer.from('api:'+mail.key).toString('base64')},body:new URLSearchParams({from:mail.from,to:mail.address,subject:'Fermy Studio',text:message})});success=response.ok;await response.body?.cancel();}
  }catch{/* No destination, credential or provider body is exposed in logs. */}
  await pool.query('UPDATE studio_notifications SET status=$2,finished_at=now() WHERE id=$1',[row.id,success?'sent':'failed']);
  return true;
}
