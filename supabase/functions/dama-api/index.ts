
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import bcrypt from "npm:bcryptjs@2.4.3";
import { backgroundPages, readPageBackground, savePageBackground } from './page-backgrounds.ts';
import { validImageUpload } from './media-validation.ts';
import { deliverEmailCode, EMAIL_CHALLENGE, EMAIL_CODE, EMAIL_CODE_MINUTES, emailCodeDigest, emailLoginConfig, newEmailLoginChallenge } from './email-login.ts';

import { imageParts, validPassword, validUsername, normalizeVariants, quoteItems, safeEqual, base32, verifyTotp, protectSecret, revealSecret, videoHeaderValid } from './security.ts';
const PROXY_SECRET = Deno.env.get('DAMA_PROXY_SECRET') || '';
const MFA_KEY = Deno.env.get('DAMA_MFA_KEY') || '';
const MFA_REQUIRED = Deno.env.get('DAMA_REQUIRE_MFA') !== '0';
const OWNER_SETUP_ENABLED = Deno.env.get('DAMA_ENABLE_OWNER_SETUP') === '1';
const EMAIL_ONLY_MANAGER = Deno.env.get('DAMA_EMAIL_ONLY_MANAGER') === '1';
const EMAIL_LOGIN_ADMIN_ID = (Deno.env.get('DAMA_EMAIL_LOGIN_ADMIN_ID') || '').trim().toLowerCase();
const EMAIL_LOGIN = emailLoginConfig({
  to: (Deno.env.get('DAMA_EMAIL_LOGIN_ADDRESS') || '').trim().toLowerCase(),
  from: Deno.env.get('DAMA_EMAIL_LOGIN_FROM') || '',
  apiKey: Deno.env.get('DAMA_RESEND_API_KEY') || '',
  codeKey: Deno.env.get('DAMA_EMAIL_LOGIN_CODE_KEY') || '',
});
const PUBLIC_SETTINGS = ['whatsapp','address','category_image_baklava','category_image_qashtah','category_image_kunafa','category_image_dry','category_image_icecream','category_image_gifts','home_hero_image','home_video_url','about_video_url','menu_data'];
const CATEGORY_IMAGES = new Set(PUBLIC_SETTINGS.filter(key => key.startsWith('category_image_') || key === 'home_hero_image'));
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const DUMMY_PASSWORD_HASH = '$2a$12$itqWz5rvVgCWqK1dkf0FT.HOMi.fYf56QE2z9QE7/vyCgHjMfR0Iu'; // fixed, non-secret hash for equal-cost failed lookups
const ALL_PERMS = ['product_add','product_edit','product_delete','offer_manage','picks_manage','settings_manage'];
const CATS = ['بقلاوات','قشاطي','كنافة','نواشف','بوظة','هدايا داما روز'];
const VIDEO_BUCKET = 'dama-rose-media';
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const VIDEO_MIME_TYPES = ['video/mp4','video/webm','video/quicktime'];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SESSION_TOKEN = /^[a-f0-9]{64}$/;

class InvalidRequest extends Error {
  constructor(code: string, readonly status: number) {
    super(code);
  }
}


function json(data: unknown, status = 200, extra: HeadersInit = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options':'nosniff', 'cache-control':'no-store', ...extra }
  });
}

function parseCookies(req: Request) {
  const out: Record<string,string> = Object.create(null);
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try {out[part.slice(0,i).trim()] = decodeURIComponent(part.slice(i+1).trim());} catch {} }
  }
  return out;
}

async function sha256(s: string) {
  const b = new TextEncoder().encode(s);
  const d = await crypto.subtle.digest('SHA-256', b);
  return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,'0')).join('');
}

async function sessionHash(token: string) {
  return sha256(SERVICE_ROLE_KEY + ':' + token);
}

function routePath(req: Request) {
  return new URL(req.url).pathname.replace(/^\/(?:functions\/v1\/)?dama-api(?:-secure)?(?=\/|$)/, '') || '/';
}

async function bodyJson(req: Request) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')) {
    throw new InvalidRequest('unsupported_media_type', 415);
  }
  const large = /^\/api\/admin\/(?:products(?:\/[^/]+)?|settings|page-background\/[^/]+)$/.test(routePath(req));
  const limit = large ? 8_000_000 : 65_536;
  if (Number(req.headers.get('content-length')) > limit) throw new InvalidRequest('body_too_large', 413);
  if (!req.body) return {};
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new InvalidRequest('body_too_large', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw new InvalidRequest('invalid_json', 400);
}

async function getAdmin(req: Request) {
  const token = parseCookies(req).dr_session;
  if (!SESSION_TOKEN.test(token || '')) return null;
  const hash = await sessionHash(token);
  const now = new Date().toISOString();
  const { data: sess } = await supabase.from('sessions')
    .select('admin_id,expires_at,credential_version,email_verified')
    .eq('token_hash', hash)
    .gt('expires_at', now)
    .gt('last_seen_at',new Date(Date.now()-30*60*1000).toISOString())
    .maybeSingle();
  if (!sess) return null;
  const { data: admin } = await supabase.from('admins')
    .select('id,username,role,permissions,mfa_secret,credential_version')
    .eq('id', sess.admin_id)
    .maybeSingle();
  if(!admin||admin.credential_version!==sess.credential_version)return null;
  const restrictedManager = EMAIL_ONLY_MANAGER && admin.role === 'manager';
  if (restrictedManager && (!matchesEmailAccount(admin) || !sess.email_verified)) return null;
  const { data: touched, error } = await supabase.from('sessions').update({ last_seen_at: now })
    .eq('token_hash', hash).eq('credential_version', admin.credential_version)
    .select('admin_id').maybeSingle();
  if (error || !touched) return null;
  const {mfa_secret,credential_version,...safe}=admin;
  return {...safe,credential_version,mfa_enabled:Boolean(mfa_secret),email_mfa:restrictedManager};
}

function hasPerm(admin: any, perm: string) {
  return admin?.role === 'owner' || (admin?.permissions || []).includes(perm);
}

async function getProducts(all = false, pick = false, id?: string) {
  let q = supabase.from('products').select('*').order('created_at', { ascending: false });
  if (!all) q = q.eq('is_visible', true);
  if (pick) q = q.eq('is_pick', true);
  if (id) q = q.eq('id', id);
  const { data: products, error } = await q;
  if (error) throw error;
  if (!products?.length) return [];
  const ids = products.map((p:any)=>p.id);
  const { data: variants, error: ve } = await supabase.from('product_variants')
    .select('*').in('product_id', ids).order('sort_order', { ascending: true });
  if (ve) throw ve;
  return products.map((p:any)=>({
    id:p.id, ar:p.name_ar, en:p.name_en, category:p.category,
    image:/^data:image\//i.test(p.image_data || '')
      ? (p.is_visible ? '/api/product-image/' : '/api/admin/product-image/') + p.id
      : '',
    pick:p.is_pick, visible:p.is_visible,
    variants:(variants||[]).filter((v:any)=>v.product_id===p.id).map((v:any)=>({
      id:v.id,size:v.label,price:Number(v.price_omr)
    }))
  }));
}

async function rateTake(name:string,limit:number,window=900){
 const {data,error}=await supabase.rpc('dama_rate_take',{p_bucket:await sha256(name),p_limit:limit,p_window:window});
 if(error)throw error;
 return data===true;
}
async function authenticateRate(req:Request,username:string){
 const ip=req.headers.get('x-dama-client-ip')||'unknown';
 return await rateTake('login:global',300)&&await rateTake('login:ip:'+ip,30)&&await rateTake('login:user:'+username.toLowerCase(),10);
}
async function loginIpBlock(ipHash: string, recordFailure = false) {
  const { data, error } = await supabase.rpc('dama_login_ip_block', {
    p_ip_hash: ipHash, p_record_failure: recordFailure,
  });
  if (error) throw error;
  return Number(data);
}

function loginBlocked(seconds: number) {
  return json({error:'login_ip_blocked'},429,{'Retry-After':String(seconds)});
}

async function audit(actor:string|null,action:string,target:string|null,status:number){
 const {error}=await supabase.from('security_audit').insert({actor,action,target,status});
 if(error)console.error('security_audit_failed',error.code);
}
async function requireCurrentPassword(adminId:string,password:unknown){
 if(typeof password!=='string'||new TextEncoder().encode(password).length>72)return false;
 const {data}=await supabase.from('admins').select('password_hash').eq('id',adminId).maybeSingle();
 return Boolean(data&&await bcrypt.compare(password,data.password_hash));
}
async function createSession(adminId: string,credentialVersion:string,emailVerified:boolean) {
  const token = crypto.randomUUID().replaceAll('-','') + crypto.randomUUID().replaceAll('-','');
  const hash = await sessionHash(token);
  const expires = new Date(Date.now()+8*3600*1000).toISOString();
  await supabase.from('sessions').delete().lte('expires_at', new Date().toISOString());
  const { error } = await supabase.from('sessions').insert({ token_hash: hash, admin_id: adminId, expires_at: expires,credential_version:credentialVersion,email_verified:emailVerified,last_seen_at:new Date().toISOString() });
  if (error) throw error;
  return token;
}

type LoginAdmin = {
  id: string;
  username: string;
  role: string;
  permissions: string[] | null;
  credential_version: string;
  mfa_secret: string | null;
};

function matchesEmailAccount(admin: Pick<LoginAdmin, 'id' | 'username'>) {
  return Boolean(EMAIL_LOGIN && admin.id === EMAIL_LOGIN_ADMIN_ID && EMAIL_LOGIN.to === admin.username.toLowerCase());
}

async function signedIn(admin: LoginAdmin, emailVerified = false) {
  const session = await createSession(admin.id, admin.credential_version, emailVerified);
  await audit(admin.id, 'login', null, 200);
  return json({
    id: admin.id, username: admin.username, role: admin.role,
    permissions: admin.permissions || [], mfa_enabled: Boolean(admin.mfa_secret),
    email_mfa: EMAIL_ONLY_MANAGER && admin.role === 'manager' && emailVerified,
  }, 200, { 'x-dama-session': session });
}

async function requestEmailCode(admin: LoginAdmin, config: NonNullable<typeof EMAIL_LOGIN>) {
  if (!await rateTake('login:email:send:' + admin.id, 1, 60)) return json({ error: 'too_many_attempts' }, 429);
  const { token, code } = newEmailLoginChallenge();
  const tokenHash = await sha256(token);
  const { error } = await supabase.from('admin_email_challenges').upsert({
    admin_id: admin.id,
    credential_version: admin.credential_version,
    token_hash: tokenHash,
    code_hash: emailCodeDigest(config.codeKey, token, code),
    expires_at: new Date(Date.now() + EMAIL_CODE_MINUTES * 60_000).toISOString(),
    attempts: 0,
  }, { onConflict: 'admin_id' });
  if (error) throw error;
  if (!await deliverEmailCode(config, code, tokenHash)) {
    await supabase.from('admin_email_challenges').delete().eq('token_hash', tokenHash);
    await audit(admin.id, 'login_email_delivery_failed', null, 503);
    return json({ error: 'email_delivery_unavailable' }, 503);
  }
  await audit(admin.id, 'login_email_sent', null, 202);
  return json({ email_challenge: token }, 202);
}

async function publicSettings(version = Date.now()) {
  const { data, error } = await supabase.from('settings').select('key,value').in('key', PUBLIC_SETTINGS);
  if (error) throw error;
  return Object.fromEntries((data || []).map(({ key, value }) => [
    key, CATEGORY_IMAGES.has(key) && value ? '/api/category-image/' + key + '?v=' + version : value
  ]));
}

async function productImage(id: string, includeHidden = false) {
  if (!UUID.test(id)) return json({ error: 'not_found' }, 404);
  let query = supabase.from('products').select('image_data').eq('id', id);
  if (!includeHidden) query = query.eq('is_visible', true);
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  const image = imageParts(data?.image_data);
  if (!image) return json({ error: 'not_found' }, 404);
  const bytes = Uint8Array.from(atob(image.base64), character => character.charCodeAt(0));
  return new Response(bytes, { headers: {
    'content-type': image.mime, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
  } });
}

function normalizeMenuData(raw: unknown) {
  const source = typeof raw === 'string' ? raw : JSON.stringify(raw ?? []);
  if (source.length > 250000) throw new Error('menu_too_large');
  const parsed = JSON.parse(source);
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 30) throw new Error('invalid_menu_sections');
  let totalItems = 0;
  const text = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max);
  const normalized = parsed.map((section: any, sectionIndex: number) => {
    if (!section || typeof section !== 'object' || !Array.isArray(section.items) || section.items.length > 100) throw new Error('invalid_menu_section');
    const ar = text(section.ar, 120), en = text(section.en, 120);
    if (!ar) throw new Error('menu_section_name_required');
    totalItems += section.items.length;
    const items = section.items.map((item: any, itemIndex: number) => {
      if (!item || typeof item !== 'object') throw new Error('invalid_menu_item');
      const itemAr = text(item.ar, 180), price = text(item.price, 30);
      if (!itemAr || !price) throw new Error('menu_item_required');
      return {
        id: text(item.id, 100) || `item-${sectionIndex + 1}-${itemIndex + 1}`,
        ar: itemAr,
        en: text(item.en, 180),
        price,
        unit_ar: text(item.unit_ar, 80),
        unit_en: text(item.unit_en, 80)
      };
    });
    return {id:text(section.id,100)||`section-${sectionIndex + 1}`,ar,en,items};
  });
  if (totalItems > 500) throw new Error('menu_too_many_items');
  return JSON.stringify(normalized);
}

async function handler(req: Request, adminSession: Awaited<ReturnType<typeof getAdmin>>): Promise<Response> {
  const path = routePath(req);
  const method = req.method.toUpperCase();

  const publicBackground = path.match(/^\/api\/page-background\/([a-z-]+)(\/image)?$/);
  if (publicBackground && method === 'GET') {
    const [, page, image] = publicBackground;
    if (!backgroundPages.has(page)) return json({error:'not_found'},404);
    return readPageBackground(supabase, page, Boolean(image), new URL(req.url).searchParams.get('v'));
  }

  if (path === '/api/health' && method === 'GET') {
    const { error } = await supabase.from('settings').select('key').limit(1);
    return error ? json({ok:false,error:'db_unavailable'},503) : json({ok:true,service:'dama-rose',backend:'supabase'});
  }

  if (path === '/api/setup/status' && method === 'GET') {
    if (!OWNER_SETUP_ENABLED) return json({needs_setup:false});
    const { count, error } = await supabase.from('admins').select('*',{count:'exact',head:true}).eq('role','owner');
    if (error) throw error;
    return json({needs_setup:(count||0)===0});
  }

  if (path === '/api/setup/owner' && method === 'POST') {
    if (!OWNER_SETUP_ENABLED) return json({error:'not_found'},404);
    const { count, error: countError } = await supabase.from('admins').select('*',{count:'exact',head:true}).eq('role','owner');
    if (countError) throw countError;
    if ((count||0) > 0) return json({error:'already_configured'},409);
    if(!await rateTake('setup:global',10))return json({error:'too_many_attempts'},429);
    const b:any = await bodyJson(req);
    const username = String(b.username||'').trim();
    const password = String(b.password||'');
    const setupToken = String(b.setup_token||'');
    if (!validUsername(username) || !validPassword(password) || !setupToken) return json({error:'invalid_setup'},400);
    const { data: row } = await supabase.from('settings').select('value').eq('key','_setup_token_hash').maybeSingle();
    if (!row || !safeEqual(await sha256(setupToken), row.value)) return json({error:'invalid_setup_token'},403);
    const hash = await bcrypt.hash(password, 12);
    const id = crypto.randomUUID();
    const { error } = await supabase.from('admins').insert({
      id, username, password_hash: hash, role:'owner', permissions:ALL_PERMS
    });
    if (error) return json({error:error.code==='23505'?'username_taken':'setup_failed'},400);
    await supabase.from('settings').delete().eq('key','_setup_token_hash');
    await audit(id,'setup',null,200);
    return json({created:true});
  }

  if (path.startsWith('/api/category-image/') && method === 'GET') {
    const key = path.slice('/api/category-image/'.length);
    if (!CATEGORY_IMAGES.has(key)) return new Response(null,{status:404});
    const { data, error } = await supabase.from('settings').select('value').eq('key',key).maybeSingle();
    if (error || !data?.value) return new Response(null,{status:404});
    const image=imageParts(data.value);
    if(!image)return new Response(null,{status:404});
    const bytes=Uint8Array.from(atob(image.base64),c=>c.charCodeAt(0));
    return new Response(bytes,{headers:{'content-type':image.mime,'x-content-type-options':'nosniff','cache-control':'public, max-age=300'}});
  }

  if (path.startsWith('/api/product-image/') && method === 'GET') {
    return productImage(path.slice('/api/product-image/'.length));
  }

  if (path === '/api/snapshot' && method === 'GET') {
    const [products, settings, { data, error }] = await Promise.all([
      getProducts(), publicSettings(), supabase.from('settings').select('value').eq('key', '_site_snapshot').maybeSingle()
    ]);
    if (error) throw error;
    let updated_at = null;
    if (data?.value) {
      try { updated_at = JSON.parse(data.value).updated_at || null; } catch {}
    }
    return json({ products, settings, updated_at });
  }

  if (path === '/api/products' && method === 'GET') {
    const u = new URL(req.url);
    return json(await getProducts(false, u.searchParams.get('pick')==='1'));
  }
  const productMatch = path.match(/^\/api\/products\/([^/]+)$/);
  if (productMatch && method === 'GET') {
    if (!UUID.test(productMatch[1])) return json({ error: 'not_found' }, 404);
    const xs = await getProducts(false,false,productMatch[1]);
    return xs.length ? json(xs[0]) : json({error:'not_found'},404);
  }
  if (path === '/api/offers' && method === 'GET') {
    const { data, error } = await supabase.from('offers')
      .select('id,title_ar,title_en,body,value_text')
      .eq('is_visible',true).order('created_at',{ascending:false});
    if (error) throw error;
    return json((data||[]).map((o:any)=>({id:o.id,ar:o.title_ar,en:o.title_en,text:o.body,value:o.value_text})));
  }
  if (path === '/api/settings' && method === 'GET') {
    return json(await publicSettings());
  }
  if (path === '/api/auth/reset-password' && method === 'POST') {
    const current = await getAdmin(req);
    if (!current) return json({error:'unauthorized'},401);
    const b:any = await bodyJson(req);
    const password = String(b.password||'');
    if (!validPassword(password)) return json({error:'invalid_password'},400);
    if(!await rateTake('reset:'+current.id,5)||!await requireCurrentPassword(current.id,b.current_password))return json({error:'invalid_credentials'},401);
    const password_hash = await bcrypt.hash(password,12);
    if (password === b.current_password) return json({error:'password_unchanged'},400);
    const { data: changed, error } = await supabase.from('admins')
      .update({password_hash, mfa_pending:null, mfa_pending_until:null})
      .eq('id',current.id).eq('credential_version',current.credential_version)
      .select('id').maybeSingle();
    if (error) throw error;
    if (!changed) return json({error:'session_expired'},401);
    await audit(current.id,'password_changed',current.id,200);
    await supabase.from('sessions').delete().eq('admin_id',current.id);
    return json({ok:true},200,{'x-dama-clear-session':'1'});
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const b:any = await bodyJson(req);
    const username = String(b.username||'').trim();
    const password = String(b.password||'');
    const ipHash = await sha256('admin-login:' + (req.headers.get('x-dama-client-ip') || 'unknown'));
    const blocked = await loginIpBlock(ipHash);
    if (blocked > 0) return loginBlocked(blocked);
    if(!validUsername(username)||!password||new TextEncoder().encode(password).length>72)return json({error:'invalid_credentials'},401);
    if(!await authenticateRate(req,username))return json({error:'too_many_attempts'},429);
    const admins = supabase.from('admins').select('*');
    const {data:admin,error}=await (EMAIL_ONLY_MANAGER && UUID.test(EMAIL_LOGIN_ADMIN_ID) && EMAIL_LOGIN?.to===username.toLowerCase()
      ? admins.eq('id',EMAIL_LOGIN_ADMIN_ID)
      : admins.eq('username',username)).maybeSingle();
    if(error)throw error;
    const validPasswordResult=await bcrypt.compare(password,admin?.password_hash||DUMMY_PASSWORD_HASH);
    const valid=!!admin&&validPasswordResult;
    if (!valid) {
      const retryAfter = await loginIpBlock(ipHash, true);
      await audit(null,'login_failed',null,401);
      return retryAfter > 0 ? loginBlocked(retryAfter) : json({error:'invalid_credentials'},401);
    }
    const activeBlock = await loginIpBlock(ipHash);
    if (activeBlock > 0) return loginBlocked(activeBlock);
    if (EMAIL_ONLY_MANAGER && admin.role === 'manager') {
      if (admin.id !== EMAIL_LOGIN_ADMIN_ID) return json({error:'invalid_credentials'},401);
      if (!EMAIL_LOGIN || !matchesEmailAccount(admin)) return json({error:'email_delivery_unavailable'},503);
      return requestEmailCode(admin,EMAIL_LOGIN);
    }
    const needsEmail = admin.id === EMAIL_LOGIN_ADMIN_ID;
    if (needsEmail && EMAIL_LOGIN?.to !== admin.username.toLowerCase()) {
      return json({ error: 'email_delivery_unavailable' }, 503);
    }
    if(admin.mfa_secret){
      if(!b.otp)return json({error:'mfa_required'},403);
      if(typeof b.otp==='string'&&/^[A-Z2-7]{26}$/.test(b.otp)){
        const hash=await sha256(SERVICE_ROLE_KEY+':recovery:'+b.otp);
        const {data:used,error}=await supabase.from('mfa_recovery_codes').delete().eq('admin_id',admin.id).eq('code_hash',hash).select('admin_id').maybeSingle();
        if(error||!used)return json({error:'invalid_otp'},401);
        await audit(admin.id,'mfa_recovery_used',null,200);
      }else{
        const step=await verifyTotp(await revealSecret(admin.mfa_secret,MFA_KEY),b.otp,Number(admin.mfa_last_step));
        if(step===null)return json({error:'invalid_otp'},401);
        const {data:used,error:ue}=await supabase.from('admins').update({mfa_last_step:step}).eq('id',admin.id).lt('mfa_last_step',step).eq('credential_version',admin.credential_version).select('id').maybeSingle();
        if(ue||!used)return json({error:'invalid_otp'},401);
      }
    }
    if (needsEmail && EMAIL_LOGIN) return requestEmailCode(admin, EMAIL_LOGIN);
    return signedIn(admin);
  }

  if (path === '/api/auth/email-code' && method === 'POST') {
    if (!EMAIL_LOGIN || !UUID.test(EMAIL_LOGIN_ADMIN_ID)) return json({ error: 'not_found' }, 404);
    const input = await bodyJson(req);
    const token = input?.challenge;
    const code = input?.code;
    if (typeof token !== 'string' || !EMAIL_CHALLENGE.test(token) ||
        typeof code !== 'string' || !EMAIL_CODE.test(code)) return json({ error: 'invalid_email_code' }, 401);
    const ip = req.headers.get('x-dama-client-ip') || 'unknown';
    const blocked = await loginIpBlock(await sha256('admin-login:' + ip));
    if (blocked > 0) return loginBlocked(blocked);
    if (!await rateTake('login:email:confirm', 180, 60) || !await rateTake('login:email:ip:' + ip, 30, 60)) {
      return json({ error: 'too_many_attempts' }, 429);
    }
    const { data: confirmed, error: verifyError } = await supabase.rpc('dama_verify_admin_email', {
      p_admin_id: EMAIL_LOGIN_ADMIN_ID,
      p_email: EMAIL_LOGIN.to,
      p_token_hash: await sha256(token),
      p_code_hash: emailCodeDigest(EMAIL_LOGIN.codeKey, token, code),
    }).maybeSingle<{ admin_id: string; credential_version: string }>();
    if (verifyError) throw verifyError;
    if (!confirmed) return json({ error: 'invalid_email_code' }, 401);
    const { data: admin, error } = await supabase.from('admins')
      .select('id,username,role,permissions,credential_version,mfa_secret')
      .eq('id', confirmed.admin_id)
      .eq('credential_version', confirmed.credential_version)
      .maybeSingle<LoginAdmin>();
    if (error) throw error;
    if (!admin || admin.username.toLowerCase() !== EMAIL_LOGIN.to) return json({ error: 'invalid_email_code' }, 401);
    await audit(admin.id,'login_email_verified',null,200);
    return signedIn(admin,true);
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const token = parseCookies(req).dr_session;
    if (SESSION_TOKEN.test(token || '')) {
      const { error } = await supabase.from('sessions').delete().eq('token_hash', await sessionHash(token));
      if (error) throw error;
    }
    return json({ok:true},200,{'x-dama-clear-session':'1'});
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const admin = await getAdmin(req);
    if (!admin) return json({error:'unauthorized'},401);
    const {credential_version: _credentialVersion, ...account} = admin;
    return json(account);
  }

  if(path==='/api/quote'&&method==='POST'){
    if(!await rateTake('quote:global',300,60)||!await rateTake('quote:ip:'+(req.headers.get('x-dama-client-ip')||'unknown'),60,60))return json({error:'too_many_attempts'},429);
    const b:any=await bodyJson(req);
    if(!Array.isArray(b.items)||!b.items.length||b.items.length>50)return json({error:'invalid_cart'},400);
    const ids = [...new Set<unknown>(b.items.map((item: any) => item?.productId))];
    if (ids.some(id => typeof id !== 'string' || !UUID.test(id))) return json({ error:'invalid_cart' }, 400);
    const { data: products, error: productError } = await supabase.from('products')
      .select('id,name_ar,name_en,is_visible,product_variants(label,price_omr)')
      .in('id', ids).eq('is_visible', true);
    if (productError) throw productError;
    const quote = quoteItems(b.items, (products || []).map(product => ({
      id: product.id, ar: product.name_ar, en: product.name_en, visible: product.is_visible,
      variants: product.product_variants.map(variant => ({ size: variant.label, price: Number(variant.price_omr) }))
    })));
    if(!quote)return json({error:'invalid_cart'},400);
    const { data, error } = await supabase.rpc('dama_issue_quote', {
      p_items: quote.items, p_total_baisa: quote.totalBaisa,
    }).single<{ reference: string; expires_at: string }>();
    if(error)throw error;
    return json({...quote,reference:data.reference,expiresAt:data.expires_at});
  }
  if(path==='/api/auth/mfa/start'&&method==='POST'){
    const admin=await getAdmin(req);
    if(!admin||admin.mfa_enabled)return json({error:'forbidden'},403);
    if(!await rateTake('mfa:start:'+admin.id,5))return json({error:'too_many_attempts'},429);
    const b:any=await bodyJson(req);
    if(!await requireCurrentPassword(admin.id,b.password))return json({error:'invalid_credentials'},401);
    const secret=base32(crypto.getRandomValues(new Uint8Array(20)));
    const cipher=await protectSecret(secret,MFA_KEY);
    const {data,error}=await supabase.from('admins').update({mfa_pending:cipher,mfa_pending_until:new Date(Date.now()+10*60*1000).toISOString()}).eq('id',admin.id).eq('credential_version',admin.credential_version).is('mfa_secret',null).select('id').maybeSingle();
    if(error||!data)return json({error:'forbidden'},403);
    return json({secret,issuer:'Dama Rose',account:admin.username});
  }
  if(path==='/api/auth/mfa/confirm'&&method==='POST'){
    const admin=await getAdmin(req);
    if(!admin||admin.mfa_enabled)return json({error:'forbidden'},403);
    if(!await rateTake('mfa:confirm:'+admin.id,8))return json({error:'too_many_attempts'},429);
    const b:any=await bodyJson(req);
    const {data:row}=await supabase.from('admins').select('mfa_pending,mfa_pending_until').eq('id',admin.id).maybeSingle();
    if(!row?.mfa_pending||new Date(row.mfa_pending_until)<=new Date())return json({error:'mfa_expired'},400);
    const step=await verifyTotp(await revealSecret(row.mfa_pending,MFA_KEY),b.otp);
    if(step===null)return json({error:'invalid_otp'},401);
    const recoveryCodes=Array.from({length:8},()=>base32(crypto.getRandomValues(new Uint8Array(16))));
    const hashes=await Promise.all(recoveryCodes.map(code=>sha256(SERVICE_ROLE_KEY+':recovery:'+code)));
    const {data,error}=await supabase.rpc('dama_enable_mfa',{p_id:admin.id,p_pending:row.mfa_pending,p_step:step,p_hashes:hashes});
    if(error||!data)return json({error:'mfa_expired'},409);
    await audit(admin.id,'mfa_enabled',null,200);
    return json({ok:true,recoveryCodes},200,{'x-dama-clear-session':'1'});
  }
  if(!path.startsWith('/api/admin/'))return json({error:'not_found'},404);
  const admin = adminSession;
  if (!admin) return json({error:'unauthorized'},401);
  if(MFA_REQUIRED&&!admin.mfa_enabled&&!admin.email_mfa)return json({error:'mfa_enrollment_required'},403);
  if (path.startsWith('/api/admin/product-image/') && method === 'GET') {
    return productImage(path.slice('/api/admin/product-image/'.length), true);
  }
  if(path==='/api/admin/quote/verify'&&method==='POST'){
    const b:any=await bodyJson(req);
    if(typeof b.reference!=='string'||!UUID.test(b.reference))return json({error:'invalid_reference'},400);
    const {data,error}=await supabase.from('order_quotes').select('reference,items,total_baisa,expires_at').eq('reference',b.reference).gt('expires_at',new Date().toISOString()).maybeSingle();
    if(error)throw error;
    return data?json(data):json({error:'quote_not_found'},404);
  }

  const adminBackground = path.match(/^\/api\/admin\/page-background\/([a-z-]+)$/);
  if (adminBackground && method === 'PUT') {
    if (!hasPerm(admin,'settings_manage')) return json({error:'forbidden'},403);
    const page = adminBackground[1];
    if (!backgroundPages.has(page)) return json({error:'not_found'},404);
    return savePageBackground(supabase, page, await bodyJson(req));
  }

  if (path === '/api/admin/home-video-upload' && method === 'POST') {
    if (!hasPerm(admin,'settings_manage')) return json({error:'forbidden'},403);
    if (!await rateTake('video:upload:' + admin.id, 8)) return json({ error: 'too_many_attempts' }, 429);
    const b:any = await bodyJson(req);
    const mimeType = String(b.mimeType||'');
    const ext:Record<string,string> = {'video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov'};
    if (!ext[mimeType]) return json({error:'unsupported_video_type'},400);
    const {data:buckets,error:be} = await supabase.storage.listBuckets();
    if (be) throw be;
    const existing = (buckets||[]).some((bucket:any)=>bucket.name===VIDEO_BUCKET);
    const bucketOptions:any = {public:true,fileSizeLimit:VIDEO_MAX_BYTES,allowedMimeTypes:VIDEO_MIME_TYPES};
    const {error:bucketError} = existing
      ? await supabase.storage.updateBucket(VIDEO_BUCKET,bucketOptions)
      : await supabase.storage.createBucket(VIDEO_BUCKET,bucketOptions);
    if (bucketError) throw bucketError;
    const storagePath = 'homepage/'+crypto.randomUUID()+'.'+ext[mimeType];
    const {data,error} = await supabase.storage.from(VIDEO_BUCKET).createSignedUploadUrl(storagePath);
    if (error) throw error;
    const signedUrl = /^https?:\/\//i.test(data.signedUrl) ? data.signedUrl : SUPABASE_URL.replace(/\/$/,'')+'/storage/v1'+data.signedUrl;
    const publicUrl = supabase.storage.from(VIDEO_BUCKET).getPublicUrl(storagePath).data.publicUrl;
    return json({signedUrl,publicUrl,path:storagePath});
  }

  if (path === '/api/admin/home-video-delete' && method === 'POST') {
    if (!hasPerm(admin,'settings_manage')) return json({error:'forbidden'},403);
    const b:any = await bodyJson(req);
    const storagePath = String(b.path||'');
    if (!/^homepage\/[a-f0-9-]+\.(mp4|webm|mov)$/i.test(storagePath)) return json({error:'invalid_video_path'},400);
    const {error} = await supabase.storage.from(VIDEO_BUCKET).remove([storagePath]);
    if (error) throw error;
    return json({ok:true});
  }

  if (path === '/api/admin/site-refresh' && method === 'POST') {
    if (!hasPerm(admin,'settings_manage')) return json({error:'forbidden'},403);
    const [products, settings] = await Promise.all([getProducts(), publicSettings()]);
    const snapshot = { products, settings, updated_at: new Date().toISOString() };
    const { error } = await supabase.from('settings').upsert({key:'_site_snapshot',value:JSON.stringify(snapshot)},{onConflict:'key'});
    if (error) throw error;
    return json({ok:true,updated_at:snapshot.updated_at,products:products.length});
  }

  const adminPickMatch = path.match(/^\/api\/admin\/products\/([^/]+)\/pick$/);
  if (adminPickMatch && method === 'PUT') {
    if (!hasPerm(admin,'picks_manage')) return json({error:'forbidden'},403);
    const b:any = await bodyJson(req);
    if (typeof b.pick !== 'boolean') return json({error:'invalid_pick'},400);
    const id=adminPickMatch[1];
    if (!UUID.test(id)) return json({ error: 'not_found' }, 404);
    const {data:updated,error} = await supabase.from('products').update({is_pick:b.pick,updated_at:new Date().toISOString()}).eq('id',id).select('id').maybeSingle();
    if (error) throw error;
    if (!updated) return json({error:'not_found'},404);
    const [products, settings] = await Promise.all([getProducts(), publicSettings()]);
    const snapshot = { products, settings, updated_at: new Date().toISOString() };
    const {error:snapshotError}=await supabase.from('settings').upsert({key:'_site_snapshot',value:JSON.stringify(snapshot)},{onConflict:'key'});
    if(snapshotError) throw snapshotError;
    return json({ok:true,pick:b.pick});
  }

  if (path === '/api/admin/products' && method === 'GET') return json(await getProducts(true));

  if (path === '/api/admin/products' && method === 'POST') {
    if (!hasPerm(admin,'product_add')) return json({error:'forbidden'},403);
    const b:any = (await bodyJson(req)) ?? {};
    const ar=String(b.ar||'').trim(), en=String(b.en||''), category=String(b.category||''), variants=normalizeVariants(b.variants);
    if (!ar || ar.length>180 || en.length>180 || !CATS.includes(category) || !variants) return json({error:'invalid_product'},400);
    const image = b.image ?? '';
    if (image !== '' && !validImageUpload(image)) return json({error:'invalid_product_image'},400);
    const id=crypto.randomUUID();
    const pick=hasPerm(admin,'picks_manage')?!!b.pick:false;
    const {error}=await supabase.rpc('dama_save_product',{p_id:id,p_create:true,p_ar:ar,p_en:en,p_category:category,p_pick:pick,p_image:image,p_variants:variants,p_actor:admin.id});
    if(error)throw error;
    await audit(admin.id,'product_add',id,200);
    return json((await getProducts(true,false,id))[0]);
  }

  const adminProductMatch = path.match(/^\/api\/admin\/products\/([^/]+)$/);
  if (adminProductMatch && method === 'PUT') {
    if (!hasPerm(admin,'product_edit')) return json({error:'forbidden'},403);
    const id = adminProductMatch[1];
    if (!UUID.test(id)) return json({ error: 'not_found' }, 404);
    const b:any = (await bodyJson(req)) ?? {};
    const ar=String(b.ar||'').trim(), en=String(b.en||''), category=String(b.category||''), variants=normalizeVariants(b.variants);
    if (!ar || ar.length>180 || en.length>180 || !CATS.includes(category) || !variants) return json({error:'invalid_product'},400);
    const imageUrls = ['/api/product-image/' + id, '/api/admin/product-image/' + id];
    // Older admin tabs send the existing public image URL on edits without an upload.
    const existingImage = typeof b.image === 'string' && imageUrls.includes(b.image.split('?', 1)[0]);
    const replacement = b.image == null || b.image === '' || existingImage ? null : b.image;
    if (replacement !== null && !validImageUpload(replacement)) return json({error:'invalid_product_image'},400);
    const pick = hasPerm(admin, 'picks_manage') ? !!b.pick : null;
    const {error}=await supabase.rpc('dama_save_product',{p_id:id,p_create:false,p_ar:ar,p_en:en,p_category:category,p_pick:pick,p_image:replacement,p_variants:variants,p_actor:admin.id});
    if(error)throw error;
    await audit(admin.id,'product_edit',id,200);
    return json((await getProducts(true,false,id))[0]);
  }
  if (adminProductMatch && method === 'DELETE') {
    if (!hasPerm(admin,'product_delete')) return json({error:'forbidden'},403);
    if (!UUID.test(adminProductMatch[1])) return json({ error: 'not_found' }, 404);
    const {error}=await supabase.from('products').delete().eq('id',adminProductMatch[1]); if(error)throw error;
    return json({ok:true});
  }

  if (path === '/api/admin/offers' && method === 'GET') {
    const {data,error}=await supabase.from('offers').select('*').order('created_at',{ascending:false}); if(error)throw error;
    return json((data||[]).map((o:any)=>({id:o.id,ar:o.title_ar,en:o.title_en,text:o.body,value:o.value_text})));
  }
  if (path === '/api/admin/offers' && method === 'POST') {
    if(!hasPerm(admin,'offer_manage'))return json({error:'forbidden'},403);
    const b:any=await bodyJson(req); const ar=String(b.ar||'').trim(); if(!ar)return json({error:'invalid_offer'},400);
    const id=crypto.randomUUID();
    const {data,error}=await supabase.from('offers').insert({id,title_ar:ar,title_en:String(b.en||''),body:String(b.text||''),value_text:String(b.value||'')}).select().single();
    if(error)throw error; return json({id:data.id,ar:data.title_ar,en:data.title_en,text:data.body,value:data.value_text});
  }
  const offerMatch=path.match(/^\/api\/admin\/offers\/([^/]+)$/);
  if(offerMatch && method==='PUT'){
    if(!hasPerm(admin,'offer_manage'))return json({error:'forbidden'},403);
    const b:any=await bodyJson(req);
    const {data,error}=await supabase.from('offers').update({title_ar:String(b.ar||''),title_en:String(b.en||''),body:String(b.text||''),value_text:String(b.value||''),updated_at:new Date().toISOString()}).eq('id',offerMatch[1]).select().single();
    if(error)throw error; return json({id:data.id,ar:data.title_ar,en:data.title_en,text:data.body,value:data.value_text});
  }
  if(offerMatch && method==='DELETE'){
    if(!hasPerm(admin,'offer_manage'))return json({error:'forbidden'},403);
    const {error}=await supabase.from('offers').delete().eq('id',offerMatch[1]); if(error)throw error; return json({ok:true});
  }

  if(path==='/api/admin/managers' && method==='GET'){
    if(admin.role!=='owner')return json({error:'owner_only'},403);
    const {data,error}=await supabase.from('admins').select('id,username,role,permissions').order('created_at',{ascending:true}); if(error)throw error; return json(data||[]);
  }
  if(path==='/api/admin/managers' && method==='POST'){
    if(admin.role!=='owner')return json({error:'owner_only'},403);
    const b:any=await bodyJson(req), username=String(b.username||'').trim(), password=String(b.password||'');
    if(!validUsername(username)||!validPassword(password))return json({error:'invalid_manager'},400);
    const password_hash=await bcrypt.hash(password,12), id=crypto.randomUUID();
    const {data,error}=await supabase.from('admins').insert({id,username,password_hash,role:'manager',permissions:Array.isArray(b.permissions)?b.permissions.filter((p:any)=>ALL_PERMS.includes(p)):[]}).select('id,username,role,permissions').single();
    if(error)return json({error:error.code==='23505'?'username_taken':'server_error'},400); return json(data);
  }
  const mgrMatch=path.match(/^\/api\/admin\/managers\/([^/]+)$/);
  if(mgrMatch && method==='PUT'){
    if(admin.role!=='owner')return json({error:'owner_only'},403);
    const id=mgrMatch[1], b:any=await bodyJson(req);
    const {data:target}=await supabase.from('admins').select('role').eq('id',id).maybeSingle();
    if(!target||target.role==='owner')return json({error:'cannot_edit_owner'},400);
    const upd:any={username:String(b.username||'').trim(),permissions:Array.isArray(b.permissions)?b.permissions.filter((p:any)=>ALL_PERMS.includes(p)):[]};
    if(!validUsername(upd.username)||(b.password&&!validPassword(b.password)))return json({error:'invalid_manager'},400);
     if(b.password)upd.password_hash=await bcrypt.hash(String(b.password),12);
    const {data,error}=await supabase.from('admins').update(upd).eq('id',id).select('id,username,role,permissions').single(); if(error)throw error; if(b.password){await supabase.from('sessions').delete().eq('admin_id',id);await audit(admin.id,'manager_password_changed',id,200);} return json(data);
  }
  if(mgrMatch && method==='DELETE'){
    if(admin.role!=='owner')return json({error:'owner_only'},403);
    const {data:target}=await supabase.from('admins').select('role').eq('id',mgrMatch[1]).maybeSingle();
    if(!target||target.role==='owner')return json({error:'cannot_delete_owner'},400);
    const {error}=await supabase.from('admins').delete().eq('id',mgrMatch[1]); if(error)throw error; return json({ok:true});
  }

  if(path==='/api/admin/settings' && method==='PUT'){
    if(!hasPerm(admin,'settings_manage'))return json({error:'forbidden'},403);
    const b:any=await bodyJson(req);
    const allowedSettings = [
      'whatsapp','address',
      'category_image_baklava',
      'category_image_qashtah',
      'category_image_kunafa',
      'category_image_dry',
      'category_image_icecream',
      'category_image_gifts',
      'home_hero_image',
      'home_video_url',
      'about_video_url',
      'menu_data',
    ];
    const pending=[];
    for(const k of allowedSettings){
      if(k in b){
        let value=String(b[k]||'');
        if(k==='menu_data'){
          try{value=normalizeMenuData(b[k])}catch{return json({error:'invalid_menu_data'},400)}
        }
        if (CATEGORY_IMAGES.has(k) && value) {
          // Existing admin tabs may send back the same cover reference without an upload.
          if (value.split('?', 1)[0] === '/api/category-image/' + k) continue;
          if (!validImageUpload(value)) return json({ error: 'invalid_image' }, 400);
        }
        if(k==='whatsapp'&&(!/^\+?[0-9 ()-]{8,20}$/.test(value)||!/^\d{8,15}$/.test(value.replace(/\D/g,''))))return json({error:'invalid_whatsapp'},400);
        if(k==='address'&&value.length>500)return json({error:'invalid_address'},400);
        if(k.endsWith('_video_url')&&value){try{const u=new URL(value);if(u.origin!==new URL(SUPABASE_URL).origin||!/^\/storage\/v1\/object\/public\/dama-rose-media\/homepage\/[a-f0-9-]+\.(mp4|webm|mov)$/i.test(u.pathname)||u.search||u.hash)return json({error:'invalid_video_url'},400);const media=await fetch(value,{headers:{range:'bytes=0-31'},redirect:'error',signal:AbortSignal.timeout(8000)});
          if(!media.ok||!media.body)return json({error:'invalid_video'},400);
          const reader=media.body.getReader();const header=new Uint8Array(32);let size=0;
          try{while(size<32){const {done,value:chunk}=await reader.read();if(done)break;const part=chunk.subarray(0,32-size);header.set(part,size);size+=part.length;}}finally{await reader.cancel();}
          if(!videoHeaderValid(header.subarray(0,size),u.pathname.split('.').pop()!.toLowerCase()))return json({error:'invalid_video'},400);}catch{return json({error:'invalid_video_url'},400);}}
        pending.push({key:k,value});
      }
    }
    if(pending.length){const {error}=await supabase.from('settings').upsert(pending,{onConflict:'key'});if(error)throw error;}
    return json({ok:true});
  }

  return json({error:'not_found'},404);
}

Deno.serve(async (req) => {
  try {
    if(PROXY_SECRET.length<32||!safeEqual(req.headers.get('x-dama-proxy-secret')||'',PROXY_SECRET))return json({error:'unauthorized_proxy'},401);
    const path=routePath(req),method=req.method.toUpperCase();
    if(Number(req.headers.get('content-length')||0)>8_000_000)return json({error:'body_too_large'},413);
    if (!/^\/api\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(path)) return json({ error: 'not_found' }, 404);
    const adminRoute = path.startsWith('/api/admin/');
    const acting = adminRoute ? await getAdmin(req) : null;
    const response = await handler(req, acting);
    if (acting && !['GET', 'HEAD'].includes(method)) await audit(acting.id, method, path.slice(0, 200), response.status);
    return response;
  }
  catch (e) {
    if (e instanceof InvalidRequest) return json({ error: e.message }, e.status);
    const code = (e as { code?: string } | null)?.code;
    console.error('dama_edge_request_failed', typeof code === 'string' && /^[A-Z0-9]+$/.test(code) ? code : 'internal');
    return json({error:'server_error'},500);
  }
});
