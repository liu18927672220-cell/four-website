#!/usr/bin/env node
// Creates an admin account, or resets the password of an existing one.
//   npm run create-admin
// Non-interactive (e.g. automation): ADMIN_USERNAME=... ADMIN_PASSWORD=... npm run create-admin
import readline from 'node:readline';
import { loadConfig } from '../src/config.js';
import { openDb, now } from '../src/db.js';
import { hashPassword, passwordProblems } from '../src/lib/passwords.js';

const USERNAME = /^[A-Za-z0-9._-]{3,32}$/;

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = function (str) {
        if (str.includes(question)) rl.output.write(str);
        else rl.output.write('*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main() {
  const config = loadConfig();
  const db = openDb(config);

  let username = process.env.ADMIN_USERNAME || (await ask('اسم المستخدم (إنگليزي): '));
  if (!USERNAME.test(username)) {
    console.error('✗ اسم المستخدم لازم يكون 3–32 حرف إنگليزي أو رقم أو . _ -');
    process.exit(1);
  }

  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = await ask('كلمة المرور (12 حرف على الأقل): ', { hidden: true });
    const again = await ask('أعد كتابة كلمة المرور: ', { hidden: true });
    if (password !== again) {
      console.error('✗ كلمتا المرور غير متطابقتين.');
      process.exit(1);
    }
  }
  const problems = passwordProblems(password, username);
  if (problems.length) {
    console.error('✗ ' + problems.join('\n✗ '));
    process.exit(1);
  }

  const hash = await hashPassword(password);
  const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username);
  if (existing) {
    db.prepare('UPDATE admins SET password_hash = ?, failed_attempts = 0, locked_until = 0 WHERE id = ?').run(hash, existing.id);
    db.prepare("DELETE FROM sessions WHERE json_extract(data, '$.adminId') = ?").run(existing.id);
    console.log(`✓ تم تغيير كلمة مرور "${username}" وفك القفل عنه.`);
  } else {
    db.prepare('INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)').run(username, hash, now());
    console.log(`✓ تم إنشاء الحساب "${username}".`);
  }
  console.log(`  ادخل من: ${config.siteUrl}${config.adminPath}/login`);
  db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
