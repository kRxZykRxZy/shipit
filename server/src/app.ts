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
  app.get('/api/plans',c=>c.json({model:'BYOC + AI Deployment Engineer',currency:'USD',billingInterval:'month',plans:[
    {id:'free',name:'Free',price:0,projects:'Unlimited',connections:'1',features:['MCP deployment tools','Deploy to your own SSH server','Build and runtime logs','Basic deployment history']},
    {id:'pro',name:'Pro',price:19,projects:'Unlimited',connections:'Unlimited',features:['Everything in Free','AI deployment failure diagnosis','Server health and resource monitoring','Deployment history and rollback-ready releases','Environment variable management','Custom domains and TLS automation','Email/webhook alerts']},
    {id:'studio',name:'Teams',price:49,projects:'Unlimited',connections:'Unlimited',features:['Everything in Pro','Team workspaces and role-based access','Deployment approvals and audit trail','Client workspaces','Preview environments','Backups and scheduled maintenance','Blue/green deployment workflows']}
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
