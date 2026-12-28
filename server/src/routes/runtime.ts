import { Hono } from 'hono';
import type { AppEnv } from '../auth.js';

export const runtimeRoutes=new Hono<AppEnv>();
runtimeRoutes.post('/:id/start',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const body=await c.req.json().catch(()=>({})) as {connectionId?:string};
  try{return c.json(await c.get('runtime').startApp(user.id,c.req.param('id'),body.connectionId));}
  catch(e){
    const message=e instanceof Error?e.message:'Runtime start failed.';
    const status=/slot|in use|busy/i.test(message)?429:/not found/i.test(message)?404:503;
    return c.json({error:message},status);
  }
});
runtimeRoutes.post('/:id/stop',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{await c.get('runtime').stopApp(user.id,c.req.param('id'));return c.json({ok:true,status:'stopped'});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not stop app.'},404);}
});
runtimeRoutes.get('/:id/status',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{return c.json(await c.get('runtime').getAppStatus(user.id,c.req.param('id')));}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not get status.'},404);}
});
runtimeRoutes.get('/:id/logs',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{return c.json({logs:await c.get('runtime').getLogs(user.id,c.req.param('id'))});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not read logs.'},404);}
});
runtimeRoutes.post('/:id/build',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  const body=await c.req.json().catch(()=>({})) as {connectionId?:string};
  try{return c.json({job:await c.get('runtime').buildApp(user.id,c.req.param('id'),body.connectionId)},202);}
  catch(e){
    const message=e instanceof Error?e.message:'Build failed.';
    const status=/minute|limit/i.test(message)?403:/busy/i.test(message)?429:/not found/i.test(message)?404:502;
    return c.json({error:message},status);
  }
});
runtimeRoutes.post('/:id/diagnose',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{return c.json(await c.get('runtime').diagnoseDeployment(user.id,c.req.param('id')));}
  catch(e){return c.json({error:e instanceof Error?e.message:'Could not diagnose deployment.'},404);}
});
runtimeRoutes.post('/:id/rollback',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{return c.json(await c.get('runtime').rollbackApp(user.id,c.req.param('id')));}
  catch(e){return c.json({error:e instanceof Error?e.message:'Rollback failed.'},502);}
});
runtimeRoutes.get('/builds/:jobId',async c=>{
  const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
  try{return c.json({job:await c.get('runtime').getBuildJob(user.id,c.req.param('jobId'))});}
  catch(e){return c.json({error:e instanceof Error?e.message:'Build job not found.'},404);}
});
