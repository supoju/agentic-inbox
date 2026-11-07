import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { transform } from 'esbuild';

// Transport-only release: retain the deployed frontend, authentication,
// inbound handlers, mailbox storage and DO implementation byte-for-byte.
const [backupRoot,outDir]=process.argv.slice(2);
if(!backupRoot||!outDir)throw Error('Usage: node scripts/build-mailjet-overlay.mjs BACKUP_ROOT OUT_DIR');
const manifest=JSON.parse(fs.readFileSync(path.join(backupRoot,'production-modules-before.json'),'utf8'));
const entry=manifest.find(m=>/^assets\/worker-entry-[\w-]+\.js$/.test(m.name));
if(!entry)throw Error('Missing unique deployed worker entry');
const original=fs.readFileSync(path.join(backupRoot,'production-modules-before',entry.name),'utf8');
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
if(sha(original)!==entry.sha256)throw Error('Production baseline hash changed');
const start='function toBindingAttachmentContent(content) {';
const end='const API_ORIGIN = "https://api.cloudflare.com";';
if(original.split(start).length!==2||original.split(end).length!==2)throw Error('Ambiguous transport boundaries');
const begin=original.indexOf(start),finish=original.indexOf(end,begin);
const input=fs.readFileSync('workers/email-sender.ts','utf8');
const compiled=(await transform(input,{loader:'ts',format:'esm',target:'es2022',legalComments:'none',minify:false})).code;
const body=compiled.replace(/\nexport \{[\s\S]*?\};\s*$/,'\n');
if(body===compiled)throw Error('Expected explicit export block');
for(const name of [...body.matchAll(/^(?:async )?function ([A-Za-z_$][\w$]*)\(/gm)].map(m=>m[1])){
 const outside=original.slice(0,begin)+original.slice(finish);
 if(new RegExp('(?:function|const|let|var)\\s+'+name+'\\b').test(outside))throw Error('Global identifier collision: '+name);
}
fs.mkdirSync(outDir,{recursive:true});
const records=[];
for(const m of manifest){
 const content=m.name===entry.name?Buffer.from(original.slice(0,begin)+body+original.slice(finish)):fs.readFileSync(path.join(backupRoot,'production-modules-before',m.name));
 const file=path.join(outDir,m.name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);
 records.push({name:m.name,before:m.sha256,after:sha(content),changed:m.sha256!==sha(content)});
}
if(records.filter(r=>r.changed).length!==1)throw Error('Only one deployed module may change');
fs.writeFileSync(path.join(outDir,'transport.mjs'),compiled);
for(const name of ['mailjet-outbound','resend-outbound','domain-transport']){
 const test=fs.readFileSync('tests/'+name+'.test.mjs','utf8').replaceAll('../workers/email-sender.ts','./transport.mjs');
 fs.writeFileSync(path.join(outDir,name+'.test.mjs'),test);
}
const settings=JSON.parse(fs.readFileSync(path.join(backupRoot,'production-settings-before.json'),'utf8')).data.result;
const doBindings=settings.bindings.filter(b=>b.type==='durable_object_namespace').map(b=>({name:b.name,class_name:b.class_name}));
fs.writeFileSync(path.join(outDir,'wrangler.json'),JSON.stringify({name:'agentic-inbox-transport-local-check',main:'index.js',no_bundle:true,compatibility_date:settings.compatibility_date,compatibility_flags:settings.compatibility_flags,rules:[{type:'ESModule',globs:['assets/**/*.js'],fallthrough:true}],durable_objects:{bindings:doBindings},r2_buckets:[{binding:'BUCKET',bucket_name:'transport-local-check'}],vars:{AUTH_PROVIDER:'cloudflare',OUTBOUND_EMAIL_PROVIDER:'resend',OUTBOUND_MAILJET_DOMAINS:'zecview.com,restorephoto.org',DOMAINS:'zecview.com,restorephoto.org'},migrations:[{tag:'v1',new_sqlite_classes:doBindings.map(b=>b.class_name)}]},null,2));
fs.writeFileSync(path.join(outDir,'assembly-manifest.json'),JSON.stringify({source_sha256:sha(input),entry:entry.name,unchanged_prefix:sha(original.slice(0,begin)),unchanged_suffix:sha(original.slice(finish)),modules:records},null,2));
console.log(JSON.stringify({outDir,modules:records},null,2));
