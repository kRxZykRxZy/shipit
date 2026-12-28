import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { Store } from './db/store.js';
import { RuntimeManager } from './runtime/manager.js';
import { createApp } from './app.js';

async function main(){
  const config=loadConfig();
  const db=new Store(config);
  const runtime=new RuntimeManager(config,db);
  runtime.startReaper();
  const app=createApp({config,db,runtime});
  const server=serve({fetch:app.fetch,port:config.port,hostname:'0.0.0.0'},info=>{
    console.log('Ship It API listening on http://0.0.0.0:'+info.port);
  });
  const shutdown=async()=>{
    runtime.close();
    await db.close();
    server.close();
    process.exit(0);
  };
  process.on('SIGINT',()=>{void shutdown();});
  process.on('SIGTERM',()=>{void shutdown();});
}
main().catch(error=>{console.error(error);process.exit(1);});
