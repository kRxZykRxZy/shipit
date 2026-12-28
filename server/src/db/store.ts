import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import postgres from 'postgres';
import type { Config } from '../config.js';
import { SQLITE_SCHEMA } from './schema.js';

export interface Project {
  id:string; userId:string; name:string; description:string|null; createdAt:string; updatedAt:string;
}
export interface ProjectFile { path:string; content:string; }
export interface RuntimeApp {
  id:string; userId:string; projectId:string; connectionId:string|null; port:number; processId:string|null;
  publicUrl:string|null; rootPath:string; status:'starting'|'running'|'stopped'|'error';
  lastRequestAt:string|null; createdAt:string; updatedAt:string;
}
export interface ApiKey {
  id:string; userId:string; name:string; prefix:string; keyHash:string; lastUsedAt:string|null;
  createdAt:string; revokedAt:string|null;
}
export interface BuildJob {
  id:string; userId:string; projectId:string; status:'queued'|'running'|'succeeded'|'failed';
  logs:string; exitCode:number|null; startedAt:string|null;
  finishedAt:string|null; createdAt:string; updatedAt:string;
}
export interface Subscription {
  userId:string; membershipId:string|null; planId:'free'|'pro'|'studio';
  status:string; currentPeriodEnd:string|null; updatedAt:string;
}
export type PlanId='free'|'pro'|'studio';

export type CloudProvider='aws'|'gcp'|'ssh';
export interface ByocConnection {
  id:string; userId:string; name:string; provider:CloudProvider; host:string; sshPort:number;
  username:string; privateKeyEncrypted:string; hostFingerprint:string; basePath:string;
  appPort:number; publicUrl:string|null; createdAt:string; updatedAt:string;
}
const connectionMap=(r:Row):ByocConnection=>({
  id:String(r.id),userId:String(r.userId),name:String(r.name),provider:String(r.provider) as CloudProvider,
  host:String(r.host),sshPort:Number(r.sshPort),username:String(r.username),
  privateKeyEncrypted:String(r.privateKeyEncrypted),hostFingerprint:String(r.hostFingerprint),
  basePath:String(r.basePath),appPort:Number(r.appPort),publicUrl:nullable(r.publicUrl),
  createdAt:String(r.createdAt),updatedAt:String(r.updatedAt)
});

type Row=Record<string,unknown>;
const isoNow=()=>new Date().toISOString();
const nullable=(v:unknown)=>typeof v==='string'?v:null;
const projectMap=(r:Row):Project=>({id:String(r.id),userId:String(r.userId),name:String(r.name),description:nullable(r.description),createdAt:String(r.createdAt),updatedAt:String(r.updatedAt)});
const appMap=(r:Row):RuntimeApp=>({
  id:String(r.id),userId:String(r.userId),projectId:String(r.projectId),
  connectionId:nullable(r.connectionId),port:Number(r.port),processId:nullable(r.processId),
  publicUrl:nullable(r.publicUrl),rootPath:String(r.rootPath),
  status:String(r.status) as RuntimeApp['status'],
  lastRequestAt:nullable(r.lastRequestAt),createdAt:String(r.createdAt),updatedAt:String(r.updatedAt)
});
const keyMap=(r:Row):ApiKey=>({id:String(r.id),userId:String(r.userId),name:String(r.name),prefix:String(r.prefix),keyHash:String(r.keyHash),lastUsedAt:nullable(r.lastUsedAt),createdAt:String(r.createdAt),revokedAt:nullable(r.revokedAt)});
const jobMap=(r:Row):BuildJob=>({
  id:String(r.id),userId:String(r.userId),projectId:String(r.projectId),
  status:String(r.status) as BuildJob['status'],logs:String(r.logs??''),
  exitCode:r.exitCode===null||r.exitCode===undefined?null:Number(r.exitCode),
  startedAt:nullable(r.startedAt),
  finishedAt:nullable(r.finishedAt),createdAt:String(r.createdAt),updatedAt:String(r.updatedAt)
});
const subMap=(r:Row):Subscription=>({
  userId:String(r.userId),membershipId:nullable(r.membershipId),
  planId:String(r.planId) as PlanId,status:String(r.status),
  currentPeriodEnd:nullable(r.currentPeriodEnd),updatedAt:String(r.updatedAt)
});

export class Store {
  private readonly sqlite:DatabaseSync|null;
  private readonly pg:ReturnType<typeof postgres>|null;

  constructor(private readonly config:Config) {
    if(config.databaseDriver==='supabase'){
      this.sqlite=null;
      this.pg=postgres(config.supabaseDbUrl!,{ssl:'require',max:10,idle_timeout:20,connect_timeout:15,prepare:false});
    } else {
      this.pg=null;
      if(config.sqlitePath!==':memory:')mkdirSync(dirname(config.sqlitePath),{recursive:true});
      this.sqlite=new DatabaseSync(config.sqlitePath);
      this.sqlite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
      this.sqlite.exec(SQLITE_SCHEMA);
      const runtimeColumns=new Set((this.sqlite.prepare('PRAGMA table_info(runtime_apps)').all() as Array<{name:string}>).map(column=>column.name));
      if(runtimeColumns.has('sandbox_id')){
        this.sqlite.exec(`
          CREATE TABLE runtime_apps_byoc (
            id TEXT PRIMARY KEY,user_id TEXT NOT NULL,project_id TEXT NOT NULL UNIQUE,
            connection_id TEXT,port INTEGER NOT NULL,process_id TEXT,public_url TEXT,
            root_path TEXT NOT NULL,status TEXT NOT NULL,last_request_at TEXT,
            created_at TEXT NOT NULL,updated_at TEXT NOT NULL
          );
          INSERT INTO runtime_apps_byoc(id,user_id,project_id,connection_id,port,process_id,public_url,root_path,status,last_request_at,created_at,updated_at)
          SELECT id,user_id,project_id,NULL,port,process_id,NULL,root_path,'stopped',NULL,created_at,updated_at FROM runtime_apps;
          DROP TABLE runtime_apps;
          ALTER TABLE runtime_apps_byoc RENAME TO runtime_apps;
          CREATE INDEX runtime_apps_status_idx ON runtime_apps(status);
          CREATE INDEX runtime_apps_user_idx ON runtime_apps(user_id);
        `);
      }else{
        if(!runtimeColumns.has('connection_id'))this.sqlite.exec('ALTER TABLE runtime_apps ADD COLUMN connection_id TEXT');
        if(!runtimeColumns.has('public_url'))this.sqlite.exec('ALTER TABLE runtime_apps ADD COLUMN public_url TEXT');
      }
      const jobColumns=new Set((this.sqlite.prepare('PRAGMA table_info(build_jobs)').all() as Array<{name:string}>).map(column=>column.name));
      if(jobColumns.has('billed_seconds')){
        this.sqlite.exec(`
          CREATE TABLE build_jobs_byoc (
            id TEXT PRIMARY KEY,user_id TEXT NOT NULL,project_id TEXT NOT NULL,status TEXT NOT NULL,
            logs TEXT NOT NULL DEFAULT '',exit_code INTEGER,started_at TEXT,finished_at TEXT,
            created_at TEXT NOT NULL,updated_at TEXT NOT NULL
          );
          INSERT INTO build_jobs_byoc(id,user_id,project_id,status,logs,exit_code,started_at,finished_at,created_at,updated_at)
          SELECT id,user_id,project_id,status,logs,exit_code,started_at,finished_at,created_at,updated_at FROM build_jobs;
          DROP TABLE build_jobs;
          ALTER TABLE build_jobs_byoc RENAME TO build_jobs;
          CREATE INDEX build_jobs_user_idx ON build_jobs(user_id,created_at);
        `);
      }
      this.sqlite.exec('DROP TABLE IF EXISTS build_usage');
    }
  }
  private async rows<T extends Row=Row>(sql:string,params:unknown[]=[]):Promise<T[]> {
    if(this.pg)return await this.pg.unsafe(sql,params as never[]) as unknown as T[];
    const statement=this.sqlite!.prepare(sql.replace(/\$(\d+)/g,'?$1'));
    return statement.all(...params as never[]) as T[];
  }
  private async exec(sql:string,params:unknown[]=[]):Promise<void> {
    if(this.pg){await this.pg.unsafe(sql,params as never[]);return;}
    this.sqlite!.prepare(sql.replace(/\$(\d+)/g,'?$1')).run(...params as never[]);
  }
  async close():Promise<void>{this.sqlite?.close();if(this.pg)await this.pg.end();}

  async createProject(userId:string,name:string,description:string|null):Promise<Project>{
    const now=isoNow();const rows=await this.rows(
      'INSERT INTO projects(id,user_id,name,description,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$5) RETURNING id,user_id AS "userId",name,description,created_at AS "createdAt",updated_at AS "updatedAt"',
      [randomUUID(),userId,name,description,now]);
    return projectMap(rows[0]!);
  }
  async listProjects(userId:string):Promise<Project[]>{
    return (await this.rows('SELECT id,user_id AS "userId",name,description,created_at AS "createdAt",updated_at AS "updatedAt" FROM projects WHERE user_id=$1 ORDER BY updated_at DESC',[userId])).map(projectMap);
  }
  async countProjects(userId:string):Promise<number>{
    const r=(await this.rows('SELECT count(*) AS n FROM projects WHERE user_id=$1',[userId]))[0];return Number(r?.n??0);
  }
  async getProject(userId:string,id:string):Promise<Project|null>{
    const r=(await this.rows('SELECT id,user_id AS "userId",name,description,created_at AS "createdAt",updated_at AS "updatedAt" FROM projects WHERE user_id=$1 AND id=$2',[userId,id]))[0];
    return r?projectMap(r):null;
  }
  async getProjectById(id:string):Promise<Project|null>{
    const r=(await this.rows('SELECT id,user_id AS "userId",name,description,created_at AS "createdAt",updated_at AS "updatedAt" FROM projects WHERE id=$1',[id]))[0];
    return r?projectMap(r):null;
  }
  async deleteProject(userId:string,id:string):Promise<void>{
    await this.exec('DELETE FROM project_files WHERE project_id=$1',[id]);
    await this.exec('DELETE FROM runtime_apps WHERE user_id=$1 AND project_id=$2',[userId,id]);
    await this.exec('DELETE FROM build_jobs WHERE user_id=$1 AND project_id=$2',[userId,id]);
    await this.exec('DELETE FROM projects WHERE user_id=$1 AND id=$2',[userId,id]);
  }
  async listFiles(projectId:string):Promise<ProjectFile[]>{
    return (await this.rows('SELECT path,content FROM project_files WHERE project_id=$1 ORDER BY path',[projectId])).map(r=>({path:String(r.path),content:String(r.content)}));
  }
  async saveFiles(projectId:string,files:ProjectFile[]):Promise<void>{
    const now=isoNow();
    for(const file of files)await this.exec(
      'INSERT INTO project_files(project_id,path,content,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at',
      [projectId,file.path,file.content,now]);
  }
  async deleteFile(projectId:string,path:string):Promise<void>{await this.exec('DELETE FROM project_files WHERE project_id=$1 AND path=$2',[projectId,path]);}

  async getRuntimeByProject(userId:string,projectId:string):Promise<RuntimeApp|null>{
    const r=(await this.rows('SELECT id,user_id AS "userId",project_id AS "projectId",connection_id AS "connectionId",port,process_id AS "processId",public_url AS "publicUrl",root_path AS "rootPath",status,last_request_at AS "lastRequestAt",created_at AS "createdAt",updated_at AS "updatedAt" FROM runtime_apps WHERE user_id=$1 AND project_id=$2',[userId,projectId]))[0];
    return r?appMap(r):null;
  }

  async listRuntimeByUser(userId:string):Promise<RuntimeApp[]>{
    return (await this.rows('SELECT id,user_id AS "userId",project_id AS "projectId",connection_id AS "connectionId",port,process_id AS "processId",public_url AS "publicUrl",root_path AS "rootPath",status,last_request_at AS "lastRequestAt",created_at AS "createdAt",updated_at AS "updatedAt" FROM runtime_apps WHERE user_id=$1 ORDER BY updated_at DESC',[userId])).map(appMap);
  }
  async listActiveRuntime():Promise<RuntimeApp[]>{
    return (await this.rows('SELECT id,user_id AS "userId",project_id AS "projectId",connection_id AS "connectionId",port,process_id AS "processId",public_url AS "publicUrl",root_path AS "rootPath",status,last_request_at AS "lastRequestAt",created_at AS "createdAt",updated_at AS "updatedAt" FROM runtime_apps WHERE status IN ($1,$2)', ['starting','running'])).map(appMap);
  }
  async saveRuntime(row:RuntimeApp):Promise<void>{
    await this.exec('INSERT INTO runtime_apps(id,user_id,project_id,connection_id,port,process_id,public_url,root_path,status,last_request_at,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(project_id) DO UPDATE SET connection_id=excluded.connection_id,port=excluded.port,process_id=excluded.process_id,public_url=excluded.public_url,root_path=excluded.root_path,status=excluded.status,last_request_at=excluded.last_request_at,updated_at=excluded.updated_at',
      [row.id,row.userId,row.projectId,row.connectionId,row.port,row.processId,row.publicUrl,row.rootPath,row.status,row.lastRequestAt,row.createdAt,row.updatedAt]);
  }
  async removeRuntime(userId:string,projectId:string):Promise<void>{await this.exec('DELETE FROM runtime_apps WHERE user_id=$1 AND project_id=$2',[userId,projectId]);}

  async createApiKey(row:ApiKey):Promise<void>{
    await this.exec('INSERT INTO api_keys(id,user_id,name,prefix,key_hash,created_at) VALUES($1,$2,$3,$4,$5,$6)',[row.id,row.userId,row.name,row.prefix,row.keyHash,row.createdAt]);
  }
  async listApiKeys(userId:string):Promise<ApiKey[]>{
    return (await this.rows('SELECT id,user_id AS "userId",name,prefix,key_hash AS "keyHash",last_used_at AS "lastUsedAt",created_at AS "createdAt",revoked_at AS "revokedAt" FROM api_keys WHERE user_id=$1 ORDER BY created_at DESC',[userId])).map(keyMap);
  }
  async findApiKey(hash:string):Promise<ApiKey|null>{
    const r=(await this.rows('SELECT id,user_id AS "userId",name,prefix,key_hash AS "keyHash",last_used_at AS "lastUsedAt",created_at AS "createdAt",revoked_at AS "revokedAt" FROM api_keys WHERE key_hash=$1 AND revoked_at IS NULL',[hash]))[0];
    return r?keyMap(r):null;
  }
  async touchApiKey(id:string):Promise<void>{await this.exec('UPDATE api_keys SET last_used_at=$1 WHERE id=$2',[isoNow(),id]);}
  async revokeApiKey(userId:string,id:string):Promise<void>{await this.exec('UPDATE api_keys SET revoked_at=$1 WHERE user_id=$2 AND id=$3 AND revoked_at IS NULL',[isoNow(),userId,id]);}

  async getPlan(userId:string):Promise<PlanId>{
    const r=(await this.rows('SELECT plan_id AS "planId",status,current_period_end AS "currentPeriodEnd" FROM subscriptions WHERE user_id=$1',[userId]))[0];
    if(!r)return 'free';
    const status=String(r.status);
    const periodEnd=typeof r.currentPeriodEnd==='string'?Date.parse(r.currentPeriodEnd):Number.NaN;
    const hasUnexpiredPeriod=Number.isFinite(periodEnd)&&periodEnd>Date.now();
    const noKnownPeriod=!r.currentPeriodEnd;
    const active=['active','trialing','completed'].includes(status)&&(hasUnexpiredPeriod||noKnownPeriod);
    const grace=status==='past_due'&&Number.isFinite(periodEnd)&&periodEnd+3*86_400_000>Date.now();
    const access=active||grace;
    return access&&['pro','studio'].includes(String(r.planId))?String(r.planId) as PlanId:'free';
  }
  async getSubscription(userId:string):Promise<Subscription|null>{
    const r=(await this.rows('SELECT user_id AS "userId",membership_id AS "membershipId",plan_id AS "planId",status,current_period_end AS "currentPeriodEnd",updated_at AS "updatedAt" FROM subscriptions WHERE user_id=$1',[userId]))[0];
    return r?subMap(r):null;
  }
  async saveSubscription(s:Subscription):Promise<void>{
    await this.exec('INSERT INTO subscriptions(user_id,membership_id,plan_id,status,current_period_end,updated_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id) DO UPDATE SET membership_id=excluded.membership_id,plan_id=excluded.plan_id,status=excluded.status,current_period_end=excluded.current_period_end,updated_at=excluded.updated_at',
      [s.userId,s.membershipId,s.planId,s.status,s.currentPeriodEnd,s.updatedAt]);
  }
  async hasWebhook(provider:string,eventId:string):Promise<boolean>{
    return (await this.rows('SELECT 1 AS found FROM webhook_events WHERE provider=$1 AND event_id=$2',[provider,eventId])).length>0;
  }
  async recordWebhook(provider:string,eventId:string,eventType:string):Promise<void>{
    await this.exec('INSERT INTO webhook_events(provider,event_id,event_type,created_at) VALUES($1,$2,$3,$4) ON CONFLICT(provider,event_id) DO NOTHING',[provider,eventId,eventType,isoNow()]);
  }

  async createBuildJob(j:BuildJob):Promise<void>{
    await this.exec('INSERT INTO build_jobs(id,user_id,project_id,status,logs,exit_code,started_at,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [j.id,j.userId,j.projectId,j.status,j.logs,j.exitCode,j.startedAt,j.createdAt,j.updatedAt]);
  }
  async updateBuildJob(j:BuildJob):Promise<void>{
    await this.exec('UPDATE build_jobs SET status=$1,logs=$2,exit_code=$3,started_at=$4,finished_at=$5,updated_at=$6 WHERE id=$7',
      [j.status,j.logs,j.exitCode,j.startedAt,j.finishedAt,j.updatedAt,j.id]);
  }
  async getBuildJob(userId:string,id:string):Promise<BuildJob|null>{
    const r=(await this.rows('SELECT id,user_id AS "userId",project_id AS "projectId",status,logs,exit_code AS "exitCode",started_at AS "startedAt",finished_at AS "finishedAt",created_at AS "createdAt",updated_at AS "updatedAt" FROM build_jobs WHERE user_id=$1 AND id=$2',[userId,id]))[0];
    return r?jobMap(r):null;
  }
  async listBuildJobs(userId:string,limit=20):Promise<BuildJob[]>{
    return (await this.rows('SELECT id,user_id AS "userId",project_id AS "projectId",status,logs,exit_code AS "exitCode",started_at AS "startedAt",finished_at AS "finishedAt",created_at AS "createdAt",updated_at AS "updatedAt" FROM build_jobs WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2',[userId,limit])).map(jobMap);
  }

  async createByocConnection(row:ByocConnection):Promise<void>{
    await this.exec('INSERT INTO byoc_connections(id,user_id,name,provider,host,ssh_port,username,private_key_encrypted,host_fingerprint,base_path,app_port,public_url,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [row.id,row.userId,row.name,row.provider,row.host,row.sshPort,row.username,row.privateKeyEncrypted,row.hostFingerprint,row.basePath,row.appPort,row.publicUrl,row.createdAt,row.updatedAt]);
  }
  async listByocConnections(userId:string):Promise<ByocConnection[]>{
    return (await this.rows('SELECT id,user_id AS "userId",name,provider,host,ssh_port AS "sshPort",username,private_key_encrypted AS "privateKeyEncrypted",host_fingerprint AS "hostFingerprint",base_path AS "basePath",app_port AS "appPort",public_url AS "publicUrl",created_at AS "createdAt",updated_at AS "updatedAt" FROM byoc_connections WHERE user_id=$1 ORDER BY created_at DESC',[userId])).map(connectionMap);
  }
  async getByocConnection(userId:string,id:string):Promise<ByocConnection|null>{
    const r=(await this.rows('SELECT id,user_id AS "userId",name,provider,host,ssh_port AS "sshPort",username,private_key_encrypted AS "privateKeyEncrypted",host_fingerprint AS "hostFingerprint",base_path AS "basePath",app_port AS "appPort",public_url AS "publicUrl",created_at AS "createdAt",updated_at AS "updatedAt" FROM byoc_connections WHERE user_id=$1 AND id=$2',[userId,id]))[0];
    return r?connectionMap(r):null;
  }
  async deleteByocConnection(userId:string,id:string):Promise<void>{
    await this.exec('DELETE FROM byoc_connections WHERE user_id=$1 AND id=$2',[userId,id]);
  }

}
