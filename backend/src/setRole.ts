import { Pool } from 'pg';
import { config } from './config';

/** `npm run set-role -- <email> <caregiver|admin>`: promote an existing account to admin (or back). */
async function main() {
  const [email, role] = process.argv.slice(2);
  if (!email || (role !== 'admin' && role !== 'caregiver')) {
    console.error('Usage: npm run set-role -- <email> <caregiver|admin>');
    process.exitCode = 1;
    return;
  }
  const pool = new Pool({ connectionString: config.databaseUrl });
  try {
    // Wearer logins stay wearers: they belong to one watch.
    const r = await pool.query("UPDATE caregivers SET role = $2 WHERE email = $1 AND role <> 'wearer' RETURNING id", [email.trim().toLowerCase(), role]);
    if (!r.rows[0]) { console.error('No such caregiver/admin account'); process.exitCode = 1; return; }
    console.log(`Account ${r.rows[0].id} is now ${role}`);
  } finally {
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
