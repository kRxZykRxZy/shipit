import { Client, type SFTPWrapper } from 'ssh2';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { ByocConnection, ProjectFile } from '../db/store.js';
import type { Config } from '../config.js';
import { decrypt, shellQuote } from '../lib/crypto.js';

function isPublicAddress(address:string):boolean{
  const version=isIP(address);
  if(version===4){
    const p=address.split('.').map(Number),a=p[0]!,b=p[1]!,c=p[2]!;
    return !(a===0||a===10||a===127||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&(b===0||b===2||b===168))||(a===198&&(b===18||b===19||b===51))||(a===203&&b===0&&c===113)||a>=224);
  }
  if(version===6)return !(/^::$|^::1$|^::ffff:|^fc|^fd|^fe[89ab]|^ff/i.test(address));
  return false;
}
export async function withSsh<T>(config:Config,connection:ByocConnection,fn:(client:Client)=>Promise<T>):Promise<T>{
  const addresses=await lookup(connection.host,{all:true,verbatim:true});
  const target=addresses.find(item=>isPublicAddress(item.address));
  if(!target)throw new Error('SSH host must resolve to a public IP address. Private, loopback and link-local targets are blocked.');
  const client=new Client();
  await new Promise<void>((resolve,reject)=>{
    client.once('ready',resolve);client.once('error',reject);
    client.connect({
      host:target.address,port:connection.sshPort,username:connection.username,
      privateKey:decrypt(config.encryptionKey,connection.privateKeyEncrypted),
      hostHash:'sha256',hostVerifier:(hash:string)=>hash.replace(/=+$/,'')===connection.hostFingerprint.replace(/^SHA256:/,'').replace(/=+$/,''),
      readyTimeout:15000,keepaliveInterval:10000
    });
  });
  try{return await fn(client);}finally{client.end();}
}
export function exec(client:Client,command:string,timeout=120000):Promise<{code:number;output:string}>{
  return new Promise((resolve,reject)=>{
    client.exec(command,{pty:false},(error,stream)=>{
      if(error)return reject(error);
      let output='';let settled=false;
      const timer=setTimeout(()=>{if(!settled){settled=true;stream.close();reject(new Error('Remote command timed out.'));}},timeout);
      stream.on('data',(chunk:Buffer|string)=>{output+=chunk.toString();if(output.length>100000)output=output.slice(-100000);});
      stream.stderr.on('data',(chunk:Buffer|string)=>{output+=chunk.toString();if(output.length>100000)output=output.slice(-100000);});
      stream.on('close',(code:number|null)=>{if(settled)return;settled=true;clearTimeout(timer);resolve({code:code??1,output});});
    });
  });
}
async function upload(client:Client,remotePath:string,content:string):Promise<void>{
  const sftp=await new Promise<SFTPWrapper>((resolve,reject)=>client.sftp((e,s)=>e?reject(e):resolve(s)));
  await new Promise<void>((resolve,reject)=>{
    const stream=sftp.createWriteStream(remotePath,{mode:0o644});
    stream.once('error',reject);stream.once('close',resolve);stream.end(Buffer.from(content,'utf8'));
  });
}
export async function deployOverSsh(config:Config,connection:ByocConnection,projectId:string,files:ProjectFile[]){
  return withSsh(config,connection,async client=>{
    const root=connection.basePath.replace(/\/$/,'')+'/'+projectId.replace(/[^a-zA-Z0-9_-]/g,'');
    const prep=await exec(client,'mkdir -p '+shellQuote(root),20000);
    if(prep.code!==0)throw new Error('Could not create remote project directory: '+prep.output);
    const backupName='.shipit-backup-'+Date.now()+'.tar.gz';
    const backup=await exec(client,'if test -f '+shellQuote(root+'/package.json')+'; then tar -czf '+shellQuote(root+'/'+backupName)+' --exclude=\'.shipit-backup-*\' -C '+shellQuote(root)+' .; fi',60000);
    if(backup.code!==0)throw new Error('Could not create pre-deployment backup: '+backup.output);
    for(const file of files){
      const target=root+'/'+file.path;
      const dir=target.slice(0,target.lastIndexOf('/'));
      const made=await exec(client,'mkdir -p '+shellQuote(dir),20000);
      if(made.code!==0)throw new Error('Could not create directory for '+file.path);
      await upload(client,target,file.content);
    }
    const pkg=files.find(f=>f.path==='package.json');
    let scripts:Record<string,unknown>={};
    if(pkg){try{scripts=(JSON.parse(pkg.content) as {scripts?:Record<string,unknown>}).scripts??{};}catch{throw new Error('package.json contains invalid JSON.');}}
    const install=await exec(client,'cd '+shellQuote(root)+' && npm install --no-audit --no-fund',600000);
    if(install.code!==0)throw new Error('Dependency installation failed: '+install.output.slice(-4000));
    let buildOutput='';
    if(typeof scripts.build==='string'){
      const build=await exec(client,'cd '+shellQuote(root)+' && npm run build',600000);
      buildOutput=build.output;
      if(build.code!==0)throw new Error('Build failed: '+build.output.slice(-4000));
    }
    const start=typeof scripts.start==='string'?'npm run start':'node server.js';
    const launch='cd '+shellQuote(root)+' && (test -f .shipit.pid && kill $(cat .shipit.pid) 2>/dev/null || true) && nohup sh -c '+shellQuote('cd '+shellQuote(root)+' && PORT='+connection.appPort+' exec '+start)+' > .shipit.log 2>&1 < /dev/null & echo $! > '+shellQuote(root+'/.shipit.pid');
    const started=await exec(client,launch,30000);
    if(started.code!==0)throw new Error('Could not start application: '+started.output);
    const health=await exec(client,'sleep 2; curl -fsS --max-time 5 http://127.0.0.1:'+connection.appPort+'/ >/dev/null',20000);
    if(health.code!==0)throw new Error('Deployment started but the application did not respond on port '+connection.appPort+'. Check its logs on the server.');
    return {status:'deployed',url:connection.publicUrl??'http://'+connection.host+':'+connection.appPort,provider:connection.provider,host:connection.host,port:connection.appPort,logs:(install.output+'\n'+buildOutput+'\n'+started.output).slice(-10000)};
  });
}
export async function testSsh(config:Config,connection:ByocConnection){
  return withSsh(config,connection,async client=>{
    const result=await exec(client,'printf SHIPIT_SSH_OK',10000);
    if(result.code!==0||!result.output.includes('SHIPIT_SSH_OK'))throw new Error('SSH test command failed.');
    return {ok:true,fingerprint:connection.hostFingerprint};
  });
}

export async function runRemote(config:Config,connection:ByocConnection,command:string){
  return withSsh(config,connection,client=>exec(client,command,30000));
}
