import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { AppEnv } from '../auth.js';
import { encrypt } from '../lib/crypto.js';
import { testSsh, deployOverSsh } from '../byoc/ssh.js';
import type { ByocConnection, CloudProvider } from '../db/store.js';

export const byocRoutes = new Hono<AppEnv>();
const safe = (r: ByocConnection) => ({ id:r.id,name:r.name,provider:r.provider,host:r.host,sshPort:r.sshPort,username:r.username,basePath:r.basePath,appPort:r.appPort,publicUrl:r.publicUrl,createdAt:r.createdAt });
function validHost(host:string) {
  if (!host || host.length>253 || /[\\s/@]/.test(host)) return false;
  if (isIP(host)===4) {
    const parts=host.split('.');const a=Number(parts[0]),b=Number(parts[1]);
    if (a===10 || a===127 || a===0 || (a===169&&b===254) || (a===172&&b>=16&&b<=31) || (a===192&&b===168)) return false;
  }
  if (isIP(host)===6 && /^(::1|fc|fd|fe80)/i.test(host)) return false;
  return true;
}
byocRoutes.get('/connections',async c=>{
  const user=c.get('user'); if(!user)return c.json({error:'Sign in required.'},401);
  return c.json({connections:(await c.get('db').listByocConnections(user.id)).map(safe)});
});
byocRoutes.post('/connections',async c=>{
  const user=c.get('user'); if(!user)return c.json({error:'Sign in required.'},401);
  const b=await c.req.json().catch(()=>null) as Record<string,unknown>|null;
  const provider=b?.provider, name=typeof b?.name==='string'?b.name.trim().slice(0,80):'';
  const host=typeof b?.host==='string'?b.host.trim():'', username=typeof b?.username==='string'?b.username.trim():'';
  const key=typeof b?.privateKey==='string'?b.privateKey:'';
  const fp=typeof b?.hostFingerprint==='string'?b.hostFingerprint.trim():'';
  const sshPort=Number(b?.sshPort??22), appPort=Number(b?.appPort??3000);
  const basePath=typeof b?.basePath==='string'?b.basePath.trim():'/opt/shipit';
  const publicUrl=typeof b?.publicUrl==='string'&&b.publicUrl.trim()?b.publicUrl.trim():null;
  if(!name||!['aws','gcp','ssh'].includes(String(provider))||!validHost(host)||!username||!key.includes('PRIVATE KEY')||key.length>200000||!/^SHA256:[A-Za-z0-9+/]+$/.test(fp)||!Number.isInteger(sshPort)||sshPort<1||sshPort>65535||!Number.isInteger(appPort)||appPort<1024||appPort>65535||!basePath.startsWith('/')||basePath.includes('..')) return c.json({error:'Invalid connection details. Supply a public SSH host, username, PEM key, SHA256 host fingerprint and valid ports.'},400);
  if(publicUrl){try{const u=new URL(publicUrl);if(!['https:','http:'].includes(u.protocol))throw new Error();}catch{return c.json({error:'Public URL must use HTTP or HTTPS.'},400);}}
  const plan=await c.get('db').getPlan(user.id),limits={free:1,pro:5,studio:25};
  if((await c.get('db').listByocConnections(user.id)).length>=limits[plan])return c.json({error:'Infrastructure connection limit reached for your '+plan+' plan.'},403);
  const row:ByocConnection={id:randomUUID(),userId:user.id,name,provider:provider as CloudProvider,host,sshPort,username,privateKeyEncrypted:encrypt(c.get('config').encryptionKey,key),hostFingerprint:fp,basePath,appPort,publicUrl,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
  try{await testSsh(c.get('config'),row);await c.get('db').createByocConnection(row);return c.json({connection:safe(row)},201);}
  catch(e){return c.json({error:e instanceof Error?e.message:'SSH connection failed.'},502);}
});
byocRoutes.post('/connections/:id/test',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const row=await c.get('db').getByocConnection(user.id,c.req.param('id'));if(!row)return c.json({error:'Connection not found.'},404);
  try{return c.json(await testSsh(c.get('config'),row));}catch(e){return c.json({error:e instanceof Error?e.message:'SSH test failed.'},502);}
});
byocRoutes.delete('/connections/:id',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  await c.get('db').deleteByocConnection(user.id,c.req.param('id'));return c.json({ok:true});
});
byocRoutes.post('/projects/:id/deploy',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const b=await c.req.json().catch(()=>null) as {connectionId?:unknown}|null;
  if(typeof b?.connectionId!=='string')return c.json({error:'connectionId is required.'},400);
  const project=await c.get('db').getProject(user.id,c.req.param('id'));if(!project)return c.json({error:'Project not found.'},404);
  const connection=await c.get('db').getByocConnection(user.id,b.connectionId);if(!connection)return c.json({error:'BYOC connection not found.'},404);
  try{const files=await c.get('db').listFiles(project.id);return c.json({deployment:await deployOverSsh(c.get('config'),connection,project.id,files)});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Deployment failed.'},502);}
});
