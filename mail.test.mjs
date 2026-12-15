import test from 'node:test';
import assert from 'node:assert/strict';
import {sendAlert} from './mail.mjs';
const env={OWNER_EMAIL:'owner@example.invalid',MAIL_FROM:'orders@example.invalid',RESEND_API_KEY:'mock'};
const row={id:'abc12345',details:JSON.stringify({lines:['2 × Loaf'],total:1350,phone:'555-555-0100',notes:'private'})};

test('retry uses the same email key and omits customer details',async()=>{
  const keys=[];
  const mock=async(url,options)=>{
    keys.push(options.headers['Idempotency-Key']);
    const body=JSON.parse(options.body);
    assert.deepEqual(body.to,[env.OWNER_EMAIL]);
    assert.match(body.text,/13\.50/);
    assert.doesNotMatch(body.text,/555|private/);
    return keys.length===1?new Response(null,{status:503}):Response.json({id:'accepted'});
  };
  assert.equal(await sendAlert(row,env,mock),false);
  assert.equal(await sendAlert(row,env,mock),true);
  assert.deepEqual(keys,['bakery/abc12345','bakery/abc12345']);
});
