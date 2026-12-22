import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyView from '@fastify/view';
import fastifyStatic from '@fastify/static';
import Handlebars from 'handlebars';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { publicOrigin, workerConfig } from './config';
import { Db } from './db/db.module';
import { installMetering } from './metering/metering';
export async function createApp(){
  publicOrigin();workerConfig();
  const app=await NestFactory.create<NestFastifyApplication>(AppModule,new FastifyAdapter({ bodyLimit:64*1024,trustProxy:false,logger:false }),{logger:['error','warn']});
  app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
  await app.register(cookie);
  // Meter before throttling/validation so rejected API calls also have an admission record.
  await installMetering(app.getHttpAdapter().getInstance(),app.get(Db));
  await app.register(rateLimit,{max:120,timeWindow:'1 minute',global:true});
  const fastify=app.getHttpAdapter().getInstance();
  fastify.addHook('onRoute',route=>{if(route.method==='POST'&&['/v1/generation/assets','/v1/generation/tools/webp'].includes(route.url))route.bodyLimit=29*1024*1024;});
  fastify.addHook('onRequest',async(req,reply)=>{
    reply.header('X-Content-Type-Options','nosniff').header('Referrer-Policy','same-origin').header('X-Frame-Options','DENY');
    if(!req.url.startsWith('/assets/'))reply.header('Cache-Control','private, no-store');
    if(!req.url.startsWith('/docs/swagger'))reply.header('Content-Security-Policy',"default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  });
  await app.register(fastifyStatic,{root:join(process.cwd(),'public'),prefix:'/assets/'});
  await app.register(fastifyView,{engine:{handlebars:Handlebars},root:join(process.cwd(),'views'),layout:'layout.hbs'});
  const spec=SwaggerModule.createDocument(app,new DocumentBuilder().setTitle('Fermy API').setDescription('Generation, decision and data. Authenticate with an API key or a same-origin session.').setVersion('1').addBearerAuth().build());
  SwaggerModule.setup('docs/swagger',app,spec,{jsonDocumentUrl:'/docs/openapi.json',swaggerOptions:{persistAuthorization:false}});
  await app.init();
  return app;
}
async function main(){const app=await createApp();app.enableShutdownHooks();await app.listen(Number(process.env.PORT??3000),'0.0.0.0');}
if(require.main===module)main().catch(()=>{console.error('Application failed to start');process.exitCode=1;});
