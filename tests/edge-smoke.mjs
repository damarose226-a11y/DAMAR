// Run explicitly with DENO_BIN pointing to a local Deno installation.
// Only loopback network is granted; no production credentials or endpoints.
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import bcrypt from 'bcryptjs';
const password='Fixture-long-password-123';
const owner={id:'11111111-1111-4111-8111-111111111111',username:'fixture-owner',role:'owner',permissions:[],credential_version:'fixture-v1',mfa_secret:null,mfa_last_step:-1,password_hash:await bcrypt.hash(password,4)};
const manager={...owner,id:'22222222-2222-4222-8222-222222222222',username:'fixture-manager',role:'manager'};
const products=[{id:'33333333-3333-4333-8333-333333333333',name_ar:'بقلاوة',name_en:'Baklava',is_visible:true}];
const variants=[{product_id:products[0].id,label:'1kg',price_omr:'3.125'}];
const sessions=[];const quotes=[];const events=[];
const enforceMfa = process.argv.includes('--require-mfa');
const passwordFailures = new Map();
const fake=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://fixture');const chunks=[];for await(const c of req)chunks.push(c);
 const payload=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null;
 const table=u.pathname.split('/').pop();const send=(x,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(x))};
 if(table==='dama_rate_take')return send(true);
 if(table==='dama_login_ip_block'){
  const {p_ip_hash,p_record_failure}=payload;
  const failures=(passwordFailures.get(p_ip_hash)||0)+(p_record_failure?1:0);
  if(p_record_failure)passwordFailures.set(p_ip_hash,failures);
  return send(failures>=8?3600:0);
 }
 if(table==='security_audit'){events.push(payload);return send([],201)}
 if(table==='sessions'&&req.method==='POST'){sessions.push(payload);return send([],201)}
 if(table==='sessions'&&req.method==='DELETE'){
  const adminId=u.searchParams.get('admin_id');
  for(let i=sessions.length-1;i>=0;i--)if(adminId==='eq.'+sessions[i].admin_id)sessions.splice(i,1);
  return send([]);
 }
 if(table==='admins'&&req.method==='PATCH'){
  const account=[owner,manager].find(x=>u.searchParams.get('id')==='eq.'+x.id&&u.searchParams.get('credential_version')==='eq.'+x.credential_version);
  if(!account)return send([]);
  Object.assign(account,payload,{credential_version:'rotated-fixture-version'});
  return send({id:account.id});
 }
 if(table==='sessions'&&req.method==='PATCH'){
  const row = sessions.find(x=>u.searchParams.get('token_hash')==='eq.'+x.token_hash);
  if(!row)return send([]);
  Object.assign(row, payload);
  return send({admin_id:row.admin_id});
 }
 if(table==='dama_issue_quote'&&req.method==='POST'){
  const row={items:payload.p_items,total_baisa:payload.p_total_baisa,reference:'44444444-4444-4444-8444-444444444444',expires_at:new Date(Date.now()+1800000).toISOString()};
  quotes.push(row);
  return send({reference:row.reference,expires_at:row.expires_at},201);
 }
 if(req.method==='GET'){
  let rows=({admins:[owner,manager],sessions,products,product_variants:variants,order_quotes:quotes,settings:[]})[table]||[];
  for(const [k,v] of u.searchParams){if(v.startsWith('eq.'))rows=rows.filter(x=>String(x[k])===v.slice(3));if(v.startsWith('gt.'))rows=rows.filter(x=>String(x[k])>v.slice(3))}
  const fields=u.searchParams.get('select');
  if(table==='products'&&fields?.includes('product_variants(')){
    rows = rows.map(row=>({...row,product_variants:variants.filter(v=>v.product_id===row.id)}));
  }else if(fields&&fields!=='*')rows=rows.map(x=>Object.fromEntries(fields.split(',').map(k=>[k,x[k]])));
  return send(rows);
 }
 return send({message:'fixture unsupported request'},400);
});
fake.listen(0,'127.0.0.1');await once(fake,'listening');const port=fake.address().port;
const secret='fixture-proxy-secret-12345678901234567890';
const child=spawn(process.env.DENO_BIN||'deno',['run','--node-modules-dir=manual','--no-lock','--allow-env','--allow-net=127.0.0.1:'+port+',0.0.0.0:8000','supabase/functions/dama-api/index.ts'],{
 env:{...process.env,SUPABASE_URL:'http://127.0.0.1:'+port,SUPABASE_SERVICE_ROLE_KEY:'fake-test-role-only',DAMA_PROXY_SECRET:secret,DAMA_MFA_KEY:'fake-key-for-isolated-tests-only-123456789',DAMA_REQUIRE_MFA:enforceMfa?'':'0',DAMA_ENABLE_OWNER_SETUP:''},stdio:['ignore','pipe','pipe']});
let logs='';child.stdout.on('data',c=>logs+=c);child.stderr.on('data',c=>logs+=c);
const url='http://127.0.0.1:8000/functions/v1/dama-api';
let passed=0;
async function call(path,{body,session,proxy=true,ip,method=body===undefined?'GET':'POST'}={}){
 const headers={};if(proxy)headers['x-dama-proxy-secret']=secret;if(ip)headers['x-dama-client-ip']=ip;if(session)headers.cookie='dr_session='+session;if(body!==undefined)headers['content-type']='application/json';
 return fetch(url+path,{headers,method,body:body!==undefined?JSON.stringify(body):undefined});
}
try{
 for(let i=0;i<50&&!logs.includes('Listening on');i++)await new Promise(r=>setTimeout(r,100));
 if(!logs.includes('Listening on'))throw Error('Edge failed to start: '+logs);
 let r=await call('/api/products',{proxy:false});assert.equal(r.status,401);passed++;
 r=await call('/api/admin/products');assert.equal(r.status,401);passed++;
 r=await call('/api/auth/login',{body:{username:owner.username,password:'wrong'}});assert.equal(r.status,401);passed++;
 r=await call('/api/auth/login',{body:{username:owner.username,password}});assert.equal(r.status,200);const session=r.headers.get('x-dama-session');assert.ok(session);assert.ok(!('password_hash' in await r.json()));passed++;
 r=await call('/api/auth/me',{session});assert.equal(r.status,200);const profile=await r.json();assert.equal(profile.role,'owner');assert.ok(!('credential_version' in profile));passed++;
 r=await call('/api/setup/status');assert.deepEqual(await r.json(),{needs_setup:false});passed++;
 r=await call('/api/setup/owner',{body:{}});assert.equal(r.status,404);passed++;
 r=await call('/api/auth/login',{body:{username:manager.username,password}});const mgr=r.headers.get('x-dama-session');assert.ok(mgr);
 r=await call('/api/admin/managers',{session:mgr});assert.equal(r.status,403);
 assert.equal((await r.json()).error,enforceMfa?'mfa_enrollment_required':'owner_only');passed++;
 r=await call('/api/admin/products',{session:mgr,body:{ar:'fixture'}});assert.equal(r.status,403);passed++;
 r=await call('/api/quote',{body:{items:[{productId:products[0].id,option:'1kg',quantity:3}]}});assert.equal(r.status,200);const quote=await r.json();assert.equal(quote.totalBaisa,9375);passed++;
 r=await call('/api/admin/quote/verify',{session,body:{reference:quote.reference}});assert.equal(r.status,enforceMfa?403:200);if(!enforceMfa)assert.equal((await r.json()).total_baisa,9375);passed++;
 r=await call('/api/admin/settings',{session,method:'PUT',body:{home_hero_image:'/api/category-image/home_hero_image?v=1'}});
 assert.equal(r.status,enforceMfa?403:200);passed++;
 r=await fetch(url.replace('/dama-api','/dama-api-secure')+'/api/products',{headers:{'x-dama-proxy-secret':secret}});
 assert.equal(r.status,200);passed++;
 const nextPassword='A-different-fixture-password-456';
 r=await call('/api/auth/reset-password',{session:mgr,body:{current_password:'wrong',password:nextPassword}});
 assert.equal(r.status,401);passed++;
 r=await call('/api/auth/reset-password',{session:mgr,body:{current_password:password,password}});
 assert.equal(r.status,400);assert.equal((await r.json()).error,'password_unchanged');passed++;
 r=await call('/api/auth/reset-password',{session:mgr,body:{current_password:password,password:nextPassword}});
 assert.equal(r.status,200);assert.equal(r.headers.get('x-dama-clear-session'),'1');passed++;
 r=await call('/api/auth/me',{session:mgr});assert.equal(r.status,401);passed++;
 r=await call('/api/auth/login',{body:{username:manager.username,password}});assert.equal(r.status,401);passed++;
 r=await call('/api/auth/login',{body:{username:manager.username,password:nextPassword}});assert.equal(r.status,200);passed++;
 r=await call('/api/auth/me',{session});assert.equal(r.status,200);passed++;
 const distinctIp='192.0.2.10';
 for(let n=1;n<=8;n++){
  r=await call('/api/auth/login',{ip:distinctIp,body:{username:manager.username,password:'wrong'}});
  assert.equal(r.status,n===8?429:401);
 }
 assert.equal(r.headers.get('retry-after'),'3600');passed++;
 r=await call('/api/auth/login',{ip:distinctIp,body:{username:owner.username,password}});assert.equal(r.status,429);passed++;
 r=await call('/api/auth/login',{ip:'192.0.2.11',body:{username:owner.username,password}});assert.equal(r.status,200);passed++;
 assert.ok(events.length);console.log('Edge HTTP smoke: '+passed+' checks passed; all requests loopback.');
}finally{child.kill();fake.close()}
