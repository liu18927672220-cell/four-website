#!/usr/bin/env node
// Makes a new one-time setup code for /admin/setup (Netlify), stores only its scrypt hash in
// src/netlify/setup-code.js, and prints the code once. Give the code to the owner privately.
// The setup page only works while there are no admin accounts, so after the first account
// is created the code is useless.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/lib/passwords.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, easy to read and type
const bytes = crypto.randomBytes(16);
const code = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('').replace(/(.{4})(?=.)/g, '$1-');
const hash = await hashPassword(code);

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'netlify', 'setup-code.js');
fs.writeFileSync(
  file,
  `// One-time code for creating the first admin account at /admin/setup (only works while there are no admins).
// Only this scrypt hash is stored here; the code itself was given to the site owner privately.
// Make a new one with: npm run setup-code
export const SETUP_CODE_HASH =
  '${hash}';
`
);
console.log(`New setup code: ${code}\nSaved its hash in src/netlify/setup-code.js. Commit that file, keep the code private.`);
