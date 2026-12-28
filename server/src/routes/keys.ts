import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { AppEnv } from '../auth.js';
import { randomToken,sha256 } from '../lib/crypto.js';

export const keysRoutes=new Hono<AppEnv>();
keysRoutes.get('/',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const keys=await c.get('db').listApiKeys(user.id);
  return c.json({keys:keys.map(k=>({id:k.id,name:k.name,prefix:k.prefix,createdAt:k.createdAt,lastUsedAt:k.lastUsedAt,revokedAt:k.revokedAt}))});
});
keysRoutes.post('/',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const body=await c.req.json().catch(()=>null) as {name?:unknown}|null;
  const name=typeof body?.name==='string'?body.name.trim():'';
  if(!name||name.length>60)return c.json({error:'Name must be 1–60 characters.'},400);
  const secret='shipit_'+randomToken(32);
  const row={id:randomUUID(),userId:user.id,name,prefix:secret.slice(0,16),keyHash:sha256(secret),
    createdAt:new Date().toISOString(),lastUsedAt:null,revokedAt:null};
  await c.get('db').createApiKey(row);
  return c.json({key:{id:row.id,name,prefix:row.prefix,createdAt:row.createdAt},apiKey:secret},201);
});
keysRoutes.delete('/:id',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  await c.get('db').revokeApiKey(user.id,c.req.param('id'));
  return c.json({ok:true});
});
