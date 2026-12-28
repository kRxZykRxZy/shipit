import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { MiddlewareHandler } from 'hono';
import type { Config } from './config.js';

export interface AuthUser { id:string; email:string|null; }
export type AppEnv={Variables:{
  config:Config;
  user:AuthUser|null;
  db:import('./db/store.js').Store;
  runtime:import('./runtime/manager.js').RuntimeManager;
}};

export function createAuthMiddleware(config:Config):MiddlewareHandler<AppEnv>{
  let client:SupabaseClient|null=null;
  if(config.supabaseUrl&&config.supabaseAnonKey){
    client=createClient(config.supabaseUrl,config.supabaseAnonKey,{
      auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}
    });
  }
  return async(c,next)=>{
    const header=c.req.header('authorization')??'';
    const bearer=header.toLowerCase().startsWith('bearer ')?header.slice(7).trim():'';
    let user:AuthUser|null=null;
    if(bearer&&client){
      const {data,error}=await client.auth.getUser(bearer);
      if(!error&&data.user)user={id:data.user.id,email:data.user.email??null};
    } else if(config.nodeEnv!=='production'){
      user={id:'dev-user',email:'dev@localhost'};
    }
    c.set('user',user);
    await next();
  };
}

export function requireUser(c:{get:(key:'user')=>AuthUser|null}):AuthUser {
  const user=c.get('user');
  if(!user)throw new Error('UNAUTHENTICATED');
  return user;
}
