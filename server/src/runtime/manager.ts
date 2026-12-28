import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { Store,type BuildJob,type Project,type ProjectFile,type RuntimeApp } from '../db/store.js';
import { shellQuote } from '../lib/crypto.js';
import { deployOverSsh,runRemote } from '../byoc/ssh.js';
import { diagnoseDeploymentFailure } from '../deployment/diagnostics.js';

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
  async close():Promise<void>{}
  private result(app:RuntimeApp){return {status:app.status,url:app.publicUrl,projectId:app.projectId,port:app.status==='running'?app.port:null,provider:'byoc'};}
  async createProject(userId:string,name:string,description:string|null):Promise<Project>{
    const project=await this.db.createProject(userId,name.trim().slice(0,80),description);
    await this.db.saveFiles(project.id,starterFiles(project.name));return project;
  }
  async listProjects(userId:string){
    const projects=await this.db.listProjects(userId),apps=await this.db.listRuntimeByUser(userId);
    const byProject=new Map(apps.map(app=>[app.projectId,app]));
    return projects.map(p=>{const app=byProject.get(p.id);return {id:p.id,name:p.name,description:p.description,createdAt:p.createdAt,status:app?.status??'not-deployed',url:app?.publicUrl??null};});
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
    const previous=await this.db.getRuntimeByProject(userId,projectId),timestamp=now();
    const row:RuntimeApp={
      id:previous?.id??randomUUID(),userId,projectId,connectionId:connection.id,port:connection.appPort,processId:null,
      publicUrl:deployed.url,rootPath:connection.basePath+'/'+projectId.replace(/[^a-zA-Z0-9_-]/g,''),
      status:'running',lastRequestAt:timestamp,createdAt:previous?.createdAt??timestamp,updatedAt:timestamp
    };
    await this.db.saveRuntime(row);return this.result(row);
  }
  async stopApp(userId:string,projectId:string){
    const app=await this.db.getRuntimeByProject(userId,projectId);if(!app)return;
    if(app.connectionId){
      const connection=await this.db.getByocConnection(userId,app.connectionId);
      if(connection){const root=app.rootPath;await runRemote(this.config,connection,'if test -f '+shellQuote(root+'/.shipit.pid')+'; then kill $(cat '+shellQuote(root+'/.shipit.pid')+') 2>/dev/null || true; fi').catch(()=>{});}
    }
    app.status='stopped';app.lastRequestAt=null;app.updatedAt=now();await this.db.saveRuntime(app);
  }
  async getAppStatus(userId:string,projectId:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    const app=await this.db.getRuntimeByProject(userId,projectId);return {status:app?.status??'not-deployed',url:app?.publicUrl??null,port:app?.port??null};
  }
  async getLogs(userId:string,projectId:string){
    const app=await this.db.getRuntimeByProject(userId,projectId);if(!app||!app.connectionId)return 'No deployment exists.';
    const connection=await this.db.getByocConnection(userId,app.connectionId);if(!connection)return 'The connected server was removed.';
    const r=await runRemote(this.config,connection,'tail -n 200 '+shellQuote(app.rootPath+'/.shipit.log'));return r.output;
  }
  async buildApp(userId:string,projectId:string,connectionId?:string):Promise<BuildJob>{
    const started=now(),job:BuildJob={id:randomUUID(),userId,projectId,status:'running',logs:'Deploying to customer-owned infrastructure.',exitCode:null,startedAt:started,finishedAt:null,createdAt:started,updatedAt:started};
    await this.db.createBuildJob(job);
    try{const result=await this.startApp(userId,projectId,connectionId);job.status='succeeded';job.logs='Deployed to '+result.url;job.exitCode=0;}
    catch(e){job.status='failed';job.logs=e instanceof Error?e.message:'Deployment failed.';job.exitCode=1;}
    job.finishedAt=now();job.updatedAt=job.finishedAt;await this.db.updateBuildJob(job);return job;
  }
  async getBuildJob(userId:string,id:string){const job=await this.db.getBuildJob(userId,id);if(!job)throw new Error('Build job not found.');return job;}
  async rollbackApp(userId:string,projectId:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    const app=await this.db.getRuntimeByProject(userId,projectId);if(!app?.connectionId)throw new Error('No previous deployment is available to roll back.');
    const connection=await this.db.getByocConnection(userId,app.connectionId);if(!connection)throw new Error('The deployment server connection no longer exists.');
    const root=app.rootPath;
    const startCommand='cd '+shellQuote(root)+' && export PORT='+connection.appPort+'; if node -e \"const p=require(\'./package.json\');process.exit(p.scripts&&p.scripts.start?0:1)\"; then npm run start; else node server.js; fi';
    const command='cd '+shellQuote(root)+' && backup=$(ls -1t .shipit-backup-*.tar.gz 2>/dev/null | head -n1) && test -n \"$backup\" && (test -f .shipit.pid && kill $(cat .shipit.pid) 2>/dev/null || true) && tar -xzf \"$backup\" -C '+shellQuote(root)+' && (nohup sh -c '+shellQuote(startCommand)+' > .shipit.log 2>&1 < /dev/null & echo $! > .shipit.pid) && sleep 2 && curl -fsS --max-time 5 http://127.0.0.1:'+connection.appPort+'/ >/dev/null';
    const result=await runRemote(this.config,connection,command);
    if(result.code!==0)throw new Error('Rollback failed: '+result.output.slice(-3000));
    app.status='running';app.updatedAt=now();app.lastRequestAt=app.updatedAt;await this.db.saveRuntime(app);
    return {status:'rolled_back',projectId,url:app.publicUrl,output:result.output};
  }
  async diagnoseDeployment(userId:string,projectId:string){
    const project=await this.db.getProject(userId,projectId);if(!project)throw new Error('Project not found.');
    const jobs=await this.db.listBuildJobs(userId,50);
    const latest=jobs.find(job=>job.projectId===projectId);
    if(!latest)throw new Error('No deployment attempts exist for this project yet.');
    return {jobId:latest.id,status:latest.status,diagnosis:diagnoseDeploymentFailure(latest.logs),logs:latest.logs};
  }
  async prepareServer(userId:string,connectionId:string){
    const connection=await this.db.getByocConnection(userId,connectionId);if(!connection)throw new Error('Infrastructure connection not found.');
    const command='if command -v apt-get >/dev/null 2>&1; then sudo apt-get update && sudo apt-get install -y nodejs npm caddy curl; elif command -v dnf >/dev/null 2>&1; then sudo dnf install -y nodejs npm caddy curl; else echo "Unsupported Linux package manager; install Node.js, npm, Caddy and curl manually."; exit 2; fi';
    const result=await runRemote(this.config,connection,command);
    if(result.code!==0)throw new Error('Server preparation failed. Ensure the deployment user has permission to run the package manager with sudo. '+result.output.slice(-3000));
    return {ok:true,connectionId,installed:['nodejs','npm','caddy','curl'],output:result.output};
  }
  async configureDomain(userId:string,connectionId:string,domain:string,port:number){
    const connection=await this.db.getByocConnection(userId,connectionId);if(!connection)throw new Error('Infrastructure connection not found.');
    const normalized=domain.toLowerCase().replace(/\\.$/,'');
    if(normalized.length>253||!normalized.includes('.')||!normalized.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))throw new Error('Provide a valid public DNS hostname.');
    if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Application port must be between 1024 and 65535.');
    const block=normalized+' {\\n  reverse_proxy 127.0.0.1:'+port+'\\n}';
    const command='if ! command -v caddy >/dev/null 2>&1; then echo "Caddy is not installed; run prepare_server first."; exit 2; fi; if sudo grep -Fq '+shellQuote(normalized+' {')+' /etc/caddy/Caddyfile; then echo "A Caddy site for this hostname already exists."; exit 3; fi; printf %b '+shellQuote(block+'\\n')+' | sudo tee -a /etc/caddy/Caddyfile >/dev/null && sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy';
    const result=await runRemote(this.config,connection,command);
    if(result.code!==0)throw new Error('Domain setup failed. Confirm DNS points to this server, ports 80/443 are open, Caddy is installed, and the SSH user has sudo access. '+result.output.slice(-3000));
    return {ok:true,domain:normalized,httpsUrl:'https://'+normalized,port,notes:'Caddy will obtain and renew TLS certificates automatically once public DNS resolves to this server and inbound ports 80/443 are reachable.'};
  }
  async inspectServer(userId:string,connectionId:string){
    const connection=await this.db.getByocConnection(userId,connectionId);if(!connection)throw new Error('Infrastructure connection not found.');
    const command="printf 'SHIPIT_METRICS\\n'; uptime; printf '\\\\nMEMORY\\n'; free -m; printf '\\\\nDISK\\n'; df -h /; printf '\\\\nNODE\\n'; node --version 2>/dev/null || true; printf '\\\\nDOCKER\\n'; docker --version 2>/dev/null || true";
    const result=await runRemote(this.config,connection,command);
    return {connection:{id:connection.id,name:connection.name,provider:connection.provider,host:connection.host},checkedAt:now(),healthy:result.code===0,output:result.output};
  }
  async getUsage(userId:string){
    return {plan:await this.db.getPlan(userId),projects:await this.db.countProjects(userId),connections:(await this.db.listByocConnections(userId)).length,
      deployedApps:(await this.db.listRuntimeByUser(userId)).filter(a=>a.status==='running').length,computeBilling:'Customer pays their cloud provider directly. Ship It does not provide or meter compute.'};
  }
}
