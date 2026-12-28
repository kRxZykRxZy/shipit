import type { Config } from '../config.js';

export interface Sandbox { id:string; state:string; }
export interface CommandResult { result:string; exitCode:number; }
export interface PreviewInfo { url:string; token:string; }

export class DaytonaClient {
  constructor(private readonly config:Config) {}

  private async control<T>(path:string,init:RequestInit={}):Promise<T> {
    if(!this.config.daytonaApiKey)throw new Error('DAYTONA_API_KEY is not configured.');
    const response=await fetch(new URL(path,this.config.daytonaApiBase),{
      ...init,
      headers:{
        Authorization:'Bearer '+this.config.daytonaApiKey,
        Accept:'application/json',
        ...(init.body?{'Content-Type':'application/json'}:{}),
        ...init.headers
      },
      signal:AbortSignal.timeout(30_000)
    });
    const text=await response.text();
    let payload:unknown={};
    try{payload=text?JSON.parse(text):{};}catch{payload={raw:text};}
    if(!response.ok)throw new Error('Daytona control API '+response.status+': '+JSON.stringify(payload).slice(0,1200));
    return payload as T;
  }

  async createSandbox(name:string,resources:{cpu:number;memory:number;disk:number}):Promise<Sandbox> {
    const dockerfileContent=[
      'FROM '+this.config.daytonaImage,
      'ENV NODE_ENV=production',
      'WORKDIR /workspace',
      'RUN node --version && npm --version'
    ].join('\\n')+'\\n';
    const payload:Record<string,unknown>={
      name,
      buildInfo:{dockerfileContent},
      cpu:resources.cpu,
      memory:resources.memory,
      disk:resources.disk,
      autoStopInterval:0,
      autoDeleteInterval:0
    };
    if(this.config.daytonaTarget)payload.target=this.config.daytonaTarget;
    const created=await this.control<Record<string,unknown>>('/api/sandbox',{
      method:'POST',body:JSON.stringify(payload)
    });
    const id=String(created.id??created.sandboxId??created.sandbox_id??'');
    if(!id)throw new Error('Daytona did not return a sandbox ID.');
    const deadline=Date.now()+180_000;
    let state=String(created.state??'pending').toLowerCase();
    while(Date.now()<deadline){
      if(['started','running'].includes(state))return {id,state};
      if(['error','failed','stopped','deleted'].includes(state))throw new Error('Daytona sandbox entered state: '+state);
      await new Promise(resolve=>setTimeout(resolve,1500));
      const current=await this.control<Record<string,unknown>>('/api/sandbox/'+encodeURIComponent(id));
      state=String(current.state??current.status??state).toLowerCase();
    }
    throw new Error('Timed out waiting for Daytona sandbox to start.');
  }

  async deleteSandbox(id:string):Promise<void>{
    await this.control('/api/sandbox/'+encodeURIComponent(id),{method:'DELETE'});
  }

  async execute(id:string,command:string,cwd='/workspace',timeout=60):Promise<CommandResult>{
    const endpoint=new URL('/toolbox/'+encodeURIComponent(id)+'/process/execute',this.config.daytonaToolboxBase);
    const response=await fetch(endpoint,{
      method:'POST',
      headers:{'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({command,cwd,timeout}),
      signal:AbortSignal.timeout(Math.max(30_000,(timeout+10)*1000))
    });
    const body=await response.text();
    if(!response.ok)throw new Error('Daytona process execution '+response.status+': '+body.slice(0,1200));
    const data=JSON.parse(body) as Record<string,unknown>;
    return {result:String(data.result??data.stdout??''),exitCode:Number(data.exitCode??data.exit_code??0)};
  }

  async getPreview(id:string,port:number):Promise<PreviewInfo>{
    const data=await this.control<Record<string,unknown>>(
      '/api/sandbox/'+encodeURIComponent(id)+'/ports/'+port+'/preview-url'
    );
    const url=String(data.url??data.previewUrl??'');
    const token=String(data.token??data.previewToken??'');
    if(!url||!token)throw new Error('Daytona preview response did not include a URL and access token.');
    return {url,token};
  }
}
