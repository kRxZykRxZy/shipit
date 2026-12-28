import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from './config.js';
import type { Store } from './db/store.js';
import type { RuntimeManager } from './runtime/manager.js';
import type { AppEnv } from './auth.js';
import { createAuthMiddleware } from './auth.js';
import { projectsRoutes } from './routes/projects.js';
import { runtimeRoutes } from './routes/runtime.js';
import { keysRoutes } from './routes/keys.js';
import { billingRoutes } from './routes/billing.js';
import { mcpRoutes } from './routes/mcp.js';
import { byocRoutes } from './routes/byoc.js';

export interface AppDependencies { config:Config; db:Store; runtime:RuntimeManager; }
export function createApp(deps:AppDependencies):Hono<AppEnv>{
  const app=new Hono<AppEnv>();
  app.use('*',async(c,next)=>{
    c.set('config',deps.config);c.set('db',deps.db);c.set('runtime',deps.runtime);
    await next();
  });
  app.use('*',createAuthMiddleware(deps.config));

  app.get('/api/health',c=>c.json({ok:true,name:'Ship It',environment:deps.config.nodeEnv}));
  app.get('/api/config',c=>c.json({
    appName:'Ship It',
    supabaseUrl:deps.config.supabaseUrl??null,
    supabaseAnonKey:deps.config.supabaseAnonKey??null,
    development:deps.config.nodeEnv!=='production'
  }));
  app.get('/api/plans',c=>c.json({plans:[
    {id:'free',name:'Free',buildMinutes:deps.config.buildMinutes.free,projects:1,runtimeCpu:1,runtimeMemoryGb:1,price:0},
    {id:'pro',name:'Pro',buildMinutes:deps.config.buildMinutes.pro,projects:10,runtimeCpu:2,runtimeMemoryGb:4,price:null},
    {id:'studio',name:'Studio',buildMinutes:deps.config.buildMinutes.studio,projects:50,runtimeCpu:4,runtimeMemoryGb:8,price:null}
  ]}));
  app.get('/api/usage',async c=>{
    const user=c.get('user');if(!user)return c.json({error:'Sign in required.'},401);
    return c.json(await deps.runtime.getUsage(user.id));
  });

  app.route('/api/projects',projectsRoutes);
  app.route('/api/projects',runtimeRoutes);
  app.route('/api/keys',keysRoutes);
  app.route('/api/byoc',byocRoutes);
  app.route('/api/billing',billingRoutes);
  app.route('/mcp',mcpRoutes);

  const forward=async(c:import('hono').Context<AppEnv>)=>{
    const token=c.req.param('token');
    if(!token)return new Response('Not found',{status:404});
    return deps.runtime.proxyRequest(token,c.req.raw);
  };
  app.all('/app/:token',forward);
  app.all('/app/:token/*',forward);

  if(deps.config.nodeEnv==='production'){
    app.use('/assets/*',serveStatic({root:'./client/dist'}));
    app.get('*',async c=>{
      try{return c.html(await readFile(join(process.cwd(),'client/dist/index.html'),'utf8'));}
      catch{return c.text('Frontend build is missing. Run npm run build.',500);}
    });
  }
  app.notFound(c=>c.json({error:'Not found.'},404));
  app.onError((error,c)=>{
    console.error(error);
    return c.json({error:deps.config.nodeEnv==='production'?'Internal server error':error.message},500);
  });
  return app;
}
