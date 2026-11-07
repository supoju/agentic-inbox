import test from 'node:test';
import assert from 'node:assert/strict';
import { sendEmail } from '../workers/email-sender.ts';

test('only configured sender domains route to Mailjet while global Resend remains unchanged', async()=>{
 const env={OUTBOUND_EMAIL_PROVIDER:'resend',OUTBOUND_MAILJET_DOMAINS:'zecview.com,restorephoto.org',MAILJET_API_KEY:'test-public',MAILJET_SECRET_KEY:'test-private',RESEND_API_KEY:'test-resend'};
 let calls=[];
 const transport=async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return url.includes('mailjet')?Response.json({Messages:[{Status:'success',To:[{MessageUUID:'mj-test'}]}]}):Response.json({id:'resend-test'});};
 for(const domain of ['zecview.com','restorephoto.org','gag2.online','mcpconfigdoctor.online','palbreeding.online','other.zecview.com','evilzecview.com']){
  await sendEmail(env,{from:'support@'+domain,to:'owner@example.net',subject:'scope test',text:'Local test only'},transport);
  assert.equal(calls.at(-1).url,['zecview.com','restorephoto.org'].includes(domain)?'https://api.mailjet.com/v3.1/send':'https://api.resend.com/emails',domain);
 }
 assert.equal(env.OUTBOUND_EMAIL_PROVIDER,'resend');
});

test('domain override handles structured From and whitespace/case, but never falls back on missing Mailjet keys', async()=>{
 let calls=0;
 const env={OUTBOUND_EMAIL_PROVIDER:'resend',OUTBOUND_MAILJET_DOMAINS:' ZECVIEW.COM , RestorePhoto.Org ',RESEND_API_KEY:'test-resend'};
 await assert.rejects(sendEmail(env,{from:{name:'Support',email:'support@RESTOREPHOTO.ORG'},to:'owner@example.net',subject:'scope',text:'test'},async()=>{calls++;return Response.json({id:'must-not-run'})}),/missing MAILJET_API_KEY or MAILJET_SECRET_KEY/);
 assert.equal(calls,0);
});

test('Mailjet rejection for an enabled domain does not retry with Resend', async()=>{
 let calls=[];
 const env={OUTBOUND_EMAIL_PROVIDER:'resend',OUTBOUND_MAILJET_DOMAINS:'zecview.com',MAILJET_API_KEY:'test-public',MAILJET_SECRET_KEY:'test-private',RESEND_API_KEY:'test-resend'};
 await assert.rejects(sendEmail(env,{from:'support@zecview.com',to:'owner@example.net',subject:'scope',text:'test'},async url=>{calls.push(url);return Response.json({ErrorMessage:'Hourly sending limit reached'},{status:429})}),/Mailjet API error 429/);
 assert.deepEqual(calls,['https://api.mailjet.com/v3.1/send']);
});
