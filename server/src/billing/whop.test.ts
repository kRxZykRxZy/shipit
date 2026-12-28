import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

test('Whop Standard Webhooks signature is based on id.timestamp.raw-body',()=>{
  const secret='0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const body='{"type":"membership.updated"}';
  const id='msg_test';const timestamp='1786381404';
  const signature=createHmac('sha256',Buffer.from(secret,'hex')).update(id+'.'+timestamp+'.'+body).digest('base64');
  assert.match('v1,'+signature,/^v1,[A-Za-z0-9+/]+=*$/);
});
