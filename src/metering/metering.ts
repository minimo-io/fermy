import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { LabRequest } from '../auth/auth.module';
import { Db } from '../db/db.module';

export async function installMetering(app: FastifyInstance, db: Db) {
  app.addHook('onRequest', async (request, reply) => {
    if (!/^\/v1(?:\/|\?|$)/.test(request.url)) return;
    const req = request as LabRequest;
    const id = randomUUID();
    // No bodies, Authorization, cookies, query strings or arbitrary URL path values.
    const endpoint = req.routeOptions.url?.startsWith('/v1/') ? req.routeOptions.url : '/v1/[unmatched]';
    req.auditId = id;
    reply.header('X-Request-ID',id).header('Cache-Control','no-store');
    try {
      await db.query('INSERT INTO api_requests(id,method,endpoint,auth_kind) VALUES($1,$2,$3,$4)',[id,req.method,endpoint,'anonymous']);
    } catch {
      // Refuse execution if the admission record cannot be made durable.
      req.auditId=undefined;
      return reply.code(503).send({statusCode:503,message:'Request metering unavailable'});
    }
  });
  app.addHook('onResponse', async (request, reply) => {
    const req=request as LabRequest;
    if(!req.auditId) return;
    try {
      await db.query('UPDATE api_requests SET account_id=$2,key_id=$3,auth_kind=$4,status=$5,elapsed_ms=$6,finished_at=now() WHERE id=$1',
        [req.auditId,req.principal?.id??null,req.principal?.key_id??null,req.principal?req.authKind??'anonymous':'anonymous',reply.statusCode,Math.max(0,Math.round(reply.elapsedTime))]);
    } catch { request.log.error({requestId:req.auditId},'Metering completion update failed'); }
  });
}
