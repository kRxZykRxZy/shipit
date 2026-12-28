import { Hono } from 'hono';
import type { AppEnv } from '../auth.js';
import { sha256 } from '../lib/crypto.js';

type RpcRequest={jsonrpc?:string;id?:string|number|null;method?:string;params?:Record<string,unknown>};
const reply=(id:RpcRequest['id'],result:unknown)=>({jsonrpc:'2.0',id:id??null,result});
const fail=(id:RpcRequest['id'],code:number,message:string)=>({jsonrpc:'2.0',id:id??null,error:{code,message}});
const toolResult=(value:unknown)=>({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value,isError:false});
const tools=[
  {name:'create_project',description:'Create a Ship It project with starter source files.',inputSchema:{type:'object',properties:{name:{type:'string'},description:{type:'string'}},required:['name']}},
  {name:'list_projects',description:'List your Ship It projects and runtime status.',inputSchema:{type:'object',properties:{}}},
  {name:'get_project_files',description:'Get all project source files.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'update_files',description:'Save source files to the project file store.',inputSchema:{type:'object',properties:{projectId:{type:'string'},files:{type:'array',items:{type:'object',properties:{path:{type:'string'},content:{type:'string'}},required:['path','content']}}},required:['projectId','files']}},
  {name:'start_app',description:'Deploy the project to the first saved customer-owned infrastructure connection.',inputSchema:{type:'object',properties:{projectId:{type:'string'},connectionId:{type:'string'}},required:['projectId']}},
  {name:'stop_app',description:'Stop the app process on its connected customer-owned server.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'app_status',description:'Get deployment status and the direct customer-hosted app URL.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'app_logs',description:'Read recent application logs from the connected customer-owned server.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'build_app',description:'Build and deploy on the selected customer-owned infrastructure server.',inputSchema:{type:'object',properties:{projectId:{type:'string'},connectionId:{type:'string'}},required:['projectId']}},
  {name:'build_status',description:'Get the result and logs of a build job.',inputSchema:{type:'object',properties:{jobId:{type:'string'}},required:['jobId']}},
  {name:'get_usage',description:'Read account plan and project counts. Ship It does not meter compute.',inputSchema:{type:'object',properties:{}}},
  {name:'list_connections',description:'List connected customer-owned AWS, Google Cloud or custom SSH servers.',inputSchema:{type:'object',properties:{}}},
  {name:'deploy_project',description:'Deploy a project to the selected customer-owned server. Ship It checks the deployment result and returns logs; the customer pays the cloud provider directly.',inputSchema:{type:'object',properties:{projectId:{type:'string'},connectionId:{type:'string'}},required:['projectId','connectionId']}},
  {name:'rollback_deployment',description:'Restore the most recent pre-deployment backup on the connected server and verify the app responds.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'diagnose_deployment',description:'Analyse the latest failed deployment logs, identify likely causes and recommend concrete fixes.',inputSchema:{type:'object',properties:{projectId:{type:'string'}},required:['projectId']}},
  {name:'prepare_server',description:'Install Node.js, npm, Caddy and curl on an existing Ubuntu/Debian or Fedora/RHEL server. Requires sudo package-manager permissions.',inputSchema:{type:'object',properties:{connectionId:{type:'string'}},required:['connectionId']}},
  {name:'configure_domain',description:'Configure a public domain as a Caddy reverse proxy to an app port and enable automatic HTTPS. DNS must already point to the selected server; requires Caddy and sudo.',inputSchema:{type:'object',properties:{connectionId:{type:'string'},domain:{type:'string'},port:{type:'number'}},required:['connectionId','domain','port']}},
  {name:'inspect_server',description:'Inspect basic health of a connected server: load, memory, disk, Node.js and Docker availability.',inputSchema:{type:'object',properties:{connectionId:{type:'string'}},required:['connectionId']}}
];
const rate=new Map<string,{start:number;count:number}>();
function allowed(userId:string):boolean{
  const t=Date.now();const v=rate.get(userId);
  if(!v||t-v.start>=60_000){rate.set(userId,{start:t,count:1});return true;}
  v.count++;return v.count<=120;
}
function stringArg(args:Record<string,unknown>,key:string):string{
  const value=args[key];if(typeof value!=='string'||!value.trim())throw new Error(key+' is required.');
  return value.trim();
}
export const mcpRoutes=new Hono<AppEnv>();
mcpRoutes.get('/',c=>c.json({name:'shipit',version:'1.0.0',transport:'streamable-http',endpoint:'/mcp'}));
mcpRoutes.post('/',async c=>{
  const body=await c.req.json().catch(()=>null) as RpcRequest|null;
  if(!body||body.jsonrpc!=='2.0'||typeof body.method!=='string')return c.json(fail(body?.id,-32600,'Invalid JSON-RPC request.'),400);
  const id=body.id;
  if(body.method==='notifications/initialized')return c.body(null,202);
  const authorization=c.req.header('authorization')??'';
  const bearer=authorization.toLowerCase().startsWith('bearer ')?authorization.slice(7).trim():'';
  const apiKey=c.req.query('apiKey')||bearer;
  if(!apiKey)return c.json(fail(id,-32001,'MCP API key required. Use /mcp?apiKey=... or Authorization: Bearer ...'),401);
  const store=c.get('db');
  const key=await store.findApiKey(sha256(apiKey));
  if(!key)return c.json(fail(id,-32001,'Invalid or revoked API key.'),401);
  if(!allowed(key.userId))return c.json(fail(id,-32005,'Rate limit exceeded: 120 requests per minute.'),429);
  await store.touchApiKey(key.id);
  if(body.method==='initialize')return c.json(reply(id,{protocolVersion:'2025-06-18',capabilities:{tools:{listChanged:false}},serverInfo:{name:'shipit',version:'1.0.0'}}));
  if(body.method==='ping')return c.json(reply(id,{}));
  if(body.method==='tools/list')return c.json(reply(id,{tools}));
  if(body.method!=='tools/call')return c.json(fail(id,-32601,'Method not found.'));
  const params=body.params??{};
  const name=typeof params.name==='string'?params.name:'';
  const args=(params.arguments&&typeof params.arguments==='object'?params.arguments:{}) as Record<string,unknown>;
  try{
    const runtime=c.get('runtime');let value:unknown;
    switch(name){
      case 'create_project':{
        const project=await runtime.createProject(key.userId,stringArg(args,'name'),typeof args.description==='string'?args.description:null);
        value={project};break;
      }
      case 'list_projects':value={projects:await runtime.listProjects(key.userId)};break;
      case 'get_project_files':value=await runtime.getProjectFiles(key.userId,stringArg(args,'projectId'));break;
      case 'update_files':{
        const files=args.files;
        if(!Array.isArray(files))throw new Error('files must be an array.');
        await runtime.saveProjectFiles(key.userId,stringArg(args,'projectId'),files as {path:string;content:string}[]);
        value={ok:true,count:files.length};break;
      }
      case 'start_app':value=await runtime.startApp(key.userId,stringArg(args,'projectId'),typeof args.connectionId==='string'?args.connectionId:undefined);break;
      case 'stop_app':await runtime.stopApp(key.userId,stringArg(args,'projectId'));value={ok:true,status:'stopped'};break;
      case 'app_status':value=await runtime.getAppStatus(key.userId,stringArg(args,'projectId'));break;
      case 'app_logs':value={logs:await runtime.getLogs(key.userId,stringArg(args,'projectId'))};break;
      case 'build_app':value={job:await runtime.buildApp(key.userId,stringArg(args,'projectId'),typeof args.connectionId==='string'?args.connectionId:undefined)};break;
      case 'build_status':value={job:await runtime.getBuildJob(key.userId,stringArg(args,'jobId'))};break;
      case 'get_usage':value={computeBilling:'BYOC: cloud compute is paid directly by the customer',connections:(await store.listByocConnections(key.userId)).map(({id,name,provider,host,appPort})=>({id,name,provider,host,appPort}))};break;
      case 'list_connections':value={connections:(await store.listByocConnections(key.userId)).map(({id,name,provider,host,sshPort,username,appPort,publicUrl})=>({id,name,provider,host,sshPort,username,appPort,publicUrl}))};break;
      case 'rollback_deployment':value=await runtime.rollbackApp(key.userId,stringArg(args,'projectId'));break;
      case 'diagnose_deployment':value=await runtime.diagnoseDeployment(key.userId,stringArg(args,'projectId'));break;
      case 'prepare_server':value=await runtime.prepareServer(key.userId,stringArg(args,'connectionId'));break;
      case 'configure_domain':{
        const port=Number(args.port);value=await runtime.configureDomain(key.userId,stringArg(args,'connectionId'),stringArg(args,'domain'),port);break;
      }
      case 'inspect_server':value=await runtime.inspectServer(key.userId,stringArg(args,'connectionId'));break;
      case 'deploy_project':{
        const project=await store.getProject(key.userId,stringArg(args,'projectId'));if(!project)throw new Error('Project not found.');
        const connection=await store.getByocConnection(key.userId,stringArg(args,'connectionId'));if(!connection)throw new Error('BYOC connection not found.');
        value={deployment:await runtime.startApp(key.userId,project.id,connection.id)};break;
      }
      default:return c.json(fail(id,-32602,'Unknown MCP tool: '+name));
    }
    return c.json(reply(id,toolResult(value)));
  }catch(e){
    return c.json(reply(id,{content:[{type:'text',text:e instanceof Error?e.message:'Tool failed.'}],isError:true}));
  }
});
