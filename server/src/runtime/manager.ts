import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { Store, type BuildJob, type PlanId, type Project, type ProjectFile, type RuntimeApp } from '../db/store.js';
import { decrypt,encrypt,randomToken,sha256,shellQuote } from '../lib/crypto.js';
import { DaytonaClient } from './daytona.js';
import { runtimeResourcesForPlan } from './resources.js';

const now=()=>new Date().toISOString();
const monthNow=()=>now().slice(0,7);
const starterFiles=(name:string):ProjectFile[]=>[
  {path:'package.json',content:JSON.stringify({
    name:name.toLowerCase().replace(/[^a-z0-9-]+/g,'-').slice(0,50)||'shipit-app',
    version:'1.0.0',private:true,
    scripts:{start:'node server.js',build:"node -e \"console.log('Build complete')\""}
  },null,2)},
  {path:'server.js',content:[
    "const http = require('node:http');",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const root = path.join(__dirname, 'public');",
    "const mime = {'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};",
    "http.createServer((req,res)=>{let pathname;try{pathname=decodeURIComponent((req.url||'/').split('?')[0]);}catch{res.writeHead(400).end('Bad request');return;}if(pathname==='/'||pathname.endsWith('/'))pathname+='index.html';const file=path.resolve(root,'.'+pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403).end('Forbidden');return;}fs.readFile(file,(err,data)=>{if(err){res.writeHead(404).end('Not found');return;}res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream','x-content-type-options':'nosniff'}).end(data);});}).listen(Number(process.env.PORT)||3000,'0.0.0.0',()=>console.log('App listening on '+(process.env.PORT||3000)));"
  ].join('\n')},
  {path:'public/index.html',content:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+name+'</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090d17;color:#edf3ff;font:16px system-ui}.card{width:min(680px,calc(100% - 36px));padding:42px;border:1px solid #27354b;border-radius:22px;background:#111a2a}h1{font-size:clamp(28px,5vw,44px);margin:0 0 12px}p{color:#a9b8ce;line-height:1.7}.pill{display:inline-block;padding:6px 10px;border-radius:99px;background:#19362e;color:#7be0b0;font-size:12px}</style></head><body><main class="card"><span class="pill">LIVE ON SHIP IT</span><h1>Your app is running.</h1><p>This is the starter project. Edit <code>public/index.html</code> or replace the files in the builder to make it yours.</p></main></body></html>'}
];

function validateFiles(files:ProjectFile[]):ProjectFile[]{
  if(files.length<1||files.length>100)throw new Error('Provide between 1 and 100 files.');
  let total=0;const seen=new Set<string>();
  return files.map(file=>{
    const path=file.path.replace(/\\/g,'/').replace(/^\.\//,'');
    if(!path||path.startsWith('/')||path.split('/').some(s=>s==='..'||s==='')||path.includes('\0'))throw new Error('Unsafe file path: '+file.path);
    if(path==='.env'||path.startsWith('.env.')||path.split('/').some(s=>s==='.git'||s==='.ssh'))throw new Error('Protected file path: '+path);
    if(seen.has(path))throw new Error('Duplicate file path: '+path);seen.add(path);
    if(typeof file.content!=='string')throw new Error('File content must be text.');
    const size=Buffer.byteLength(file.content);
    if(size>1024*1024)throw new Error('Each file must be under 1 MiB.');
    total+=size;if(total>4*1024*1024)throw new Error('Project source is limited to 4 MiB.');
    return {path,content:file.content};
  });
}

type RuntimeResult={status:string;url:string|null;projectId:string;port:number|null;cpu:number;memoryGb:number};
export class RuntimeManager {
  private readonly daytona:DaytonaClient;
  private reaper:ReturnType<typeof setInterval>|null=null;
  private readonly startLocks=new Map<string,Promise<RuntimeApp>>();
  private allocationQueue:Promise<void>=Promise.resolve();
  private buildRunning=false;

  constructor(private readonly config:Config,private readonly db:Store){
    this.daytona=new DaytonaClient(config);
  }
  startReaper():void {
    if(this.reaper)return;
    this.reaper=setInterval(()=>{void this.reapIdle().catch(e=>console.error('Idle reaper:',e));},30_000);
    this.reaper.unref?.();
    void this.reapIdle().catch(e=>console.error('Initial runtime reconciliation:',e));
  }
  async close():Promise<void>{if(this.reaper)clearInterval(this.reaper);this.reaper=null;}

  private async withAllocationLock<T>(fn:()=>Promise<T>):Promise<T>{
    let release!:()=>void;const previous=this.allocationQueue;
    this.allocationQueue=new Promise<void>(resolve=>{release=resolve;});
    await previous;try{return await fn();}finally{release();}
  }
  private appUrl(token:string):string{return this.config.appUrl.replace(/\/+$/,'')+'/app/'+token;}
  private runtimeResult(app:RuntimeApp):RuntimeResult{
    return {status:app.status,url:this.appUrl(decrypt(this.config.encryptionKey,app.publicTokenEncrypted)),
      projectId:app.projectId,port:app.status==='running'?app.port:null,
      cpu:app.status==='running'?app.runtimeCpu:0,
      memoryGb:app.status==='running'?app.runtimeMemoryGb:0};
  }

  async createProject(userId:string,name:string,description:string|null):Promise<Project>{
    const plan=await this.db.getPlan(userId);
    const limits:Record<PlanId,number>={free:1,pro:10,studio:50};
    if(await this.db.countProjects(userId)>=limits[plan])throw new Error('Project limit reached for your '+plan+' plan.');
    const project=await this.db.createProject(userId,name.trim().slice(0,80),description);
    await this.db.saveFiles(project.id,starterFiles(project.name));
    return project;
  }
  async listProjects(userId:string){
    const projects=await this.db.listProjects(userId);
    const apps=await this.db.listRuntimeByUser(userId);
    const byProject=new Map(apps.map(app=>[app.projectId,app]));
    return projects.map(p=>{
      const app=byProject.get(p.id);
      return {id:p.id,name:p.name,description:p.description,createdAt:p.createdAt,
        status:app?.status??'stopped',url:app?this.appUrl(decrypt(this.config.encryptionKey,app.publicTokenEncrypted)):null};
    });
  }
  async getProjectFiles(userId:string,projectId:string):Promise<{project:Project;files:ProjectFile[]}>{
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    return {project,files:await this.db.listFiles(projectId)};
  }
  async saveProjectFiles(userId:string,projectId:string,files:ProjectFile[]):Promise<void>{
    if(!await this.db.getProject(userId,projectId))throw new Error('Project not found.');
    await this.db.saveFiles(projectId,validateFiles(files));
  }
  async deleteProject(userId:string,projectId:string):Promise<void>{
    const app=await this.db.getRuntimeByProject(userId,projectId);
    if(app?.sandboxId)await this.daytona.deleteSandbox(app.sandboxId).catch(()=>{});
    await this.db.deleteProject(userId,projectId);
  }

  async startApp(userId:string,projectId:string):Promise<RuntimeResult>{
    const key=userId+':'+projectId;
    const current=this.startLocks.get(key);
    if(current)return this.runtimeResult(await current);
    const task=this.startAppInternal(userId,projectId);
    this.startLocks.set(key,task);
    try{return this.runtimeResult(await task);}finally{this.startLocks.delete(key);}
  }
  private async startAppInternal(userId:string,projectId:string):Promise<RuntimeApp>{
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    let app=await this.db.getRuntimeByProject(userId,projectId);
    if(app?.status==='running'&&app.sandboxId&&app.previewUrl)return app;
    const token=app?decrypt(this.config.encryptionKey,app.publicTokenEncrypted):randomToken(32);
    const timestamp=now();
    const resources=runtimeResourcesForPlan(await this.db.getPlan(userId));
    const row:RuntimeApp={
      id:app?.id??randomUUID(),userId,projectId,sandboxId:null,port:this.config.daytonaAppPort,processId:null,
      runtimeCpu:resources.cpu,runtimeMemoryGb:resources.memoryGb,
      publicTokenHash:app?.publicTokenHash??sha256(token),
      publicTokenEncrypted:app?.publicTokenEncrypted??encrypt(this.config.encryptionKey,token),
      previewUrl:null,previewTokenEncrypted:null,rootPath:'shipit-'+projectId.replace(/[^a-zA-Z0-9_-]/g,''),
      status:'starting',lastRequestAt:timestamp,createdAt:app?.createdAt??timestamp,updatedAt:timestamp
    };
    await this.withAllocationLock(async()=>{
      const active=await this.db.listActiveRuntime();
      if(active.some(a=>a.projectId===projectId))return;
      if(active.length>=this.config.daytonaMaxActiveApps)throw new Error('All '+this.config.daytonaMaxActiveApps+' runtime slots are in use. Stop an app or wait for an idle slot.');
      await this.db.saveRuntime(row);
    });
    let sandboxId:string|null=null;
    try{
      const sandbox=await this.daytona.createSandbox('shipit-'+projectId.slice(0,8),{
        cpu:row.runtimeCpu,memory:row.runtimeMemoryGb,disk:this.config.daytonaRuntimeDiskGb
      });
      sandboxId=sandbox.id;row.sandboxId=sandbox.id;row.updatedAt=now();await this.db.saveRuntime(row);
      const files=await this.db.listFiles(projectId);
      if(!files.length)throw new Error('Project has no source files.');
      await this.writeFiles(sandbox.id,row.rootPath,files);
      const install=await this.daytona.execute(sandbox.id,
        'cd '+shellQuote(row.rootPath)+' && npm install --no-audit --no-fund','/workspace',600);
      if(install.exitCode!==0)throw new Error('npm install failed: '+install.result.slice(-2000));
      const packageFile=files.find(f=>f.path==='package.json');
      let startCommand='node server.js';
      if(packageFile){
        let parsed:unknown;try{parsed=JSON.parse(packageFile.content);}catch{throw new Error('package.json contains invalid JSON.');}
        const scripts=(parsed as {scripts?:Record<string,unknown>}).scripts??{};
        if(typeof scripts.start==='string'&&scripts.start.trim())startCommand='npm run start';
      }
      const logFile=row.rootPath+'/.shipit.log';
      const command='nohup sh -c '+shellQuote('cd '+shellQuote(row.rootPath)+' && PORT='+this.config.daytonaAppPort+' '+startCommand)+
        ' > '+shellQuote(logFile)+' 2>&1 < /dev/null & echo $!';
      const started=await this.daytona.execute(sandbox.id,command,'/workspace',15);
      if(started.exitCode!==0)throw new Error('Could not start app process: '+started.result.slice(-1200));
      row.processId=started.result.trim().split(/\s+/).pop()??null;
      const preview=await this.daytona.getPreview(sandbox.id,this.config.daytonaAppPort);
      let reachable=false;
      for(let attempt=0;attempt<20;attempt++){
        try{
          const health=await fetch(preview.url,{headers:{'x-daytona-preview-token':preview.token},signal:AbortSignal.timeout(2500)});
          if(health.status<500){reachable=true;break;}
        }catch{/* app process may still be booting */}
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
      if(!reachable)throw new Error('The app process did not respond on port '+this.config.daytonaAppPort+' within 20 seconds. Check that the start script listens on 0.0.0.0 and respects PORT.');
      row.previewUrl=preview.url;row.previewTokenEncrypted=encrypt(this.config.encryptionKey,preview.token);
      row.status='running';row.lastRequestAt=now();row.updatedAt=row.lastRequestAt;
      await this.db.saveRuntime(row);
      return row;
    }catch(error){
      if(sandboxId)await this.daytona.deleteSandbox(sandboxId).catch(()=>{});
      row.sandboxId=null;row.previewUrl=null;row.previewTokenEncrypted=null;row.status='error';row.updatedAt=now();
      await this.db.saveRuntime(row);
      throw error;
    }
  }
  private async writeFiles(sandboxId:string,root:string,files:ProjectFile[]):Promise<void>{
    const prepared=await this.daytona.execute(sandboxId,'mkdir -p '+shellQuote(root),'/workspace',30);
    if(prepared.exitCode!==0)throw new Error('Could not prepare project workspace: '+prepared.result);
    for(const file of validateFiles(files)){
      const target=root+'/'+file.path;
      const directory=target.slice(0,target.lastIndexOf('/'));
      const data=Buffer.from(file.content,'utf8').toString('base64');
      const command='mkdir -p '+shellQuote(directory)+' && printf %s '+shellQuote(data)+' | base64 -d > '+shellQuote(target);
      const result=await this.daytona.execute(sandboxId,command,'/workspace',30);
      if(result.exitCode!==0)throw new Error('Could not upload '+file.path+': '+result.result.slice(-800));
    }
  }

  async stopApp(userId:string,projectId:string):Promise<void>{
    const app=await this.db.getRuntimeByProject(userId,projectId);if(!app)return;
    if(app.sandboxId)await this.daytona.deleteSandbox(app.sandboxId).catch(e=>console.warn('Daytona cleanup:',e));
    app.sandboxId=null;app.processId=null;app.previewUrl=null;app.previewTokenEncrypted=null;
    app.status='stopped';app.lastRequestAt=null;app.updatedAt=now();await this.db.saveRuntime(app);
  }
  async getAppStatus(userId:string,projectId:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    const app=await this.db.getRuntimeByProject(userId,projectId);
    if(!app)return {status:'stopped',url:null,port:null};
    return {status:app.status,url:this.appUrl(decrypt(this.config.encryptionKey,app.publicTokenEncrypted)),port:app.status==='running'?app.port:null};
  }
  async getLogs(userId:string,projectId:string):Promise<string>{
    const app=await this.db.getRuntimeByProject(userId,projectId);
    if(!app||app.status!=='running'||!app.sandboxId)return 'App is not running.';
    const r=await this.daytona.execute(app.sandboxId,'cd '+shellQuote(app.rootPath)+' && tail -n 200 .shipit.log','/workspace',20);
    return r.result;
  }

  async proxyRequest(token:string,request:Request):Promise<Response>{
    if(!/^[A-Za-z0-9_-]{32,128}$/.test(token))return new Response('Not found',{status:404});
    let app=await this.db.getRuntimeByTokenHash(sha256(token));
    if(!app)return new Response('Not found',{status:404});
    if(app.status!=='running'||!app.previewUrl||!app.previewTokenEncrypted){
      try{await this.startApp(app.userId,app.projectId);}catch(e){return new Response('App could not start: '+(e instanceof Error?e.message:'runtime error'),{status:503,headers:{'retry-after':'10'}});}
      app=await this.db.getRuntimeByProject(app.userId,app.projectId);
    }
    if(!app?.previewUrl||!app.previewTokenEncrypted)return new Response('App is starting',{status:503,headers:{'retry-after':'5'}});
    app.lastRequestAt=now();app.updatedAt=app.lastRequestAt;await this.db.saveRuntime(app);
    const requestUrl=new URL(request.url);
    const base='/app/'+token;
    const remainder=requestUrl.pathname.slice(base.length)||'/';
    const safePath='/'+remainder.replace(/^\/+/, '');
    const previewOrigin=new URL(app.previewUrl).origin;
    const target=new URL(safePath+requestUrl.search,app.previewUrl);
    if(target.origin!==previewOrigin)return new Response('Invalid app path',{status:400});
    const headers=new Headers(request.headers);
    headers.delete('host');headers.delete('content-length');headers.delete('connection');
    headers.set('x-daytona-preview-token',decrypt(this.config.encryptionKey,app.previewTokenEncrypted));
    headers.set('x-forwarded-host',requestUrl.host);
    const init:RequestInit={method:request.method,headers,redirect:'manual'};
    if(!['GET','HEAD'].includes(request.method)&&request.body){
      Object.assign(init,{body:request.body,duplex:'half'});
    }
    try{
      const upstream=await fetch(target,init);
      const responseHeaders=new Headers(upstream.headers);
      responseHeaders.delete('transfer-encoding');responseHeaders.delete('connection');
      responseHeaders.delete('content-length');
      responseHeaders.set('cache-control','no-store');
      const prefix='/app/'+token+'/';
      const location=responseHeaders.get('location');
      if(location){
        try{
          const resolved=new URL(location,target);
          if(resolved.host===new URL(app.previewUrl).host){
            responseHeaders.set('location',this.appUrl(token)+resolved.pathname+resolved.search+resolved.hash);
          }
        }catch{/* preserve the upstream Location header */}
      }
      const cookieHeaders=upstream.headers as Headers&{getSetCookie?:()=>string[]};
      const cookies=cookieHeaders.getSetCookie?.()??[];
      if(cookies.length){
        responseHeaders.delete('set-cookie');
        for(const cookie of cookies){
          const parts=cookie.split(';').map(part=>part.trim()).filter(Boolean);
          const kept=parts.filter(part=>!part.toLowerCase().startsWith('domain='));
          const pathIndex=kept.findIndex(part=>part.toLowerCase().startsWith('path='));
          if(pathIndex>=0){
            const cookiePath=kept[pathIndex]!.slice(5)||'/';
            kept.splice(pathIndex,1);
            const scoped=cookiePath.startsWith('/app/'+token)?cookiePath:prefix+cookiePath.replace(/^\/+/, '');
            kept.push('Path='+scoped);
          }else{
            kept.push('Path='+prefix);
          }
          responseHeaders.append('set-cookie',kept.join('; '));
        }
      }
      if(request.method==='HEAD'||upstream.body===null){
        return new Response(null,{status:upstream.status,statusText:upstream.statusText,headers:responseHeaders});
      }
      const contentType=(responseHeaders.get('content-type')??'').toLowerCase();
      if(contentType.includes('text/html')||contentType.includes('text/css')){
        let body=await upstream.text();
        if(contentType.includes('text/html')){
          const lower=body.toLowerCase();
          if(!lower.includes('<base')){
            const headStart=lower.indexOf('<head');
            if(headStart>=0){
              const headEnd=body.indexOf('>',headStart);
              if(headEnd>=0)body=body.slice(0,headEnd+1)+'<base href="'+prefix+'">'+body.slice(headEnd+1);
            }
          }
          for(const attribute of ['src','href','action','poster']){
            body=body.split(attribute+'="/').join(attribute+'="'+prefix);
            body=body.split(attribute+"='/").join(attribute+"='"+prefix);
          }
        }else{
          body=body.split('url(/').join('url('+prefix);
          body=body.split("url('/").join("url('"+prefix);
          body=body.split('url("/').join('url("'+prefix);
          body=body.split('@import "/').join('@import "'+prefix);
          body=body.split("@import '/").join("@import '"+prefix);
        }
        responseHeaders.delete('content-length');
        return new Response(body,{status:upstream.status,statusText:upstream.statusText,headers:responseHeaders});
      }
      return new Response(upstream.body,{status:upstream.status,statusText:upstream.statusText,headers:responseHeaders});
    }catch{return new Response('Runtime upstream unavailable',{status:502});}
  }

  async reapIdle():Promise<void>{
    const cutoff=Date.now()-this.config.daytonaIdleMinutes*60_000;
    const active=await this.db.listActiveRuntime();
    for(const app of active){
      if(app.status!=='running')continue;
      const last=Date.parse(app.lastRequestAt??app.updatedAt);
      if(Number.isFinite(last)&&last<cutoff)await this.stopApp(app.userId,app.projectId);
    }
  }

  async buildApp(userId:string,projectId:string):Promise<BuildJob>{
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    if(this.buildRunning)throw new Error('The shared build worker is busy. Retry shortly.');
    const plan=await this.db.getPlan(userId);
    const allowance=this.config.buildMinutes[plan]*60;
    const month=monthNow();const used=await this.db.getBuildSeconds(userId,month);
    const remaining=Math.max(0,allowance-used);
    if(remaining<1)throw new Error('Monthly build-minute allowance exhausted.');
    this.buildRunning=true;
    const started=now();
    const job:BuildJob={id:randomUUID(),userId,projectId,status:'running',logs:'Build started.',exitCode:null,billedSeconds:0,startedAt:started,finishedAt:null,createdAt:started,updatedAt:started};
    let sandboxId:string|null=null;let exitCode=1;let logs='';
    const startedMs=Date.now();
    try{
      await this.db.createBuildJob(job);
      const files=await this.db.listFiles(projectId);
      const sandbox=await this.daytona.createSandbox('shipit-build-'+job.id.slice(0,8),{
        cpu:this.config.daytonaBuildCpu,memory:this.config.daytonaBuildMemoryGb,disk:this.config.daytonaBuildDiskGb
      });
      sandboxId=sandbox.id;
      const buildRoot='build-'+job.id;
      await this.writeFiles(sandboxId,buildRoot,files);
      const install=await this.daytona.execute(sandboxId,'cd '+shellQuote(buildRoot)+' && npm install --no-audit --no-fund','/workspace',Math.min(600,remaining));
      logs=install.result;
      if(install.exitCode!==0){exitCode=install.exitCode;throw new Error('npm install failed.');}
      const secondsAfterInstall=Math.ceil((Date.now()-startedMs)/1000);
      const remainingAfterInstall=remaining-secondsAfterInstall;
      if(remainingAfterInstall<1)throw new Error('Monthly build-minute allowance reached during dependency installation.');
      const build=await this.daytona.execute(sandboxId,'cd '+shellQuote(buildRoot)+' && npm run build','/workspace',Math.min(1800,remainingAfterInstall));
      logs+='\n'+build.result;exitCode=build.exitCode;
      if(exitCode!==0)throw new Error('npm run build exited with code '+exitCode+'.');
      job.status='succeeded';
    }catch(e){
      job.status='failed';logs+='\n'+(e instanceof Error?e.message:'Build failed');
    }finally{
      const seconds=Math.min(remaining,Math.max(1,Math.ceil((Date.now()-startedMs)/1000)));
      await this.db.addBuildSeconds(userId,month,seconds);
      job.logs=logs.slice(-30_000);job.exitCode=exitCode;job.billedSeconds=seconds;
      job.finishedAt=now();job.updatedAt=job.finishedAt;
      await this.db.updateBuildJob(job);
      if(sandboxId)await this.daytona.deleteSandbox(sandboxId).catch(e=>console.warn('Build sandbox cleanup:',e));
      this.buildRunning=false;
    }
    return job;
  }
  async getBuildJob(userId:string,id:string):Promise<BuildJob>{
    const job=await this.db.getBuildJob(userId,id);if(!job)throw new Error('Build job not found.');return job;
  }
  async getUsage(userId:string){
    const plan=await this.db.getPlan(userId);const month=monthNow();
    const used=await this.db.getBuildSeconds(userId,month);
    const running=(await this.db.listRuntimeByUser(userId)).filter(a=>a.status==='running').length;
    const globalRunning=(await this.db.listActiveRuntime()).filter(a=>a.status==='running').length;
    const resources=runtimeResourcesForPlan(plan);
    return {plan,month,buildMinutesUsed:Math.ceil(used/60),buildMinutesLimit:this.config.buildMinutes[plan],
      buildMinutesRemaining:Math.max(0,this.config.buildMinutes[plan]-Math.ceil(used/60)),runningApps:running,
      globalRunningApps:globalRunning,globalRuntimeLimit:this.config.daytonaMaxActiveApps,
      runtimeCpu:resources.cpu,runtimeMemoryGb:resources.memoryGb};
  }
}
