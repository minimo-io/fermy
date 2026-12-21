import { Pool } from 'pg';
import { required } from './config';
async function main(){
  const email=process.argv[2]?.toLowerCase();
  if(!email)throw new Error('Usage: npm run admin:grant -- email');
  const db=new Pool({connectionString:required('DATABASE_URL')});
  try{
    const result=await db.query("UPDATE accounts SET role='admin' WHERE email=$1 RETURNING id",[email]);
    if(result.rowCount!==1)throw new Error('Account not found');
    console.log('Granted administrator role to account',result.rows[0].id);
  }finally{await db.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
