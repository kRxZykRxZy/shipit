import test from 'node:test';
import assert from 'node:assert/strict';
import { shellQuote,sha256 } from '../lib/crypto.js';
import { runtimeResourcesForPlan } from './resources.js';

test('project path segments are protected from shell interpolation',()=>{
  assert.equal(shellQuote("hello'; echo bad"),"'hello'\\''; echo bad'");
});
test('SHA-256 produces stable hashes suitable for API key lookup',()=>{
  assert.equal(sha256('shipit-secret').length,64);
});

test('runtime compute scales with subscription tier',()=>{
  assert.deepEqual(runtimeResourcesForPlan('free'),{cpu:1,memoryGb:1});
  assert.deepEqual(runtimeResourcesForPlan('pro'),{cpu:2,memoryGb:4});
  assert.deepEqual(runtimeResourcesForPlan('studio'),{cpu:4,memoryGb:8});
});
