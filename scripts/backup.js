#!/usr/bin/env node
// Makes a safe copy of the database and the uploaded images:
//   npm run backup            → data/backups/four-YYYY-MM-DD-HHMM/
// Keeps the 14 most recent backups. Copy the folder off the server regularly.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { loadConfig } from '../src/config.js';

const KEEP = Number(process.env.BACKUP_KEEP || 14);

async function main() {
  const config = loadConfig();
  if (!fs.existsSync(config.dbFile)) {
    console.error('✗ ما لگيت قاعدة البيانات: ' + config.dbFile);
    process.exit(1);
  }
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  const root = path.join(config.dataDir, 'backups');
  const dest = path.join(root, `four-${stamp}`);
  fs.mkdirSync(dest, { recursive: true });

  // SQLite online backup: consistent even while the site is running.
  const db = new Database(config.dbFile, { readonly: true });
  await db.backup(path.join(dest, 'four.db'));
  db.close();

  if (fs.existsSync(config.uploadsDir)) {
    fs.cpSync(config.uploadsDir, path.join(dest, 'uploads'), { recursive: true });
  }
  console.log('✓ تم أخذ نسخة احتياطية: ' + dest);

  const all = fs
    .readdirSync(root)
    .filter((n) => n.startsWith('four-'))
    .sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) {
    fs.rmSync(path.join(root, old), { recursive: true, force: true });
    console.log('  حُذفت نسخة قديمة: ' + old);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
