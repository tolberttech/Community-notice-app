// Usage: npm run make-admin -- 0886123456
// The person must have created an account in the app first.
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { normalizePhone } from '../src/auth.js';

const db = openDb(loadConfig({ production: false }).dataDir); // needs no web address
const phone = normalizePhone(process.argv[2]);
const done = phone && db.run("UPDATE users SET role = 'admin', trusted = 1 WHERE phone = ? AND status = 'active'", phone).changes;
console.log(done ? `${phone} is now an admin.` : 'No active account with that phone number. Create the account in the app first.');
db.close();
process.exitCode = done ? 0 : 1;
