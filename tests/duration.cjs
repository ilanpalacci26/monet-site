const { PGlite } = require('@electric-sql/pglite');
const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');

(async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create table monet_entries (choice text, user_name text, hours numeric,
      comment text, created_at timestamptz, updated_at timestamptz, expires_at timestamptz);
  `);
  await db.exec(readFileSync('supabase/migrations/20261215120000_monet_duration.sql','utf8'));
  await db.exec("insert into monet_entries(choice,user_name) values ('use_monet1','janos'),('need_one','moshe')");
  const rows = async () => (await db.query("select hours,expires_at,expires_at-created_at = hours * interval '1 hour' as valid from monet_entries order by choice")).rows;
  const first = await rows();
  assert(first.every(r => Number(r.hours) === 6 && r.valid));
  await db.exec("update monet_entries set comment='test', expires_at=now()+interval '5 years'");
  assert.deepEqual(await rows(),first);
  await db.exec('update monet_entries set hours=3');
  assert((await rows()).every((r,i) => r.valid && first[i].expires_at-r.expires_at === 10800000));
  await assert.rejects(db.exec('update monet_entries set hours=0'), /invalid_monet_duration/);
  await db.close();
  console.log('SQL OK');
})();
