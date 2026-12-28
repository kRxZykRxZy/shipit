import { createHash } from 'node:crypto';
import { z } from 'zod';

const optionalUrl = z.preprocess(value => value === '' ? undefined : value, z.string().url().optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  APP_URL: z.string().url().default('http://localhost:5173'),
  APP_ENCRYPTION_KEY: z.string().optional(),
  SUPABASE_URL: optionalUrl,
  SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_DB_URL: z.string().optional(),
  DATABASE_DRIVER: z.enum(['sqlite', 'supabase']).default('sqlite'),
  SQLITE_PATH: z.string().default('./data/shipit.db'),
  DAYTONA_API_KEY: z.string().optional(),
  DAYTONA_API_BASE: z.string().url().default('https://app.daytona.io'),
  DAYTONA_TOOLBOX_BASE: z.string().url().default('https://proxy.app.daytona.io'),
  DAYTONA_IMAGE: z.string().default('node:22-bookworm'),
  DAYTONA_TARGET: z.string().optional(),
  DAYTONA_MAX_ACTIVE_APPS: z.coerce.number().int().min(1).max(100).default(100),
  DAYTONA_IDLE_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  DAYTONA_APP_PORT: z.coerce.number().int().min(1024).max(65535).default(3000),
  DAYTONA_RUNTIME_CPU: z.coerce.number().min(1).max(4).default(1),
  DAYTONA_RUNTIME_MEMORY_GB: z.coerce.number().min(1).max(8).default(1),
  DAYTONA_RUNTIME_DISK_GB: z.coerce.number().min(1).max(10).default(3),
  DAYTONA_BUILD_CPU: z.coerce.number().min(1).max(4).default(4),
  DAYTONA_BUILD_MEMORY_GB: z.coerce.number().min(1).max(8).default(8),
  DAYTONA_BUILD_DISK_GB: z.coerce.number().min(1).max(10).default(10),
  WHOP_API_KEY: z.string().optional(),
  WHOP_ACCOUNT_ID: z.string().optional(),
  WHOP_API_BASE: optionalUrl,
  WHOP_API_VERSION_DATE: z.string().default('2026-12-23'),
  WHOP_WEBHOOK_SECRET: z.string().optional(),
  WHOP_VARIANT_ID_PRO: z.string().optional(),
  WHOP_VARIANT_ID_STUDIO: z.string().optional(),
  WHOP_FREE_BUILD_MINUTES: z.coerce.number().int().min(1).default(60),
  WHOP_PRO_BUILD_MINUTES: z.coerce.number().int().min(1).default(300),
  WHOP_STUDIO_BUILD_MINUTES: z.coerce.number().int().min(1).default(900)
});

export interface Config {
  nodeEnv: 'development'|'test'|'production';
  port: number;
  appUrl: string;
  encryptionKey: Uint8Array;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseDbUrl?: string;
  databaseDriver: 'sqlite'|'supabase';
  sqlitePath: string;
  daytonaApiKey?: string;
  daytonaApiBase: string;
  daytonaToolboxBase: string;
  daytonaImage: string;
  daytonaTarget?: string;
  daytonaMaxActiveApps: number;
  daytonaIdleMinutes: number;
  daytonaAppPort: number;
  daytonaRuntimeCpu: number;
  daytonaRuntimeMemoryGb: number;
  daytonaRuntimeDiskGb: number;
  daytonaBuildCpu: number;
  daytonaBuildMemoryGb: number;
  daytonaBuildDiskGb: number;
  whopApiKey?: string;
  whopAccountId?: string;
  whopApiBase: string;
  whopApiVersionDate: string;
  whopWebhookSecret?: string;
  whopVariantPro?: string;
  whopVariantStudio?: string;
  buildMinutes: { free:number; pro:number; studio:number };
}

export class ConfigError extends Error {
  constructor(message: string) { super(message); this.name='ConfigError'; }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed=schema.safeParse(env);
  if(!parsed.success)throw new ConfigError(parsed.error.issues.map(i=>i.path.join('.')+': '+i.message).join('\n'));
  const e=parsed.data;
  const resolvedWhopBase=e.WHOP_API_BASE??(e.NODE_ENV==='production'?'https://api.whop.com/api/v1':'https://sandbox-api.whop.com/api/v1');
  const whopHost=new URL(resolvedWhopBase).hostname;
  if(e.NODE_ENV==='production'&&whopHost!=='api.whop.com')throw new ConfigError('WHOP_API_BASE must use https://api.whop.com/api/v1 in production.');
  if(e.NODE_ENV!=='production'&&whopHost==='api.whop.com')throw new ConfigError('Use Whop Sandbox outside production; do not use a Live API key for local development.');

  if(e.NODE_ENV==='production'){
    const missing:string[]=[];
    for(const [key,value] of Object.entries({
      APP_URL: env.APP_URL, SUPABASE_URL:e.SUPABASE_URL, SUPABASE_ANON_KEY:e.SUPABASE_ANON_KEY,
      SUPABASE_DB_URL:e.SUPABASE_DB_URL, DAYTONA_API_KEY:e.DAYTONA_API_KEY,
      WHOP_API_KEY:e.WHOP_API_KEY, WHOP_ACCOUNT_ID:e.WHOP_ACCOUNT_ID,
      WHOP_WEBHOOK_SECRET:e.WHOP_WEBHOOK_SECRET, WHOP_VARIANT_ID_PRO:e.WHOP_VARIANT_ID_PRO,
      WHOP_VARIANT_ID_STUDIO:e.WHOP_VARIANT_ID_STUDIO, APP_ENCRYPTION_KEY:e.APP_ENCRYPTION_KEY
    }))if(!value)missing.push(key);
    if(e.DATABASE_DRIVER!=='supabase')missing.push('DATABASE_DRIVER must be supabase in production');
    if(new URL(e.APP_URL).protocol!=='https:')missing.push('APP_URL must use HTTPS in production');
    if(new URL(e.WHOP_API_BASE??'https://api.whop.com/api/v1').hostname!=='api.whop.com')missing.push('WHOP_API_BASE must use the Whop Live API in production');
    if(missing.length)throw new ConfigError('Missing production configuration: '+missing.join(', '));
  }
  let encryptionKey:Uint8Array;
  if(e.APP_ENCRYPTION_KEY){
    encryptionKey=Buffer.from(e.APP_ENCRYPTION_KEY,'base64');
    if(encryptionKey.length!==32)throw new ConfigError('APP_ENCRYPTION_KEY must be base64-encoded 32 random bytes.');
  } else if(e.NODE_ENV!=='production') {
    encryptionKey=createHash('sha256').update('shipit-local-development-key-do-not-use-in-production').digest();
  } else throw new ConfigError('APP_ENCRYPTION_KEY is required in production.');
  return {
    nodeEnv:e.NODE_ENV,port:e.PORT,appUrl:e.APP_URL,encryptionKey,
    ...(e.SUPABASE_URL?{supabaseUrl:e.SUPABASE_URL}:{}),
    ...(e.SUPABASE_ANON_KEY?{supabaseAnonKey:e.SUPABASE_ANON_KEY}:{}),
    ...(e.SUPABASE_DB_URL?{supabaseDbUrl:e.SUPABASE_DB_URL}:{}),
    databaseDriver:e.DATABASE_DRIVER,sqlitePath:e.SQLITE_PATH,
    ...(e.DAYTONA_API_KEY?{daytonaApiKey:e.DAYTONA_API_KEY}:{}),
    daytonaApiBase:e.DAYTONA_API_BASE,daytonaToolboxBase:e.DAYTONA_TOOLBOX_BASE,
    daytonaImage:e.DAYTONA_IMAGE,
    ...(e.DAYTONA_TARGET?{daytonaTarget:e.DAYTONA_TARGET}:{}),
    daytonaMaxActiveApps:e.DAYTONA_MAX_ACTIVE_APPS,daytonaIdleMinutes:e.DAYTONA_IDLE_MINUTES,
    daytonaAppPort:e.DAYTONA_APP_PORT,daytonaRuntimeCpu:e.DAYTONA_RUNTIME_CPU,
    daytonaRuntimeMemoryGb:e.DAYTONA_RUNTIME_MEMORY_GB,daytonaRuntimeDiskGb:e.DAYTONA_RUNTIME_DISK_GB,
    daytonaBuildCpu:e.DAYTONA_BUILD_CPU,daytonaBuildMemoryGb:e.DAYTONA_BUILD_MEMORY_GB,daytonaBuildDiskGb:e.DAYTONA_BUILD_DISK_GB,
    ...(e.WHOP_API_KEY?{whopApiKey:e.WHOP_API_KEY}:{}),
    ...(e.WHOP_ACCOUNT_ID?{whopAccountId:e.WHOP_ACCOUNT_ID}:{}),
    whopApiBase:resolvedWhopBase,
    whopApiVersionDate:e.WHOP_API_VERSION_DATE,
    ...(e.WHOP_WEBHOOK_SECRET?{whopWebhookSecret:e.WHOP_WEBHOOK_SECRET}:{}),
    ...(e.WHOP_VARIANT_ID_PRO?{whopVariantPro:e.WHOP_VARIANT_ID_PRO}:{}),
    ...(e.WHOP_VARIANT_ID_STUDIO?{whopVariantStudio:e.WHOP_VARIANT_ID_STUDIO}:{}),
    buildMinutes:{free:e.WHOP_FREE_BUILD_MINUTES,pro:e.WHOP_PRO_BUILD_MINUTES,studio:e.WHOP_STUDIO_BUILD_MINUTES}
  };
}
