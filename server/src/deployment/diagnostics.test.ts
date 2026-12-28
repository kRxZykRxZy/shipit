import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseDeploymentFailure } from './diagnostics.js';

test('diagnoses dependency resolution failures',()=>{
  const result=diagnoseDeploymentFailure('npm ERR! ERESOLVE unable to resolve dependency tree');
  assert.equal(result.category,'dependency');
  assert.equal(result.confidence,'high');
  assert.ok(result.recommendedActions.length>0);
});
test('diagnoses memory exhaustion',()=>{
  const result=diagnoseDeploymentFailure('FATAL ERROR: JavaScript heap out of memory');
  assert.equal(result.category,'memory');
});
test('does not invent a cause for unknown logs',()=>{
  const result=diagnoseDeploymentFailure('deployment output without a known error');
  assert.equal(result.category,'unknown');
  assert.equal(result.confidence,'low');
});
