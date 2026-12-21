import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';

test('legacy SQLite: dry run, owner isolation, media and prompts, idempotence',async()=>{
  assert.ok(process.env.DATABASE_URL&&new URL(process.env.DATABASE_URL).pathname.endsWith('_test'));
  const root=mkdtempSync(join(tmpdir(),'fermy-import-test-')),pool=new Pool({connectionString:process.env.DATABASE_URL});
  const owner=randomUUID(),other=randomUUID(),namespace='fixture-'+randomUUID();
  try{
    await pool.query('INSERT INTO accounts(id,email,password_hash) VALUES($1,$2,$3),($4,$5,$3)',[owner,owner+'@example.test','test-only',other,other+'@example.test']);
    const db=new DatabaseSync(join(root,'fixture.sqlite'));
    db.exec(`PRAGMA user_version=9;
      CREATE TABLE users(id text);INSERT INTO users VALUES('local');
      CREATE TABLE images(filename text,user_id text,model text,prompt text,negative_prompt text,width integer,height integer,steps integer,seed integer,cfg real,seconds real,imported_at integer,favorite integer,tags_json text,collection text,nsfw integer,downloads integer);
      INSERT INTO images VALUES('sample.png','local','flux3','test','',256,256,4,1,1,1,1700000000,1,'["fixture"]','test',1,2);
      CREATE TABLE media_favorites(user_id text,media_type text,media_id text);INSERT INTO media_favorites VALUES('local','asset','source');
      CREATE TABLE image_featured(user_id text,image_filename text);INSERT INTO image_featured VALUES('local','sample.png');
      CREATE TABLE source_assets(id text,user_id text,relative_path text,original_name text,mime_type text,sha256 text,created_at integer,deleted_at integer);
      CREATE TABLE image_sources(output_filename text,asset_id text,source_filename text,position integer);INSERT INTO image_sources VALUES('sample.png','source',NULL,0);
      CREATE TABLE prompt_ideas(id text,user_id text,title text,prompt text,created_at integer);INSERT INTO prompt_ideas VALUES('prompt','local','Title','Prompt',1700000000);
      CREATE TABLE hidden_models(user_id text,model_id text);INSERT INTO hidden_models VALUES('local','flux3');`);
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jgEIAAAAASUVORK5CYII=','base64');
    writeFileSync(join(root,'sample.png'),png);writeFileSync(join(root,'reference.png'),png);
    db.prepare('INSERT INTO source_assets VALUES(?,?,?,?,?,?,?,NULL)').run('source','local','reference.png','reference.png','image/png',createHash('sha256').update(png).digest('hex'),1700000000);
    db.close();
    const map=join(root,'map.json');writeFileSync(map,JSON.stringify({local:owner}));
    const run=(apply=false)=>JSON.parse(execFileSync(process.execPath,['scripts/import-studio.mjs',join(root,'fixture.sqlite'),root,map,namespace,...(apply?['--apply']:[])],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
    const dry=run();assert.equal(dry.images,1);assert.equal(dry.assets,1);
    assert.equal((await pool.query('SELECT count(*)::int n FROM generation_jobs WHERE account_id=$1',[owner])).rows[0].n,0);
    const applied=run(true);assert.equal(applied.images,1);assert.equal(applied.referenceLinks,1);
    const image=(await pool.query('SELECT * FROM generation_jobs WHERE account_id=$1',[owner])).rows[0];assert.equal(image.sensitive,true);assert.equal(image.featured,true);assert.equal(image.download_count,2);assert.equal(image.input.referenceIds.length,1);assert.equal((await pool.query('SELECT favorite FROM studio_assets WHERE account_id=$1',[owner])).rows[0].favorite,true);
    assert.equal((await pool.query('SELECT count(*)::int n FROM studio_prompts WHERE account_id=$1',[owner])).rows[0].n,1);
    assert.equal((await pool.query('SELECT count(*)::int n FROM inference_usage WHERE account_id=$1',[owner])).rows[0].n,0);
    assert.equal(run(true).images,0);
    writeFileSync(map,JSON.stringify({local:other}));assert.throws(()=>run(true));
    assert.equal((await pool.query('SELECT count(*)::int n FROM generation_jobs WHERE account_id=$1',[other])).rows[0].n,0);
  }finally{await pool.end();rmSync(root,{recursive:true,force:true});}
});
