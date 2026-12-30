import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('isolated PostgreSQL: migration, grants, rate, transactions, session revocation, MFA',async()=>{
 const db=new PGlite();try {
 await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
 await db.exec(await readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
 await db.exec('create table public.page_backgrounds(page text primary key); grant all on all tables in schema public to service_role,anon,authenticated;');
 await db.exec(await readFile(new URL('../security/prepare-database.sql',import.meta.url),'utf8'));
 const followUp = await readFile(new URL('../security/restrict-data-access-and-expire-quotes.sql',import.meta.url),'utf8');
 await db.exec(followUp);
 const one=(await db.query("select has_table_privilege('anon','public.admins','TRUNCATE') as allowed, has_function_privilege('anon','public.dama_rate_take(text,integer,integer)','EXECUTE') as rpc")).rows[0];assert.equal(one.allowed,false);assert.equal(one.rpc,false);
 const quoteGrant = (await db.query("select has_function_privilege('anon','public.dama_issue_quote(jsonb,bigint)','EXECUTE') as visitor, has_function_privilege('service_role','public.dama_issue_quote(jsonb,bigint)','EXECUTE') as edge")).rows[0];
 assert.deepEqual(quoteGrant, { visitor:false, edge:true });
 await db.exec("insert into order_quotes(items,total_baisa,expires_at) values ('[{\"option\":\"expired\"}]',100,now()-interval '1 minute')");
 const quote = (await db.query("select * from public.dama_issue_quote($1::jsonb, $2)", ['[{"option":"1kg"}]', 3125])).rows[0];
 assert.match(quote.reference, /^[a-f0-9-]{36}$/);
 assert.equal((await db.query("select count(*)::int as n from order_quotes where expires_at <= now()")).rows[0].n,0);
 assert.equal((await db.query("select count(*)::int as n from order_quotes where reference = $1", [quote.reference])).rows[0].n,1);
 for(let i=1;i<=4;i++){const r=(await db.query("select public.dama_rate_take('fixture',3,900) as allowed")).rows[0];assert.equal(r.allowed,i<=3)}
 const id='11111111-1111-4111-8111-111111111111';
 const save="select public.dama_save_product($1,$2,'حلو','Sweet','بقلاوات',$4,$5,$3::jsonb,null)";
 await db.query(save,[id,true,JSON.stringify([{size:'1kg',price:3.125}]),true,'fixture-image']);
 await assert.rejects(db.query(save,[id,false,JSON.stringify([{size:'bad',price:-1}]),null,null]));
 assert.equal((await db.query('select price_omr from product_variants')).rows[0].price_omr,'3.125');
 await db.query(save,[id,false,JSON.stringify([{size:'1kg',price:4}]),null,null]);
 assert.equal((await db.query('select price_omr from product_variants')).rows[0].price_omr,'4.000');
 assert.deepEqual((await db.query('select image_data,is_pick from products')).rows[0],{
   image_data:'fixture-image',is_pick:true,
 });
 assert.equal((await db.query("select details->'after'->0->>'price' p from security_audit where action='product_prices_updated'")).rows[0].p,'4');
 const aid='22222222-2222-4222-8222-222222222222';
 await db.query("insert into admins(id,username,password_hash,role) values($1,'fixture','fake','owner')",[aid]);
 const old=(await db.query('select credential_version from admins')).rows[0].credential_version;
 await db.query("insert into sessions(token_hash,admin_id,expires_at,credential_version) values('fixture',$1,now()+interval '1 hour',$2)",[aid,old]);
 await db.query("update admins set password_hash='changed' where id=$1",[aid]);
 assert.notEqual((await db.query('select credential_version from admins')).rows[0].credential_version,old);
 await db.query("update admins set mfa_pending='encrypted-fixture',mfa_pending_until=now()+interval '10 minute' where id=$1",[aid]);
 const enabled=(await db.query('select public.dama_enable_mfa($1,$2,$3,$4::text[]) as ok',[aid,'encrypted-fixture',10,Array.from({length:8},(_,i)=>'hash-'+i)])).rows[0];assert.equal(enabled.ok,true);
 assert.equal((await db.query('select count(*)::int n from sessions')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from mfa_recovery_codes')).rows[0].n,8);
 await db.query("delete from mfa_recovery_codes where code_hash='hash-0'");assert.equal((await db.query('select count(*)::int n from mfa_recovery_codes')).rows[0].n,7);
 // idempotent migration
 await db.exec(await readFile(new URL('../security/prepare-database.sql',import.meta.url),'utf8'));
 await db.exec(followUp);
 const backup = await db.dumpDataDir('gzip');
 const restored = new PGlite({ loadDataDir: backup });
 try {
   const record = (await restored.query(`select p.image_data,v.price_omr,
     has_table_privilege('anon','public.admins','SELECT') as public_admins
     from products p join product_variants v on p.id=v.product_id`)).rows[0];
   assert.deepEqual(record,{image_data:'fixture-image',price_omr:'4.000',public_admins:false});
 } finally {
   await restored.close();
 }
 }finally{await db.close()}
});
