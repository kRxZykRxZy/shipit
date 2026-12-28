import { createClient,type SupabaseClient } from '@supabase/supabase-js';

interface PublicConfig {supabaseUrl:string|null;supabaseAnonKey:string|null;}
let clientPromise:Promise<SupabaseClient|null>|null=null;
export function getSupabase():Promise<SupabaseClient|null>{
  if(clientPromise)return clientPromise;
  clientPromise=(async()=>{
    const response=await fetch('/api/config');
    if(!response.ok)throw new Error('Could not load Ship It configuration.');
    const config=await response.json() as PublicConfig;
    if(!config.supabaseUrl||!config.supabaseAnonKey)return null;
    return createClient(config.supabaseUrl,config.supabaseAnonKey,{
      auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
    });
  })();
  return clientPromise;
}
export async function getAccessToken():Promise<string|null>{
  const client=await getSupabase();
  if(!client)return null;
  const {data}=await client.auth.getSession();
  return data.session?.access_token??null;
}
