import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('eight password failures block only the affected IP for a full hour', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create table public.sessions(token_hash text primary key);');
    const migration = await readFile(new URL('../security/admin-login-ip-lock.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    const first = 'a'.repeat(64);
    const other = 'b'.repeat(64);
    const check = async (key, failure = false) => (await db.query(
      'select public.dama_login_ip_block($1,$2) as seconds', [key,failure]
    )).rows[0].seconds;
    assert.equal(await check(first), 0);
    for (let n = 1; n < 8; n++) assert.equal(await check(first, true), 0);
    assert.equal(await check(first, true), 3600);
    assert.equal(await check(other), 0);
    const blockedUntil = async () => (await db.query(
      'select blocked_until from admin_login_ip_failures where ip_hash=$1', [first]
    )).rows[0].blocked_until;
    const originalExpiry = await blockedUntil();
    assert.ok(await check(first) > 0);
    await check(first, true);
    assert.deepEqual(await blockedUntil(), originalExpiry);
    await db.query("update admin_login_ip_failures set blocked_until=now()-interval '1 second' where ip_hash=$1", [first]);
    assert.equal(await check(first), 0);
    assert.equal(await check(first, true), 0);
    assert.equal((await db.query('select failures from admin_login_ip_failures where ip_hash=$1',[first])).rows[0].failures, 1);
    const grants = (await db.query(`select has_table_privilege('anon','public.admin_login_ip_failures','SELECT') as viewer,
      has_function_privilege('authenticated','public.dama_login_ip_block(text,boolean)','EXECUTE') as caller,
      has_function_privilege('service_role','public.dama_login_ip_block(text,boolean)','EXECUTE') as edge`)).rows[0];
    assert.deepEqual(grants,{viewer:false,caller:false,edge:true});
  } finally {
    await db.close();
  }
});
