// Account administration, run on the server (deploy/admin.sh) or locally with a .env:
//   node dist/admin.js migrate | list | create-user <email> | reset-password <email> | disable <email> | enable <email> | delete-user <email>
// A new password is printed once and never stored in readable form.
import { randomBytes } from 'node:crypto';
import { hashPassword, normalizeEmail } from './auth';
import { loadEnv } from './env';
import { mysqlStore } from './store';

loadEnv();
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const [cmd, rawEmail] = process.argv.slice(2);
const store = mysqlStore(url);
const stop = async (code: number, msg?: string) => { if (msg) console.error(msg); await store.close(); process.exit(code); };

await store.migrate();
const email = rawEmail === undefined ? undefined : normalizeEmail(rawEmail);
if (['create-user', 'reset-password', 'disable', 'enable', 'delete-user'].includes(cmd ?? '') && !email) await stop(1, `Give a valid email address: admin ${cmd} <email>`);
const existing = email ? await store.userByEmail(email) : undefined;
const password = () => randomBytes(15).toString('base64url');

switch (cmd) {
  case 'migrate': console.log('The database is up to date.'); break;
  case 'list':
    for (const u of await store.listUsers()) console.log(`${u.email}${u.disabled ? ' (disabled)' : ''}  since ${new Date(u.createdAt).toISOString().slice(0, 10)}`);
    break;
  case 'create-user': {
    const pw = password(), u = await store.createUser(email!, await hashPassword(pw));
    if (!u) await stop(1, `${email} already has an account. Use reset-password to give it a new password.`);
    console.log(`Created ${email}\nPassword: ${pw}\nShare it privately. It is not shown again, and the person can change it under Account.`);
    break;
  }
  case 'reset-password': {
    if (!existing) await stop(1, `There is no account for ${email}.`);
    const pw = password(); await store.setPassword(existing!.id, await hashPassword(pw));
    console.log(`New password for ${email}: ${pw}\nEvery browser signed in as them has been signed out.`);
    break;
  }
  case 'disable': case 'enable':
    if (!existing) await stop(1, `There is no account for ${email}.`);
    await store.setDisabled(existing!.id, cmd === 'disable');
    console.log(`${email} is ${cmd}d.`);
    break;
  case 'delete-user':
    if (!existing) await stop(1, `There is no account for ${email}.`);
    await store.deleteUser(existing!.id);
    console.log(`${email} and their sessions and tokens are deleted. Use disable instead to keep the account.`);
    break;
  default: await stop(1, 'Usage: admin migrate | list | create-user <email> | reset-password <email> | disable <email> | enable <email> | delete-user <email>');
}
await stop(0);
