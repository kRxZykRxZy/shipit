import { useCallback,useEffect,useMemo,useState,type FormEvent,type ReactNode } from 'react';
import {
  Activity,ArrowUpRight,Check,ChevronRight,Code2,Copy,ExternalLink,FileCode2,
  FolderKanban,Gauge,Globe,KeyRound,Layers3,LogOut,Plus,Play,RefreshCw,
  Rocket,Save,Settings as SettingsIcon,Shield,Square,Terminal,Trash2,
  X, Zap
} from 'lucide-react';
import { api } from './lib/api.js';
import { getSupabase } from './lib/supabase.js';
import type { SupabaseClient,User as SupabaseUser } from '@supabase/supabase-js';

type Page='overview'|'projects'|'builder'|'settings';
interface Project {id:string;name:string;description:string|null;createdAt:string;status:string;url:string|null;}
interface Usage {plan:'free'|'pro'|'studio';projects:number;connections:number;deployedApps:number;computeBilling:string;}
interface Connection {id:string;name:string;provider:'aws'|'gcp'|'ssh';host:string;sshPort:number;username:string;appPort:number;publicUrl:string|null;}
interface FileItem {path:string;content:string;}
interface KeyItem {id:string;name:string;prefix:string;createdAt:string;lastUsedAt:string|null;revokedAt:string|null;}
interface BuildJob {id:string;status:string;logs:string;exitCode:number|null;}
interface RuntimeResult {status:string;url:string|null;projectId:string;port:number|null;provider?:string;}
interface PublicConfig {development:boolean;appName:string;}

const planNames:Record<string,string>={free:'Free',pro:'Pro',studio:'Teams'};
const fmtDate=(value:string)=>new Date(value).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});

export default function App(){
  const [page,setPage]=useState<Page>('overview');
  const [projects,setProjects]=useState<Project[]>([]);
  const [usage,setUsage]=useState<Usage|null>(null);
  const [user,setUser]=useState<SupabaseUser|null>(null);
  const [authClient,setAuthClient]=useState<SupabaseClient|null>(null);
  const [authReady,setAuthReady]=useState(false);
  const [loading,setLoading]=useState(true);
  const [toast,setToast]=useState<string|null>(null);
  const [error,setError]=useState<string|null>(null);
  const [projectName,setProjectName]=useState('');
  const [createBusy,setCreateBusy]=useState(false);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [files,setFiles]=useState<FileItem[]>([]);
  const [selectedPath,setSelectedPath]=useState<string|null>(null);
  const [editor,setEditor]=useState('');
  const [saving,setSaving]=useState(false);
  const [running,setRunning]=useState(false);
  const [building,setBuilding]=useState(false);
  const [logs,setLogs]=useState('');
  const [build,setBuild]=useState<BuildJob|null>(null);
  const [keys,setKeys]=useState<KeyItem[]>([]);
  const [newKey,setNewKey]=useState<string|null>(null);
  const [keyName,setKeyName]=useState('My MCP client');
  const [keyBusy,setKeyBusy]=useState(false);
  const [billingBusy,setBillingBusy]=useState(false);
  const [connections,setConnections]=useState<Connection[]>([]);
  const [selectedConnectionId,setSelectedConnectionId]=useState('');
  const [connectionBusy,setConnectionBusy]=useState(false);
  const [connectionForm,setConnectionForm]=useState({name:'',provider:'aws' as 'aws'|'gcp'|'ssh',host:'',sshPort:'22',username:'ubuntu',privateKey:'',hostFingerprint:'',basePath:'/opt/shipit',appPort:'3000',publicUrl:''});
  const [email,setEmail]=useState('');
  const [signInBusy,setSignInBusy]=useState(false);
  const [signInMessage,setSignInMessage]=useState('');

  useEffect(()=>{
    let mounted=true;
    let subscription:{unsubscribe:()=>void}|null=null;
    const init=async()=>{
      try{
        const cfg=await api<PublicConfig>('/api/config');
        if(!mounted)return;
        const client=await getSupabase();
        if(!mounted)return;
        if(client){
          setAuthClient(client);
          const {data}=await client.auth.getSession();
          setUser(data.session?.user??null);
          const listener=client.auth.onAuthStateChange((_event,session)=>setUser(session?.user??null));
          subscription=listener.data.subscription;
        }else if(cfg.development){
          setUser({id:'dev-user',email:'dev@localhost',app_metadata:{},user_metadata:{},aud:'authenticated',created_at:new Date().toISOString()} as SupabaseUser);
        }
      }catch(e){if(mounted)setError(e instanceof Error?e.message:'Initialisation failed.');}
      finally{if(mounted){setAuthReady(true);setLoading(false);}}
    };
    void init();
    return ()=>{mounted=false;subscription?.unsubscribe();};
  },[]);

  const loadProjects=useCallback(async()=>{
    const data=await api<{projects:Project[]}>('/api/projects');
    setProjects(data.projects);
  },[]);
  const loadUsage=useCallback(async()=>{
    const data=await api<Usage>('/api/usage');setUsage(data);
  },[]);
  const loadConnections=useCallback(async()=>{const data=await api<{connections:Connection[]}>('/api/byoc/connections');setConnections(data.connections);setSelectedConnectionId(current=>data.connections.some(item=>item.id===current)?current:(data.connections[0]?.id??''));},[]);
  const refreshData=useCallback(async()=>{
    setError(null);
    try{await Promise.all([loadProjects(),loadUsage(),loadConnections()]);}
    catch(e){setError(e instanceof Error?e.message:'Could not refresh dashboard.');}
  },[loadProjects,loadUsage,loadConnections]);
  useEffect(()=>{if(authReady&&user)void refreshData();},[authReady,user,refreshData]);
  useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(null),3500);return ()=>clearTimeout(t);},[toast]);

  const selectedProject=useMemo(()=>projects.find(p=>p.id===selectedId)??null,[projects,selectedId]);
  const activeCount=usage?.deployedApps??projects.filter(p=>p.status==='running').length;

  const createProject=async(e:FormEvent)=>{
    e.preventDefault();if(!projectName.trim())return;
    setCreateBusy(true);setError(null);
    try{
      const result=await api<{project:Project}>('/api/projects',{method:'POST',body:{name:projectName.trim()}});
      setProjectName('');await refreshData();setSelectedId(result.project.id);setPage('builder');setToast('Project created.');
    }catch(e){setError(e instanceof Error?e.message:'Could not create project.');}
    finally{setCreateBusy(false);}
  };
  const openBuilder=async(project:Project)=>{
    setSelectedId(project.id);setPage('builder');setLogs('');setBuild(null);
    try{
      const data=await api<{files:FileItem[]}>('/api/projects/'+project.id+'/files');
      setFiles(data.files);
      const first=data.files[0]?.path??null;setSelectedPath(first);
      setEditor(data.files.find(f=>f.path===first)?.content??'');
    }catch(e){setError(e instanceof Error?e.message:'Could not load project files.');}
  };
  useEffect(()=>{
    if(!selectedPath)return;
    setEditor(files.find(f=>f.path===selectedPath)?.content??'');
  },[selectedPath]);
  const editFile=(value:string)=>{
    setEditor(value);
    if(selectedPath)setFiles(current=>current.map(f=>f.path===selectedPath?{...f,content:value}:f));
  };
  const saveFiles=async()=>{
    if(!selectedId)return;setSaving(true);setError(null);
    try{await api('/api/projects/'+selectedId+'/files',{method:'PUT',body:{files}});setToast('Source files saved.');}
    catch(e){setError(e instanceof Error?e.message:'Could not save files.');}
    finally{setSaving(false);}
  };
  const addFile=()=>{
    const path=window.prompt('New file path (for example public/style.css)');
    if(!path?.trim())return;
    if(files.some(f=>f.path===path.trim())){setError('That file already exists.');return;}
    setFiles(current=>[...current,{path:path.trim(),content:''}]);setSelectedPath(path.trim());setEditor('');
  };
  const removeFile=()=>{
    if(!selectedPath||!window.confirm('Delete '+selectedPath+'?'))return;
    setFiles(current=>current.filter(f=>f.path!==selectedPath));
    const next=files.find(f=>f.path!==selectedPath)?.path??null;setSelectedPath(next);
    setEditor(next?files.find(f=>f.path===next)?.content??'':'');
  };
  const runApp=async(action:'start'|'stop')=>{
    if(!selectedId)return;setRunning(true);setError(null);
    try{
      const result=await api<RuntimeResult>('/api/projects/'+selectedId+'/'+action,{method:'POST',body:action==='start'?{connectionId:selectedConnectionId}:{}});
      if(action==='start'&&result.url)window.open(result.url,'_blank','noopener,noreferrer');
      await refreshData();setToast(action==='start'?'App is running.':'App stopped.');
    }catch(e){setError(e instanceof Error?e.message:'Runtime action failed.');}
    finally{setRunning(false);}
  };
  const refreshLogs=async()=>{
    if(!selectedId)return;
    try{const result=await api<{logs:string}>('/api/projects/'+selectedId+'/logs');setLogs(result.logs);}
    catch(e){setError(e instanceof Error?e.message:'Could not load logs.');}
  };
  const buildApp=async()=>{
    if(!selectedId)return;setBuilding(true);setError(null);
    try{
      const result=await api<{job:BuildJob}>('/api/projects/'+selectedId+'/build',{method:'POST',body:{connectionId:selectedConnectionId}});
      setBuild(result.job);setLogs(result.job.logs);await refreshData();setToast('Build '+result.job.status+'.');
    }catch(e){setError(e instanceof Error?e.message:'Build failed.');}
    finally{setBuilding(false);}
  };
  const diagnoseDeployment=async()=>{
    if(!selectedId)return;
    try{const result=await api<{diagnosis:{summary:string;likelyCause:string;recommendedActions:string[]};logs:string}>('/api/projects/'+selectedId+'/diagnose',{method:'POST',body:{}});setLogs(result.logs+'\\n\\nDIAGNOSIS: '+result.diagnosis.summary+'\\n'+result.diagnosis.likelyCause+'\\n'+result.diagnosis.recommendedActions.map((x,i)=>(i+1)+'. '+x).join('\\n'));setToast('Deployment diagnosis ready.');}
    catch(e){setError(e instanceof Error?e.message:'No failed deployment to diagnose.');}
  };
  const rollbackDeployment=async()=>{
    if(!selectedId||!window.confirm('Restore the most recent pre-deployment backup on this server?'))return;
    try{const result=await api<{status:string}>('/api/projects/'+selectedId+'/rollback',{method:'POST',body:{}});await refreshData();setToast(result.status==='rolled_back'?'Deployment rolled back.':'Rollback completed.');}
    catch(e){setError(e instanceof Error?e.message:'Rollback failed.');}
  };
  const loadKeys=async()=>{
    const data=await api<{keys:KeyItem[]}>('/api/keys');setKeys(data.keys);
  };
  useEffect(()=>{if(page==='settings'&&user){void loadKeys().catch(e=>setError(e instanceof Error?e.message:'Could not load API keys.'));void loadConnections().catch(e=>setError(e instanceof Error?e.message:'Could not load infrastructure.'));}},[page,user,loadConnections]);
  const createKey=async(e:FormEvent)=>{
    e.preventDefault();setKeyBusy(true);setNewKey(null);
    try{const result=await api<{apiKey:string}>('/api/keys',{method:'POST',body:{name:keyName}});setNewKey(result.apiKey);await loadKeys();setToast('API key created. Copy it now; it will not be shown again.');}
    catch(e){setError(e instanceof Error?e.message:'Could not create API key.');}
    finally{setKeyBusy(false);}
  };
  const revokeKey=async(id:string)=>{
    try{await api('/api/keys/'+id,{method:'DELETE'});await loadKeys();setToast('API key revoked.');}
    catch(e){setError(e instanceof Error?e.message:'Could not revoke API key.');}
  };
  const checkout=async(planId:'pro'|'studio')=>{
    if(planId==='studio'){setError('Teams is priced at $49/month and is coming soon. Team workspaces and approvals are not enabled yet.');return;}
    setBillingBusy(true);setError(null);
    try{const result=await api<{purchaseUrl:string}>('/api/billing/checkout',{method:'POST',body:{planId}});window.location.assign(result.purchaseUrl);}
    catch(e){setError(e instanceof Error?e.message:'Could not start checkout.');setBillingBusy(false);}
  };
  const cancelPlan=async()=>{
    if(!window.confirm('Schedule cancellation at the end of the current billing period?'))return;
    try{await api('/api/billing/cancel',{method:'POST',body:{}});setToast('Cancellation request sent to Whop.');await refreshData();}
    catch(e){setError(e instanceof Error?e.message:'Could not cancel subscription.');}
  };
  const createConnection=async(e:FormEvent)=>{
    e.preventDefault();setConnectionBusy(true);setError(null);
    try{
      await api('/api/byoc/connections',{method:'POST',body:{...connectionForm,sshPort:Number(connectionForm.sshPort),appPort:Number(connectionForm.appPort),publicUrl:connectionForm.publicUrl||null}});
      setConnectionForm(v=>({...v,name:'',host:'',privateKey:'',hostFingerprint:'',publicUrl:''}));
      await Promise.all([loadConnections(),loadUsage()]);setToast('Infrastructure connected.');
    }catch(e){setError(e instanceof Error?e.message:'Could not connect infrastructure.');}
    finally{setConnectionBusy(false);}
  };
  const deleteConnection=async(id:string)=>{
    if(!window.confirm('Remove this infrastructure connection?'))return;
    try{await api('/api/byoc/connections/'+id,{method:'DELETE'});await Promise.all([loadConnections(),loadUsage()]);setToast('Connection removed.');}
    catch(e){setError(e instanceof Error?e.message:'Could not remove connection.');}
  };
  const signIn=async(e:FormEvent)=>{
    e.preventDefault();if(!authClient||!email.trim())return;
    setSignInBusy(true);setSignInMessage('');
    const {error}=await authClient.auth.signInWithOtp({email:email.trim(),options:{emailRedirectTo:window.location.origin}});
    setSignInMessage(error?.message??'Magic link sent. Check your email.');
    setSignInBusy(false);
  };
  const signOut=async()=>{
    if(authClient)await authClient.auth.signOut();
    setUser(null);setPage('overview');
  };

  if(loading||!authReady)return <div className="loading-screen"><div className="brand-mark"><Rocket size={20}/></div><span>Starting Ship It</span></div>;
  if(!user)return <div className="signin-shell"><div className="signin-card">
    <div className="brand-mark large"><Rocket size={25}/></div><p className="eyebrow">SHIP IT PLATFORM</p><h1>Connect your cloud. Ship your app.</h1>
    <p className="muted">Sign in to manage projects, cloud connections and your MCP deployment API.</p>
    <form onSubmit={signIn}><label>Email address</label><input type="email" required placeholder="you@example.com" value={email} onChange={e=>setEmail(e.target.value)}/><button className="primary wide" disabled={signInBusy||!authClient}>{signInBusy?'Sending link…':'Send magic link'} <ArrowUpRight size={16}/></button></form>
    {signInMessage&&<p className="notice">{signInMessage}</p>}{!authClient&&<p className="muted small">Supabase Auth is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on the server.</p>}
  </div></div>;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Rocket size={18}/></div><span>ship<span className="brand-accent">it</span></span><span className="brand-beta">BETA</span></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>
        <button className={page==='overview'?'nav-item active':'nav-item'} onClick={()=>setPage('overview')}><Gauge size={17}/> Overview</button>
        <button className={page==='projects'?'nav-item active':'nav-item'} onClick={()=>setPage('projects')}><FolderKanban size={17}/> Projects <span className="nav-count">{projects.length}</span></button>
        <button className={page==='settings'?'nav-item active':'nav-item'} onClick={()=>setPage('settings')}><SettingsIcon size={17}/> Settings</button>
      </nav>
      <div className="sidebar-bottom">
        <div className="runtime-meter"><div className="meter-header"><span>BYOC infrastructure</span><span>{connections.length} connected</span></div><div className="meter-track"><div style={{width:Math.min(100,connections.length/5*100)+'%'}}/></div><p>Your cloud account pays for all compute directly.</p></div>
        <div className="profile"><div className="avatar">{(user.email??'D').slice(0,1).toUpperCase()}</div><div className="profile-copy"><strong>{user.email??'Developer'}</strong><span>{planNames[usage?.plan??'free']} plan</span></div><button className="icon-button" title="Sign out" onClick={signOut}><LogOut size={16}/></button></div>
      </div>
    </aside>
    <main className="main-area">
      <header className="topbar">
        <div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14}/><strong>{page==='builder'?'Project builder':page==='overview'?'Overview':page==='projects'?'Projects':'Settings'}</strong></div>
        <div className="top-actions"><span className="system-status"><span/> Systems operational</span><button className="icon-button" title="Refresh" onClick={()=>void refreshData()}><RefreshCw size={16}/></button></div>
      </header>
      <div className="page-content">
        {error&&<div className="alert"><span>{error}</span><button onClick={()=>setError(null)}><X size={15}/></button></div>}
        {page==='overview'&&<section>
          <div className="page-heading"><div><p className="eyebrow">CONTROL PLANE</p><h1>Good to see you.</h1><p className="muted">Your projects and customer-owned cloud infrastructure.</p></div><button className="primary" onClick={()=>setPage('projects')}><Plus size={16}/> New project</button></div>
          <div className="stat-grid">
            <Stat icon={<Layers3/>} label="Projects" value={String(projects.length)} hint="Saved in your workspace"/>
            <Stat icon={<Activity />} label={"Deployed apps"} value={String(activeCount)} hint={"Running on your own servers"} />
            <Stat icon={<Globe />} label={"Cloud connections"} value={String(connections.length || usage?.connections || 0)} hint={"AWS · Google Cloud · SSH"} />
            <Stat icon={<Shield/>} label="Current plan" value={planNames[usage?.plan??'free']} hint="Managed by Whop"/>
          </div>
          <div className="section-head"><div><h2>Your projects</h2><p className="muted">Edit your code and deploy to your own cloud.</p></div><button className="text-button" onClick={()=>setPage('projects')}>View all <ArrowUpRight size={14}/></button></div>
          {projects.length===0?<EmptyState onCreate={()=>setPage('projects')}/>:<div className="project-grid">{projects.slice(0,4).map(p=><ProjectCard key={p.id} project={p} onOpen={()=>void openBuilder(p)} onRuntime={()=>void (p.status==='running'?api('/api/projects/'+p.id+'/stop',{method:'POST',body:{}}).then(refreshData):api('/api/projects/'+p.id+'/start',{method:'POST',body:{}}).then(refreshData).catch(e=>setError(e instanceof Error?e.message:'Runtime action failed.')))} />)}</div>}
          <div className="info-strip"><div className="info-icon"><Zap size={18}/></div><div><strong>Your cloud, your bill</strong><p>Ship It orchestrates deployments only. Your applications run on infrastructure you own and pay for directly.</p></div></div>
        </section>}
        {page==='projects'&&<section>
          <div className="page-heading"><div><p className="eyebrow">WORKSPACE</p><h1>Projects</h1><p className="muted">Create, edit and run your apps.</p></div></div>
          <form className="create-panel" onSubmit={createProject}><div className="create-icon"><Plus size={19}/></div><div className="create-input"><label htmlFor="project-name">Create a project</label><input id="project-name" value={projectName} onChange={e=>setProjectName(e.target.value)} placeholder="e.g. My portfolio, a landing page…" maxLength={80}/></div><button className="primary" disabled={createBusy||!projectName.trim()}>{createBusy?'Creating…':'Create project'} <ArrowUpRight size={15}/></button></form>
          {projects.length===0?<EmptyState onCreate={()=>document.getElementById('project-name')?.focus()}/>:<div className="project-grid">{projects.map(p=><ProjectCard key={p.id} project={p} onOpen={()=>void openBuilder(p)} onRuntime={()=>void (p.status==='running'?api('/api/projects/'+p.id+'/stop',{method:'POST',body:{}}).then(refreshData):api('/api/projects/'+p.id+'/start',{method:'POST',body:{}}).then(refreshData).catch(e=>setError(e instanceof Error?e.message:'Runtime action failed.')))} />)}</div>}
        </section>}
        {page==='builder'&&selectedProject&&<section>
          <div className="page-heading builder-heading"><div><button className="back-link" onClick={()=>setPage('projects')}>← Projects</button><h1>{selectedProject.name}</h1><p className="muted">Edit source, build and preview your app.</p></div><div className="action-row"><select aria-label="Deployment target" value={selectedConnectionId} onChange={e=>setSelectedConnectionId(e.target.value)} disabled={!connections.length}><option value="">Select server…</option>{connections.map(x=><option key={x.id} value={x.id}>{x.name} · {x.provider.toUpperCase()}</option>)}</select><button className="secondary" onClick={()=>void saveFiles()} disabled={saving}><Save size={15}/>{saving?'Saving…':'Save files'}</button><button className="secondary" onClick={()=>void buildApp()} disabled={building||!connections.length}><Code2 size={15}/>{building?'Deploying…':'Deploy'}</button><button className="secondary" onClick={()=>void diagnoseDeployment()} disabled={!selectedId}>Diagnose</button><button className="secondary" onClick={()=>void rollbackDeployment()} disabled={!selectedId||selectedProject.status!=='running'}>Rollback</button><button className="primary" onClick={()=>void runApp(selectedProject.status==='running'?'stop':'start')} disabled={running||(selectedProject.status!=='running'&&!connections.length)}>{selectedProject.status==='running'?<Square size={15}/>:<Play size={15}/>} {running?'Working…':selectedProject.status==='running'?'Stop app':'Deploy app'}</button></div></div>
          <div className="builder-grid">
            <div className="editor-panel">
              <div className="panel-title"><span><FileCode2 size={15}/> Source files</span><button className="icon-button" title="Add file" onClick={addFile}><Plus size={16}/></button></div>
              <div className="editor-body">
                <div className="file-tree">{files.map(f=><button key={f.path} className={selectedPath===f.path?'file-item selected':'file-item'} onClick={()=>setSelectedPath(f.path)}><FileCode2 size={14}/>{f.path}</button>)}</div>
                <div className="code-area"><div className="code-toolbar"><span>{selectedPath??'Select a file'}</span><button className="icon-button" disabled={!selectedPath} onClick={removeFile} title="Delete file"><Trash2 size={14}/></button></div><textarea spellCheck={false} value={editor} onChange={e=>editFile(e.target.value)} disabled={!selectedPath} aria-label="Source editor"/></div>
              </div>
            </div>
            <div className="preview-panel">
              <div className="panel-title"><span><Globe size={15}/> Live app</span><div className="panel-actions"><button className="icon-button" onClick={()=>void refreshData()} title="Refresh status"><RefreshCw size={14}/></button>{selectedProject.url&&<a className="icon-button" href={selectedProject.url} target="_blank" rel="noreferrer" title="Open in new tab"><ExternalLink size={14}/></a>}</div></div>
              {selectedProject.status==='running'&&selectedProject.url?<iframe title="App preview" src={selectedProject.url} className="app-iframe"/>:<div className="preview-empty"><div className="preview-empty-icon"><Rocket size={22}/></div><strong>Your app preview appears here</strong><p>Connect a server in Settings, then deploy your app to your own infrastructure.</p><button className="primary" onClick={()=>void runApp('start')} disabled={running}><Play size={15}/> Deploy to your server</button></div>}
              <div className="logs-head"><span><Terminal size={14}/> Runtime logs</span><button className="text-button" onClick={()=>void refreshLogs()}>Refresh</button></div><pre className="logs">{logs||'No logs loaded yet.'}</pre>
              {build&&<div className="build-status"><span>Latest build</span><strong className={build.status==='succeeded'?'success-text':'failure-text'}>{build.status}</strong><small>BYOC deployment job</small></div>}
            </div>
          </div>
        </section>}
        {page==='builder'&&!selectedProject&&<EmptyState onCreate={()=>setPage('projects')}/>}
        {page==='settings'&&<section>
          <div className="page-heading"><div><p className="eyebrow">ACCOUNT</p><h1>Settings</h1><p className="muted">Subscriptions, cloud connections and programmatic access.</p></div></div>
                    <div className="panel-card" style={{marginBottom:14}}>
            <div className="card-head"><div><p className="eyebrow">BRING YOUR OWN CLOUD</p><h2>Infrastructure connections</h2></div><Globe size={20}/></div>
            <p className="muted">Connect an existing Linux VM in AWS, Google Cloud or any SSH-accessible server. Create and pay for the VM in your cloud account; Ship It only deploys to it.</p>
            <form onSubmit={createConnection} style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:9,marginTop:14}}>
              <input required placeholder="Connection name" value={connectionForm.name} onChange={e=>setConnectionForm(v=>({...v,name:e.target.value}))}/>
              <select value={connectionForm.provider} onChange={e=>setConnectionForm(v=>({...v,provider:e.target.value as 'aws'|'gcp'|'ssh'}))}><option value="aws">AWS EC2</option><option value="gcp">Google Cloud VM</option><option value="ssh">Custom SSH server</option></select>
              <input required placeholder="Public IP or hostname" value={connectionForm.host} onChange={e=>setConnectionForm(v=>({...v,host:e.target.value}))}/>
              <input required placeholder="SSH username" value={connectionForm.username} onChange={e=>setConnectionForm(v=>({...v,username:e.target.value}))}/>
              <input required type="number" placeholder="SSH port" value={connectionForm.sshPort} onChange={e=>setConnectionForm(v=>({...v,sshPort:e.target.value}))}/>
              <input required type="number" placeholder="Application port" value={connectionForm.appPort} onChange={e=>setConnectionForm(v=>({...v,appPort:e.target.value}))}/>
              <input placeholder="Deployment path" value={connectionForm.basePath} onChange={e=>setConnectionForm(v=>({...v,basePath:e.target.value}))}/>
              <input placeholder="Public app URL (optional)" value={connectionForm.publicUrl} onChange={e=>setConnectionForm(v=>({...v,publicUrl:e.target.value}))}/>
              <textarea required placeholder="SSH private key (PEM)" value={connectionForm.privateKey} onChange={e=>setConnectionForm(v=>({...v,privateKey:e.target.value}))} style={{gridColumn:'1 / -1',minHeight:110}}/>
              <input required placeholder="Host key fingerprint (SHA256:...)" value={connectionForm.hostFingerprint} onChange={e=>setConnectionForm(v=>({...v,hostFingerprint:e.target.value}))} style={{gridColumn:'1 / -1'}}/>
              <button className="primary" disabled={connectionBusy} style={{gridColumn:'1 / -1'}}>{connectionBusy?'Verifying SSH…':'Verify and connect server'}</button>
            </form>
            <div className="key-list">{connections.map(x=><div className="key-row" key={x.id}><div><strong>{x.name} · {x.provider.toUpperCase()}</strong><small>{x.username}@{x.host}:{x.sshPort} · application port {x.appPort}</small></div><button className="danger-link" onClick={()=>void deleteConnection(x.id)}>Remove</button></div>)}{connections.length===0&&<p className="muted small">No cloud servers connected yet.</p>}</div>
            <p className="muted small">Use a dedicated deployment user, a pinned SHA256 SSH host fingerprint, and a firewall rule that permits SSH from your Ship It server. Configure TLS/reverse proxy on your VM.</p>
          </div>
          <div className="settings-grid">
            <div className="settings-main">
              <div className="panel-card"><div className="card-head"><div><p className="eyebrow">SUBSCRIPTION</p><h2>{planNames[usage?.plan??'free']} plan</h2></div><span className="status-pill">Active</span></div><div className="usage-large"><strong>{usage?.projects??projects.length}</strong><span> projects · {usage?.connections??connections.length} cloud connections</span></div><p className="muted small">Ship It does not provide, rent or meter compute. Your cloud provider bills your account directly.</p><div className="plan-actions"><button className="primary" disabled={billingBusy} onClick={()=>void checkout('pro')}>Pro · $19/month</button><button className="secondary" disabled>Teams · $49/month · Coming soon</button></div><button className="text-button cancel-plan" onClick={()=>void cancelPlan()}>Cancel subscription at period end</button></div>
              <div className="panel-card"><div className="card-head"><div><p className="eyebrow">DEVELOPER ACCESS</p><h2>MCP API keys</h2></div><KeyRound size={20}/></div><p className="muted">Create a key for your AI agent or MCP client. The full secret appears once; only its hash is stored.</p><form className="key-create" onSubmit={createKey}><input value={keyName} onChange={e=>setKeyName(e.target.value)} maxLength={60} aria-label="API key name"/><button className="primary" disabled={keyBusy||!keyName.trim()}><Plus size={15}/>{keyBusy?'Creating…':'Create key'}</button></form>
                {newKey&&<div className="new-key"><div><Check size={15}/> Copy this key now</div><code>{newKey}</code><button className="secondary" onClick={()=>void navigator.clipboard.writeText(newKey)}><Copy size={14}/> Copy</button></div>}
                <div className="key-list">{keys.filter(k=>!k.revokedAt).map(k=><div className="key-row" key={k.id}><div><strong>{k.name}</strong><small>{k.prefix}… · {k.lastUsedAt?'Used '+new Date(k.lastUsedAt).toLocaleString():'Never used'}</small></div><button className="danger-link" onClick={()=>void revokeKey(k.id)}>Revoke</button></div>)}{keys.every(k=>k.revokedAt)&&<p className="muted small">No active API keys yet.</p>}</div><div className="endpoint-box"><span>Streamable HTTP endpoint</span><code>{window.location.origin}/mcp?apiKey=YOUR_KEY</code><small>Alternatively, set Authorization: Bearer YOUR_KEY.</small></div>
              </div>
            </div>
            <aside className="settings-side"><div className="panel-card"><h3>Plans & features</h3><div className="limit-row"><span>Free</span><strong>$0 / month</strong></div><div className="limit-row"><span>Pro</span><strong>$19 / month</strong></div><div className="limit-row"><span>Teams</span><strong>$49 / month</strong></div><div className="limit-row"><span>Projects & connections</span><strong>Unlimited</strong></div><div className="limit-row"><span>Compute charges</span><strong>Paid directly by you</strong></div></div><div className="panel-card security-card"><Shield size={20}/><h3>BYOC security</h3><p>SSH private keys are encrypted at rest. Host keys are pinned using SHA256 fingerprints. Ship It sends source files and deployment commands to the server you connect.</p></div></aside>
          </div>
        </section>}
      </div>
      <footer className="footer"><span>SHIP IT · BYOC DEPLOYMENT ORCHESTRATION</span><span>AWS <i/> GOOGLE CLOUD <i/> SSH <i/> MCP</span></footer>
    </main>
    {toast&&<div className="toast"><Check size={16}/>{toast}</div>}
  </div>;
}

function Stat({icon,label,value,hint}:{icon:ReactNode;label:string;value:string;hint:string}){
  return <div className="stat-card"><div className="stat-top"><span className="stat-icon">{icon}</span><span>{label}</span></div><strong>{value}</strong><small>{hint}</small></div>;
}
function EmptyState({onCreate}:{onCreate:()=>void}){
  return <div className="empty-state"><div className="empty-icon"><FolderKanban size={23}/></div><h3>No projects yet</h3><p>Create your first app and launch it in an isolated runtime.</p><button className="primary" onClick={onCreate}><Plus size={15}/> Create project</button></div>;
}
function ProjectCard({project,onOpen,onRuntime}:{project:Project;onOpen:()=>void;onRuntime:()=>void}){
  return <div className="project-card"><div className="project-card-top"><div className="project-symbol"><Code2 size={18}/></div><span className={project.status==='running'?'status-pill running':'status-pill'}><i/>{project.status}</span></div><h3>{project.name}</h3><p>{project.description||'A Ship It project ready for your next idea.'}</p><div className="project-meta"><span>Created {fmtDate(project.createdAt)}</span><span>BYOC deployment</span></div><div className="project-actions"><button className="secondary" onClick={onOpen}>Open builder <ChevronRight size={14}/></button><button className="icon-button" title={project.status==='running'?'Stop app':'Start app'} onClick={onRuntime}>{project.status==='running'?<Square size={15}/>:<Play size={15}/>}</button>{project.url&&<a className="icon-button" href={project.url} target="_blank" rel="noreferrer" title="Open app"><ExternalLink size={15}/></a>}</div></div>;
}
