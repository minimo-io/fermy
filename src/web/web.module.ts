import { BadRequestException, Body, Controller, ForbiddenException, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsEmail, IsString, Length } from 'class-validator';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { AuthModule, AuthService, SESSION_COOKIE } from '../auth/auth.module';
import { publicOrigin } from '../config';
import { Db } from '../db/db.module';
import { ReportsService, ReportQuery } from '../admin/reports.service';

class Credentials { @IsEmail() @Length(3,254) email!:string; @IsString() @Length(12,128) password!:string; }
class KeyLabel { @IsString() @Length(1,80) label!:string; }
const cookieOptions={path:'/',httpOnly:true,sameSite:'strict' as const,maxAge:7*24*60*60};
const redirect=(reply:FastifyReply,to:string)=>reply.code(303).header('Location',to).send();
function sameOrigin(req:FastifyRequest){if(req.headers.origin!==publicOrigin())throw new ForbiddenException('Invalid request origin');}
function noStore(reply:FastifyReply){reply.header('Cache-Control','private, no-store');}
@ApiExcludeController()
@Controller()
class WebController{
  constructor(private readonly auth:AuthService,private readonly db:Db,private readonly reports:ReportsService){}
  private async actor(req:FastifyRequest){return this.auth.session(req.cookies[SESSION_COOKIE]);}
  private async requireUser(req:FastifyRequest){const user=await this.actor(req);if(!user)throw new UnauthorizedException('Sign in required');return user;}
  private async page(reply:FastifyReply,template:string,context:Record<string,unknown>={}){return reply.type('text/html; charset=utf-8').send(await reply.viewAsync(template+'.hbs',context));}
  @Get() async home(@Req() req:FastifyRequest,@Res() reply:FastifyReply){return this.page(reply,'home',{title:'Fermy',user:await this.actor(req)});}
  @Get('health') async health(){await this.db.query('SELECT 1');return {status:'ok'};}
  @Get('signup') signup(@Res() reply:FastifyReply){return this.page(reply,'auth',{title:'Create account',signup:true});}
  @Get('login') login(@Res() reply:FastifyReply){return this.page(reply,'auth',{title:'Sign in',signup:false});}
  @Post('signup') async register(@Req() req:FastifyRequest,@Res() reply:FastifyReply,@Body() body:Credentials){
    sameOrigin(req);
    if(process.env.SIGNUP_ENABLED!=='true')throw new ServiceUnavailableException('Registration is currently closed');
    const user=await this.auth.signup(body.email.toLowerCase(),body.password);
    return this.startSession(req,reply,user.id);
  }
  @Post('login') async authenticate(@Req() req:FastifyRequest,@Res() reply:FastifyReply,@Body() body:Credentials){
    sameOrigin(req);const user=await this.auth.login(body.email.toLowerCase(),body.password);return this.startSession(req,reply,user.id);
  }
  private async startSession(req:FastifyRequest,reply:FastifyReply,id:string){
    noStore(reply);await this.auth.logout(req.cookies[SESSION_COOKIE]);const token=await this.auth.createSession(id);
    reply.setCookie(SESSION_COOKIE,token,{...cookieOptions,secure:publicOrigin().startsWith('https:')});return redirect(reply,'/dashboard');
  }
  @Post('logout') async logout(@Req() req:FastifyRequest,@Res() reply:FastifyReply){
    sameOrigin(req);noStore(reply);await this.auth.logout(req.cookies[SESSION_COOKIE]);reply.clearCookie(SESSION_COOKIE,{path:'/'});return redirect(reply,'/');
  }
  @Get('dashboard') async dashboard(@Req() req:FastifyRequest,@Res() reply:FastifyReply){
    const user=await this.actor(req);if(!user)return redirect(reply,'/login');noStore(reply);
    const stats=(await this.db.query("SELECT endpoint,count(*)::int AS calls FROM api_requests WHERE account_id=$1 GROUP BY endpoint ORDER BY calls DESC",[user.id])).rows;
    return this.page(reply,'dashboard',{title:'Dashboard',user,admin:user.role==='admin',keys:await this.auth.listKeys(user.id),stats});
  }
  @Post('dashboard/keys') async key(@Req() req:FastifyRequest,@Res() reply:FastifyReply,@Body() body:KeyLabel){
    sameOrigin(req);noStore(reply);const user=await this.requireUser(req);if(!body.label.trim())throw new BadRequestException('Label cannot be blank');
    const key=await this.auth.createKey(user.id,body.label.trim());
    return this.page(reply,'key',{title:'New API key',user,key});
  }
  @Post('dashboard/keys/:id/revoke') async revoke(@Req() req:FastifyRequest,@Res() reply:FastifyReply,@Param('id',new ParseUUIDPipe()) id:string){
    sameOrigin(req);const user=await this.requireUser(req);await this.auth.revokeKey(user.id,id);return redirect(reply,'/dashboard');
  }
  @Get('studio') async studio(@Req() req:FastifyRequest,@Res() reply:FastifyReply){
    const user=await this.actor(req);if(!user)return redirect(reply,'/login');noStore(reply);return this.page(reply,'studio',{title:'Studio',user});
  }
  @Get('blog') async blog(@Req() req:FastifyRequest,@Res() reply:FastifyReply){
    const articles=(await readdir('content/blog')).filter(x=>/^[a-z0-9-]+\.md$/.test(x)).map(x=>({slug:x.slice(0,-3),title:x.slice(0,-3).replaceAll('-',' ')}));
    return this.page(reply,'blog',{title:'Research',user:await this.actor(req),articles});
  }
  @Get('blog/:slug') async article(@Req() req:FastifyRequest,@Res() reply:FastifyReply,@Param('slug') slug:string){
    if(!/^[a-z0-9-]+$/.test(slug))throw new NotFoundException();
    let source:string;try{source=await readFile(join('content/blog',slug+'.md'),'utf8');}catch{throw new NotFoundException('Article not found');}
    const html=await marked.parse(source);
    const article=sanitizeHtml(html,{
      allowedTags:[...sanitizeHtml.defaults.allowedTags,'img'],
      allowedAttributes:{...sanitizeHtml.defaults.allowedAttributes,img:['src','alt','title','width','height','loading']}
    });
    return this.page(reply,'article',{title:slug.replaceAll('-',' '),user:await this.actor(req),article});
  }
  @Get('admin') async admin(@Req() req:FastifyRequest,@Res() reply:FastifyReply,@Query() query:ReportQuery){
    const user=await this.requireUser(req);if(user.role!=='admin')throw new ForbiddenException();noStore(reply);
    return this.page(reply,'admin',{title:'Admin reports',user,...await this.reports.report(query)});
  }
}
@Module({imports:[AuthModule],controllers:[WebController],providers:[ReportsService]})
export class WebModule{}
