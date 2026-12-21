import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validate} from 'class-validator';
import {hashPassword,checkPassword,secret,digest} from '../src/auth/crypto';
import {classifySpam} from '../src/decision/decision.module';
import {ImageInput} from '../src/generation/generation.dto';
import {runInference} from '../src/generation/worker';
test('passwords are salted and verified',async()=>{
  const password='test-only-password';
  const hash=await hashPassword(password);
  assert.notEqual(hash,password);assert.notEqual(await hashPassword(password),hash);
  assert.equal(await checkPassword(password,hash),true);
  assert.equal(await checkPassword('incorrect',hash),false);
});
test('API secrets are random and hashed',()=>{const token=secret('lab_');assert.match(token,/^lab_[A-Za-z0-9_-]{43}$/);assert.notEqual(token,digest(token));assert.notEqual(secret('lab_'),token);});
test('spam endpoint baseline is explicit',()=>{assert.equal(classifySpam('Claim your prize').is_spam,true);assert.equal(classifySpam('Hello there').is_spam,false);assert.equal(classifySpam('Hello').method,'heuristic-v1');});
test('image input bounds',async()=>{
  const dto=Object.assign(new ImageInput(),{prompt:'A test',width:768,height:768,steps:4});
  assert.equal((await validate(dto)).length,0);
  dto.width=8192;assert.ok((await validate(dto)).length>0);
});
test('worker rejects invalid image outputs',async()=>{
  const old=global.fetch;
  global.fetch=async()=>new Response(JSON.stringify({png_base64:'aGVsbG8='}),{status:200});
  try{await assert.rejects(runInference({id:'x',account_id:'a',modality:'image',model:'flux-2',input:{prompt:'test',width:256,height:256,steps:1,seed:1}},{url:'http://localhost',token:'x'}),/Invalid PNG/);}
  finally{global.fetch=old;}
});
