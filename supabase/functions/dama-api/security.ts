const encoder = new TextEncoder();
const MAX_IMAGE_CHARS = 6_000_000;
export function imageParts(value: unknown) {
 if(typeof value !== 'string' || value.length>MAX_IMAGE_CHARS) return null;
 const m=/^data:(image\/(?:jpe?g|png|webp|gif|avif));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value);
 if(!m || m[2].length<24 || m[2].length%4!==0) return null;
 try {
  const raw=atob(m[2].slice(0,32));const mime=m[1].toLowerCase().replace('image/jpg','image/jpeg');
  const valid=mime==='image/jpeg'?raw.startsWith('\xff\xd8\xff'):
   mime==='image/png'?raw.startsWith('\x89PNG\r\n\x1a\n'):
   mime==='image/webp'?raw.startsWith('RIFF')&&raw.slice(8,12)==='WEBP':
   mime==='image/gif'?/^GIF8[79]a/.test(raw):
   mime==='image/avif'?raw.slice(4,12)==='ftypavif'||raw.slice(4,12)==='ftypavis':false;
  return valid?{mime,base64:m[2]}:null;
 }catch{return null;}
}
export function validPassword(p:unknown){return typeof p==='string' && p.length>=12 && encoder.encode(p).length<=72;}
export function validUsername(v:unknown){return typeof v==='string'&&v.trim().length>=3&&v.trim().length<=80;}
export function normalizeVariants(value:unknown){
 if(!Array.isArray(value)||!value.length||value.length>50)return null;
 const used=new Set<string>();const result=[];
 for(const v of value){
  if(!v||typeof v.size!=='string'||!v.size.trim()||v.size.trim().length>120||
     !['number','string'].includes(typeof v.price)||String(v.price).trim()===''||
     !/^\d{1,7}(?:\.\d{1,3})?$/.test(String(v.price).trim()))return null;
  const size=v.size.trim(),price=Number(v.price);
  if(used.has(size)||!Number.isFinite(price)||price<0||price>9999999.999)return null;
  used.add(size);result.push({size,price});
 }
 return result;
}
export function quoteItems(cart:unknown,products:any[]){
 if(!Array.isArray(cart)||!cart.length||cart.length>50)return null;
 const result=[];let total=0;const seen=new Set();
 for(const item of cart){
  if(!item||typeof item.productId!=='string'||typeof item.option!=='string'||
    !Number.isInteger(item.quantity)||item.quantity<1||item.quantity>99)return null;
  const p=products.find(x=>x.id===item.productId&&x.visible===true);
  const matches=p?.variants?.filter((x:any)=>x.size===item.option);
  if(matches?.length!==1)return null;
  const v=matches[0], key=p.id+'|'+v.size;
  if(seen.has(key)||!Number.isFinite(v.price)||v.price<0)return null;
  seen.add(key);const baisa=Math.round(v.price*1000);
  total+=baisa*item.quantity;
  result.push({productId:p.id,option:v.size,name:p.ar,nameEn:p.en,price:baisa/1000,quantity:item.quantity});
 }
 return {items:result,totalBaisa:total};
}
export function safeEqual(a:string,b:string){
 if(!a||!b||a.length!==b.length)return false;
 let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;
}
export function base32(bytes:Uint8Array){
 const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let out='',buf=0,bits=0;
 for(const b of bytes){buf=(buf<<8)|b;bits+=8;while(bits>=5){bits-=5;out+=chars[(buf>>>bits)&31];}}
 if(bits)out+=chars[(buf<<(5-bits))&31];return out;
}
function decode32(s:string){
 let buf=0,bits=0;const result=[];for(const ch of s){const n='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch);if(n<0)throw Error('invalid_secret');buf=(buf<<5)|n;bits+=5;if(bits>=8){bits-=8;result.push((buf>>>bits)&255);}}
 return Uint8Array.from(result);
}
export async function totp(secret:string,step:number){
 const key=await crypto.subtle.importKey('raw',decode32(secret),{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const bytes=new Uint8Array(8);new DataView(bytes.buffer).setBigUint64(0,BigInt(step));
 const h=new Uint8Array(await crypto.subtle.sign('HMAC',key,bytes));const offset=h[h.length-1]&15;
 const code=(new DataView(h.buffer).getUint32(offset)&0x7fffffff)%1000000;
 return String(code).padStart(6,'0');
}
export async function verifyTotp(secret:string,code:unknown,last=-1,now=Date.now()){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const step=Math.floor(now/30000);
 for(const candidate of [step,step-1,step+1])if(candidate>last&&safeEqual(await totp(secret,candidate),code))return candidate;
 return null;
}
async function encryptionKey(master:string){
 if(master.length<32)throw Error('mfa_key_missing');
 return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',encoder.encode(master)),'AES-GCM',false,['encrypt','decrypt']);
}
export async function protectSecret(value:string,master:string){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await encryptionKey(master),encoder.encode(value)));
 return btoa(String.fromCharCode(...iv,...encrypted));
}
export async function revealSecret(value:string,master:string){
 const bytes=Uint8Array.from(atob(value),c=>c.charCodeAt(0));
 return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await encryptionKey(master),bytes.slice(12)));
}
export function videoHeaderValid(bytes:Uint8Array,extension:string){
 if(bytes.length<12)return false;
 if(extension==='webm')return bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3;
 const atom=String.fromCharCode(...bytes.slice(4,8));
 return extension==='mp4'?atom==='ftyp':extension==='mov'?['ftyp','moov','mdat','wide'].includes(atom):false;
}
