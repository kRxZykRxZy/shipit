import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { Store,type BuildJob,type Project,type ProjectFile,type RuntimeApp } from '../db/store.js';
import { encrypt,randomToken,sha256,shellQuote } from '../lib/crypto.js';
import { deployOverSsh,runRemote } from '../byoc/ssh.js';

const now=()=>new Date().toISOString();
const starterFiles=(name:string):ProjectFile[]=>[
  {path:'package.json',content:JSON.stringify({name:name.toLowerCase().replace(/[^a-z0-9-]+/g,'-').slice(0,50)||'shipit-app',version:'1.0.0',private:true,scripts:{start:'node server.js',build:"node -e \"console.log('Build complete')\""}},null,2)},
  {path:'server.js',content:"const http=require('node:http');http.createServer((req,res)=>{res.writeHead(200,{'content-type':'text/plain'});res.end('Your app is deployed with Ship It BYOC.');}).listen(Number(process.env.PORT)||3000,'0.0.0.0');"},
  {path:'public/index.html',content:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+name+'</title></head><body><h1>'+name+'</h1><p>Deployed to your own infrastructure with Ship It.</p></body></html>'}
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
    const size=Buffer.byteLength(file.content);if(size>1024*1024)throw new Error('Each file must be under 1 MiB.');
    total+=size;if(total>4*1024*1024)throw new Error('Project source is limited to 4 MiB.');
    return {path,content:file.content};
  });
}
export class RuntimeManager {
  constructor(private readonly config:Config,private readonly db:Store){}
  startReaper():void{}
  async close():Promise<void>{}
  private result(app:RuntimeApp){return {status:app.status,url:app.previewUrl,projectId:app.projectId,port:app.status==='running'?app.port:null,provider:'byoc'};}
  async createProject(userId:string,name:string,description:string|null):Promise<Project>{
    const plan=await this.db.getPlan(userId),limits={free:3,pro:25,studio:100};
    if(await this.db.countProjects(userId)>=limits[plan])throw new Error('Project limit reached for your '+plan+' plan.');
    const project=await this.db.createProject(userId,name.trim().slice(0,80),description);
    await this.db.saveFiles(project.id,starterFiles(project.name));return project;
  }
  async listProjects(userId:string){
    const projects=await this.db.listProjects(userId),apps=await this.db.listRuntimeByUser(userId);
    const byProject=new Map(apps.map(app=>[app.projectId,app]));
    return projects.map(p=>{const app=byProject.get(p.id);return {id:p.id,name:p.name,description:p.description,createdAt:p.createdAt,status:app?.status??'not-deployed',url:app?.previewUrl??null};});
  }
  async getProjectFiles(userId:string,projectId:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    return {project,files:await this.db.listFiles(projectId)};
  }
  async saveProjectFiles(userId:string,projectId:string,files:ProjectFile[]){
    if(!await this.db.getProject(userId,projectId))throw new Error('Project not found.');
    await this.db.saveFiles(projectId,validateFiles(files));
  }
  async deleteProject(userId:string,projectId:string){await this.stopApp(userId,projectId);await this.db.deleteProject(userId,projectId);}
  async startApp(userId:string,projectId:string,connectionId?:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    const connections=await this.db.listByocConnections(userId);if(!connections.length)throw new Error('Connect an AWS, Google Cloud or custom SSH server in Settings before deploying.');
    const connection=connectionId?connections.find(item=>item.id===connectionId):connections[0];
    if(!connection)throw new Error('Selected BYOC connection was not found.');
    const files=await this.db.listFiles(projectId);
    const deployed=await deployOverSsh(this.config,connection,projectId,files);
    const previous=await this.db.getRuntimeByProject(userId,projectId),token=previous?null:randomToken(32),timestamp=now();
    const row:RuntimeApp={
      id:previous?.id??randomUUID(),userId,projectId,sandboxId:connection.id,port:connection.appPort,processId:null,
      runtimeCpu:0,runtimeMemoryGb:0,publicTokenHash:previous?.publicTokenHash??sha256(token!),
      publicTokenEncrypted:previous?.publicTokenEncrypted??encrypt(this.config.encryptionKey,token!),
      previewUrl:deployed.url,previewTokenEncrypted:null,rootPath:connection.basePath+'/'+projectId.replace(/[^a-zA-Z0-9_-]/g,''),
      status:'running',lastRequestAt:timestamp,createdAt:previous?.createdAt??timestamp,updatedAt:timestamp
    };
    await this.db.saveRuntime(row);return this.result(row);
  }
  async stopApp(userId:string,projectId:string){
    const app=await this.db.getRuntimeByProject(userId,projectId);if(!app)return;
    if(app.sandboxId){
      const connection=await this.db.getByocConnection(userId,app.sandboxId);
      if(connection){const root=app.rootPath;await runRemote(this.config,connection,'if test -f '+shellQuote(root+'/.shipit.pid')+'; then kill $(cat '+shellQuote(root+'/.shipit.pid')+') 2>/dev/null || true; fi').catch(()=>{});}
    }
    app.status='stopped';app.lastRequestAt=null;app.updatedAt=now();await this.db.saveRuntime(app);
  }
  async getAppStatus(userId:string,projectId:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    const app=await this.db.getRuntimeByProject(userId,projectId);return {status:app?.status??'not-deployed',url:app?.previewUrl??null,port:app?.port??null};
  }
  async getLogs(userId:string,projectId:string){
    const app=await this.db.getRuntimeByProject(userId,projectId);if(!app||!app.sandboxId)return 'No deployment exists.';
    const connection=await this.db.getByocConnection(userId,app.sandboxId);if(!connection)return 'The connected server was removed.';
    const r=await runRemote(this.config,connection,'tail -n 200 '+shellQuote(app.rootPath+'/.shipit.log'));return r.output;
  }
  async proxyRequest():Promise<Response>{return new Response('Ship It BYOC deployments are hosted directly on your infrastructure.',{status:410});}
  async reapIdle():Promise<void>{}
  async buildApp(userId:string,projectId:string,connectionId?:string):Promise<BuildJob>{
    const started=now(),job:BuildJob={id:randomUUID(),userId,projectId,status:'running',logs:'Deploying to customer-owned infrastructure.',exitCode:null,billedSeconds:0,startedAt:started,finishedAt:null,createdAt:started,updatedAt:started};
    await this.db.createBuildJob(job);
    try{const result=await this.startApp(userId,projectId,connectionId);job.status='succeeded';job.logs='Deployed to '+result.url;job.exitCode=0;}
    catch(e){job.status='failed';job.logs=e instanceof Error?e.message:'Deployment failed.';job.exitCode=1;}
    job.finishedAt=now();job.updatedAt=job.finishedAt;await this.db.updateBuildJob(job);return job;
  }
  async getBuildJob(userId:string,id:string){const job=await this.db.getBuildJob(userId,id);if(!job)throw new Error('Build job not found.');return job;}
  async getUsage(userId:string){
    return {plan:await this.db.getPlan(userId),projects:await this.db.countProjects(userId),connections:(await this.db.listByocConnections(userId)).length,
      deployedApps:(await this.db.listRuntimeByUser(userId)).filter(a=>a.status==='running').length,computeBilling:'Customer pays their cloud provider directly. Ship It does not provide or meter compute.'};
  }
}
