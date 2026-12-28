import test from 'node:test';
import assert from 'node:assert/strict';
import { shellQuote,sha256 } from '../lib/crypto.js';

test('project path segments are protected from shell interpolation',()=>{
  assert.equal(shellQuote("hello'; echo bad"),"'hello'\\''; echo bad'");
});
test('SHA-256 produces stable hashes suitable for API key lookup',()=>{
  assert.equal(sha256('shipit-secret').length,64);
});
