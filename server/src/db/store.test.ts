import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from './store.js';
import type { Config } from '../config.js';
import { encrypt,randomToken,sha256 } from '../lib/crypto.js';

const config:Config={
  nodeEnv:'test',port:8787,appUrl:'http://localhost:5173',encryptionKey:new Uint8Array(32),
  databaseDriver:'sqlite',sqlitePath:':memory:',
  whopApiBase:'https://sandbox-api.whop.com/api/v1',whopApiVersionDate:'2026-12-23'
};
test('SQLite store persists projects, source files, API keys and encrypted BYOC connections',async()=>{
  const db=new Store(config);
  const p=await db.createProject('dev-user','Demo',null);
  assert.equal((await db.getProject('dev-user',p.id))?.name,'Demo');
  await db.saveFiles(p.id,[{path:'server.js',content:'console.log(1)'}]);
  assert.equal((await db.listFiles(p.id))[0]?.content,'console.log(1)');
  await db.createApiKey({id:randomToken(),userId:'dev-user',name:'test',prefix:'shipit_',keyHash:sha256('secret'),createdAt:new Date().toISOString(),lastUsedAt:null,revokedAt:null});
  assert.equal((await db.findApiKey(sha256('secret')))?.name,'test');
  const timestamp=new Date().toISOString();
  await db.createByocConnection({id:'conn-1',userId:'dev-user',name:'My AWS VM',provider:'aws',host:'203.0.113.10',sshPort:22,username:'ubuntu',privateKeyEncrypted:encrypt(config.encryptionKey,'private-key-material'),hostFingerprint:'SHA256:abc123',basePath:'/opt/shipit',appPort:3000,publicUrl:null,createdAt:timestamp,updatedAt:timestamp});
  const connections=await db.listByocConnections('dev-user');
  assert.equal(connections.length,1);
  assert.equal(connections[0]?.provider,'aws');
  assert.equal((await db.getByocConnection('dev-user','conn-1'))?.privateKeyEncrypted,connections[0]?.privateKeyEncrypted);
  await db.deleteByocConnection('dev-user','conn-1');
  assert.equal((await db.listByocConnections('dev-user')).length,0);
  await db.close();
});
