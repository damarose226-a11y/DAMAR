const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
test('Express proxy enforces browser policy, session boundaries and accepted API types',async()=>{
 const token = 'a'.repeat(64);
 const calls=[];
 const upstream=http.createServer((req,res)=>{
   calls.push({ path:req.url, secret:req.headers['x-dama-proxy-secret'], ip:req.headers['x-dama-client-ip'], cookie:req.headers.cookie });
   if(req.url.includes('/category-image/')){
     if(req.url.endsWith('/unavailable'))res.statusCode=503;
     res.setHeader('content-type','text/html');
     return res.end('<h1>Temporarily unavailable</h1>');
   }
   res.setHeader('content-type','application/json');
   if(req.url.endsWith('/auth/login'))res.setHeader('x-dama-session',token);
   if(req.url.endsWith('/auth/email-code'))res.setHeader('x-dama-session',token);
   if(req.url.endsWith('/auth/logout'))res.setHeader('x-dama-clear-session','1');
   res.end(JSON.stringify({ok:true}));
 });
 await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
 process.env.NODE_ENV='test';process.env.NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:'+upstream.address().port;process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fake-public';process.env.DAMA_PROXY_SECRET='fixture-secret-not-for-production-1234567890';process.env.DAMA_ALLOWED_ORIGINS='http://fixture.local';delete process.env.VERCEL_ENV;delete process.env.DAMA_READ_ONLY_PREVIEW;
 const adminPath = '/21850463';
 process.env.DAMA_ADMIN_PATH = adminPath;
 const app=require('../server.js');const web=app.listen(0,'127.0.0.1');await new Promise(r=>web.on('listening',r));const origin='http://127.0.0.1:'+web.address().port;
 try{
 let r=await fetch(origin+'/');assert.equal(r.status,200);assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal(r.headers.get('x-frame-options'),'SAMEORIGIN');
 const scriptPolicy = r.headers.get('content-security-policy').split('; ').find(rule => rule.startsWith('script-src '));
 assert.match(scriptPolicy, /sha256-/);
 assert.doesNotMatch(scriptPolicy, /unsafe-inline|unsafe-eval/);
 r = await fetch(origin + adminPath + '?test=1', { redirect: 'manual' });
 assert.equal(r.status, 308);
 assert.equal(r.headers.get('location'), adminPath + '/?test=1');
 r = await fetch(origin + adminPath + '/');
 assert.equal(r.status, 200);
 assert.match(r.headers.get('cache-control'), /private, no-store/);
 assert.match(r.headers.get('x-robots-tag'), /noindex/);
 assert.equal(r.headers.get('referrer-policy'), 'same-origin');
 assert.match(await r.text(), /\.\/admin-theme\.css/);
 assert.equal((await fetch(origin + adminPath + '/admin-theme.css')).status, 200);
 assert.equal((await fetch(origin + adminPath + '/reset')).status, 200);
 for (const oldPath of ['/admin', '/admin/', '/admin/index.html', '/admin/reset.html']) {
   assert.equal((await fetch(origin + oldPath, { redirect: 'manual' })).status, 404);
 }
 const headers = { 'content-type': 'application/json', origin: 'http://fixture.local' };
 r=await fetch(origin+'/api/auth/login',{method:'POST',headers:{...headers,origin:'http://unrelated.invalid'},body:'{}'});assert.equal(r.status,403);assert.equal(calls.length,0);
 r=await fetch(origin+'/api/auth/login',{method:'POST',headers:{...headers,'content-type':'text/plain'},body:'{}'});assert.equal(r.status,415);
 r=await fetch(origin+'/api/auth/login',{method:'POST',headers,body:JSON.stringify({username:'x'.repeat(65_536)})});assert.equal(r.status,413);
 r=await fetch(origin+'/api/auth/login',{method:'POST',headers,body:'{}'});assert.equal(r.status,200);assert.match(r.headers.get('set-cookie'),/^__Host-dr_session=[a-f0-9]{64};.*HttpOnly; Secure; SameSite=Lax/);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(calls[0].secret,process.env.DAMA_PROXY_SECRET);
 r=await fetch(origin+'/api/auth/email-code',{method:'POST',headers,body:'{}'});
 assert.equal(r.status,200);
 assert.match(r.headers.get('set-cookie'),/^__Host-dr_session=[a-f0-9]{64};.*HttpOnly; Secure; SameSite=Lax/);
 const cookie = '__Host-dr_session=' + token;
 r=await fetch(origin+'/api/products',{headers:{cookie}});assert.equal(r.status,200);assert.equal(calls.at(-1).cookie,undefined);
 r=await fetch(origin+'/api/auth/logout',{method:'POST',headers:{...headers,cookie}});assert.equal(r.status,200);assert.equal(calls.at(-1).cookie,'dr_session='+token);assert.match(r.headers.get('set-cookie'),/^__Host-dr_session=;/);
 r=await fetch(origin+'/api/category-image/test');assert.equal(r.status,502);
 r=await fetch(origin+'/api/category-image/unavailable');
 assert.equal(r.status,502);
 assert.match(r.headers.get('cache-control'),/no-store/);
 assert.equal((await r.json()).error,'invalid_upstream_type');
 }finally{delete process.env.DAMA_ADMIN_PATH;web.close();upstream.close()}
});

test('only a positively isolated Vercel deployment gets its exact preview origin',async()=>{
 const appPath=require.resolve('../server.js');
 const backup={...process.env};
 const setup=()=>{delete require.cache[appPath];return require('../server.js')};
 const check=async(app,origin)=>{const web=app.listen(0,'127.0.0.1');await new Promise(r=>web.on('listening',r));try{return await fetch('http://127.0.0.1:'+web.address().port+'/api/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'});}finally{web.close()}};
 const originalFetch=global.fetch;
 // No external request should leave the process. For the one accepted origin, provide a fixture response.
 global.fetch=(url,opts)=>String(url).startsWith('https://test-project.supabase.co/')?Promise.resolve(new Response('{}',{status:200,headers:{'content-type':'application/json'}})):originalFetch(url,opts);
 try {
  Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'preview',VERCEL_URL:'fixture-preview.vercel.app',DAMA_ISOLATED_TEST:'1',DAMA_TEST_SUPABASE_URL:'https://test-project.supabase.co',NEXT_PUBLIC_SUPABASE_URL:'https://test-project.supabase.co',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'fake-public',DAMA_PROXY_SECRET:'fixture-secret-not-for-production-1234567890',DAMA_ALLOWED_ORIGINS:'https://www.damarosesweet.com'});
  delete process.env.DAMA_READ_ONLY_PREVIEW;
  let app=setup();
  assert.equal((await check(app,'https://fixture-preview.vercel.app')).status,200);
  assert.equal((await check(app,'https://attacker.vercel.app')).status,403);
  process.env.VERCEL_ENV='production';app=setup();
  assert.equal((await check(app,'https://fixture-preview.vercel.app')).status,503);
  process.env.VERCEL_ENV='preview';process.env.NEXT_PUBLIC_SUPABASE_URL='https://buejocniilfjvrgzwpxg.supabase.co';app=setup();
  assert.equal((await check(app,'https://fixture-preview.vercel.app')).status,503);
 }finally{global.fetch=originalFetch;for(const k of Object.keys(process.env))if(!(k in backup))delete process.env[k];Object.assign(process.env,backup);delete require.cache[appPath]}
});
