import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from './store.js';
import type { Config } from '../config.js';
import { randomToken,sha256 } from '../lib/crypto.js';

const config:Config={
  nodeEnv:'test',port:8787,appUrl:'http://localhost:5173',encryptionKey:new Uint8Array(32),
  databaseDriver:'sqlite',sqlitePath:':memory:',
  daytonaApiBase:'https://app.daytona.io',daytonaToolboxBase:'https://proxy.app.daytona.io',
  daytonaImage:'node:22-bookworm',daytonaMaxActiveApps:3,daytonaIdleMinutes:5,daytonaAppPort:3000,
  daytonaRuntimeCpu:1,daytonaRuntimeMemoryGb:1,daytonaRuntimeDiskGb:3,
  daytonaBuildCpu:4,daytonaBuildMemoryGb:8,daytonaBuildDiskGb:10,
  whopApiBase:'https://sandbox-api.whop.com/api/v1',whopApiVersionDate:'2026-12-23',
  buildMinutes:{free:60,pro:300,studio:900}
};
test('SQLite store persists projects, source files and metered build usage',async()=>{
  const db=new Store(config);
  const p=await db.createProject('dev-user','Demo',null);
  assert.equal((await db.getProject('dev-user',p.id))?.name,'Demo');
  await db.saveFiles(p.id,[{path:'server.js',content:'console.log(1)'}]);
  assert.equal((await db.listFiles(p.id))[0]?.content,'console.log(1)');
  await db.addBuildSeconds('dev-user','2026-12',45);
  assert.equal(await db.getBuildSeconds('dev-user','2026-12'),45);
  await db.addBuildSeconds('dev-user','2026-12',15);
  assert.equal(await db.getBuildSeconds('dev-user','2026-12'),60);
  await db.createApiKey({id:randomToken(),userId:'dev-user',name:'test',prefix:'shipit_',keyHash:sha256('secret'),createdAt:new Date().toISOString(),lastUsedAt:null,revokedAt:null});
  assert.equal((await db.findApiKey(sha256('secret')))?.name,'test');
  await db.close();
});
