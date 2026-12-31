import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { deliverEmailCode, EMAIL_CHALLENGE, EMAIL_CODE, emailCodeDigest, emailLoginConfig, newEmailLoginChallenge } from '../supabase/functions/dama-api/email-login.ts';

test('email login sends a code only to the configured inbox via the transactional sender', async () => {
  const config = emailLoginConfig({
    to: 'manager@example.test', from: 'verify@shop.example.test', apiKey: 're_fixture', codeKey: 'k'.repeat(40),
  });
  assert.ok(config);
  assert.equal(emailLoginConfig({ ...config, from: '' }), null);
  const { token, code } = newEmailLoginChallenge();
  assert.match(token, EMAIL_CHALLENGE);
  assert.match(code, EMAIL_CODE);
  assert.notEqual(emailCodeDigest(config.codeKey, token, code), emailCodeDigest(config.codeKey, 'a'.repeat(64), code));
  const accepts = async (endpoint, request) => {
    assert.equal(endpoint, 'https://api.resend.com/emails');
    assert.equal(request.redirect, 'error');
    const payload = JSON.parse(request.body);
    assert.deepEqual(payload.to, [config.to]);
    assert.match(payload.text, new RegExp(code));
    return Response.json({ id: 'mail-fixture' });
  };
  assert.equal(await deliverEmailCode(config, code, 'fixture', accepts), true);
  assert.equal(await deliverEmailCode(config, code, 'fixture', async () => new Response('', { status: 403 })), false);
});

test('database email challenges expire, are single use, and end after five attempts or a credential change', async () => {
  const db = new PGlite();
  const adminId = '22222222-2222-4222-8222-222222222222';
  const email = 'manager@example.test';
  const tokenHash = '1'.repeat(64);
  const goodHash = '2'.repeat(64);
  const badHash = '3'.repeat(64);
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table public.admins(id uuid primary key, username text not null, credential_version uuid not null);`);
    const migration = await readFile(new URL('../security/admin-email-login.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    await db.query('insert into public.admins values ($1, $2, gen_random_uuid())', [adminId, email]);
    const privileges = (await db.query(`select has_table_privilege('anon','public.admin_email_challenges','SELECT') as direct,
      has_function_privilege('anon','public.dama_verify_admin_email(uuid,text,text,text)','EXECUTE') as verify`)).rows[0];
    assert.deepEqual(privileges, { direct: false, verify: false });
    const issue = async (lifetime = '8 minutes') => {
      await db.query(`insert into public.admin_email_challenges (admin_id, credential_version, token_hash, code_hash, expires_at)
        select id, credential_version, $1, $2, now()+$3::interval from public.admins where id=$4
        on conflict (admin_id) do update set expires_at=excluded.expires_at, attempts=0, credential_version=excluded.credential_version`,
      [tokenHash, goodHash, lifetime, adminId]);
    };
    const confirm = async (hash, configuredAddress = email) => (await db.query(
      'select * from public.dama_verify_admin_email($1,$2,$3,$4)', [adminId, configuredAddress, tokenHash, hash],
    )).rows;
    await issue();
    assert.equal((await confirm(badHash)).length, 0);
    assert.equal((await confirm(goodHash))[0]?.admin_id, adminId);
    assert.equal((await confirm(goodHash)).length, 0);

    await issue();
    for (let attempt = 1; attempt <= 5; attempt++) assert.equal((await confirm(badHash)).length, 0);
    assert.equal((await confirm(goodHash)).length, 0);
    await issue('-1 second');
    assert.equal((await confirm(goodHash)).length, 0);
    await issue();
    await db.query('update public.admins set credential_version=gen_random_uuid() where id=$1', [adminId]);
    assert.equal((await confirm(goodHash)).length, 0);
    await issue();
    assert.equal((await confirm(goodHash, 'other@example.test')).length, 0);
  } finally {
    await db.close();
  }
});
