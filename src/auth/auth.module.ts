import { CanActivate, ExecutionContext, Injectable, Module, UnauthorizedException, ConflictException, BadRequestException } from '@nestjs/common';
import { publicOrigin } from '../config';
import type { FastifyRequest } from 'fastify';
import { Db } from '../db/db.module';
import { checkPassword, digest, hashPassword, secret } from './crypto';
export type Principal = { id: string; email: string; role?: string; key_id?: string };
export type LabRequest = FastifyRequest & { principal?: Principal; authKind?: "api_key" | "session"; auditId?: string };
export const SESSION_COOKIE = 'lab_session';
@Injectable()
export class AuthService {
  constructor(private readonly db: Db) {}
  async signup(email: string, password: string): Promise<Principal> {
    const hash = await hashPassword(password);
    try {
      const r = await this.db.query<Principal>('INSERT INTO accounts (email,password_hash) VALUES ($1,$2) RETURNING id,email',[email,hash]);
      return r.rows[0]!;
    } catch (e) {
      if ((e as {code?: string}).code === '23505') throw new ConflictException('Account already exists');
      throw e;
    }
  }
  async login(email:string,password:string): Promise<Principal> {
    const r = (await this.db.query<Principal & {password_hash:string}>('SELECT id,email,password_hash FROM accounts WHERE email=$1',[email])).rows[0];
    // Match the expensive derivation even when the account is absent.
    const valid = await checkPassword(password, r?.password_hash ?? ('0'.repeat(32)+':'+ '0'.repeat(128)));
    if (!r || !valid) throw new UnauthorizedException('Invalid credentials');
    return {id:r.id,email:r.email};
  }
  async createSession(id:string) {
    const token = secret();
    const conn = await this.db.connect();
    try {
      await conn.query('BEGIN');
      await conn.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[id]);
      await conn.query('DELETE FROM sessions WHERE account_id=$1 AND expires_at<=now()',[id]);
      await conn.query('DELETE FROM sessions WHERE digest IN (SELECT digest FROM sessions WHERE account_id=$1 ORDER BY expires_at DESC OFFSET 9)',[id]);
      await conn.query("INSERT INTO sessions VALUES($1,$2,now()+interval '7 days')",[digest(token),id]);
      await conn.query('COMMIT');
      return token;
    } catch(e) { await conn.query('ROLLBACK'); throw e; } finally { conn.release(); }
  }
  async session(token?:string): Promise<Principal | undefined> {
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    return (await this.db.query<Principal>('SELECT a.id,a.email,a.role FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.digest=$1 AND s.expires_at>now()',[digest(token)])).rows[0];
  }
  async logout(token?:string) { if(token) await this.db.query('DELETE FROM sessions WHERE digest=$1',[digest(token)]); }
  async listKeys(owner:string) {
    return (await this.db.query('SELECT id,prefix,label,created_at,revoked_at FROM api_keys WHERE account_id=$1 ORDER BY created_at DESC',[owner])).rows;
  }
  async createKey(owner:string,label:string) {
    const key = secret('lab_');
    const conn=await this.db.connect();
    try {
      await conn.query('BEGIN');
      await conn.query('SELECT id FROM accounts WHERE id=$1 FOR UPDATE',[owner]);
      const count=await conn.query('SELECT count(*)::int AS count FROM api_keys WHERE account_id=$1 AND revoked_at IS NULL',[owner]);
      if(count.rows[0].count>=10) throw new BadRequestException('Revoke an existing key first (max 10 active)');
      await conn.query('INSERT INTO api_keys(account_id,digest,prefix,label) VALUES($1,$2,$3,$4)',[owner,digest(key),key.slice(0,12),label]);
      await conn.query('COMMIT');
      return key;
    } catch(e) { await conn.query('ROLLBACK'); throw e; } finally { conn.release(); }
  }
  async revokeKey(owner:string,id:string) {
    await this.db.query('UPDATE api_keys SET revoked_at=now() WHERE account_id=$1 AND id=$2 AND revoked_at IS NULL',[owner,id]);
  }
  async apiKey(raw?:string): Promise<Principal | undefined> {
    if(!raw || !/^lab_[A-Za-z0-9_-]{43}$/.test(raw)) return undefined;
    return (await this.db.query<Principal>('SELECT a.id,a.email,a.role,k.id AS key_id FROM api_keys k JOIN accounts a ON a.id=k.account_id WHERE k.digest=$1 AND k.revoked_at IS NULL',[digest(raw)])).rows[0];
  }
}
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly auth: AuthService,private readonly db:Db) {}
  async canActivate(context:ExecutionContext) {
    const req=context.switchToHttp().getRequest<LabRequest>();
    const match=req.headers.authorization?.match(/^Bearer (lab_[A-Za-z0-9_-]{43})$/);
    let actor: Principal | undefined;
    if (req.headers.authorization !== undefined) {
      actor=await this.auth.apiKey(match?.[1]);
      req.authKind='api_key';
    } else {
      if (!['GET','HEAD'].includes(req.method) && req.headers.origin !== publicOrigin()) throw new UnauthorizedException('Same-origin session request required');
      actor=await this.auth.session(req.cookies[SESSION_COOKIE]);
      req.authKind='session';
    }
    if(!actor) throw new UnauthorizedException('Valid API key or session required');
    req.principal=actor;
    // Persist identity before dispatch so an interrupted request remains attributable.
    if(req.auditId) await this.db.query('UPDATE api_requests SET account_id=$2,key_id=$3,auth_kind=$4 WHERE id=$1',[req.auditId,actor.id,actor.key_id??null,req.authKind]);
    return true;
  }
}
@Module({providers:[AuthService,ApiKeyGuard],exports:[AuthService,ApiKeyGuard]})
export class AuthModule {}
