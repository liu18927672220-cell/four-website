// Password hashing with scrypt (built into Node, memory-hard, salted).
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const KEYLEN = 64;

export const MIN_PASSWORD_LENGTH = 12;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, saltB64, keyB64] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(keyB64, 'base64');
    const key = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: PARAMS.maxmem,
    });
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

// Used when the username does not exist, so the response time looks the same.
let dummyHash;
export async function dummyVerify(password) {
  dummyHash ??= await hashPassword('dummy-password-for-timing');
  await verifyPassword(password, dummyHash);
  return false;
}

export function passwordProblems(password, username = '') {
  const problems = [];
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    problems.push(`كلمة المرور لازم تكون ${MIN_PASSWORD_LENGTH} حرف على الأقل.`);
  }
  if (typeof password === 'string' && password.length > 200) problems.push('كلمة المرور طويلة جداً.');
  if (typeof password === 'string' && username && password.toLowerCase().includes(username.toLowerCase())) {
    problems.push('كلمة المرور لا يجوز تحتوي اسم المستخدم.');
  }
  if (typeof password === 'string' && /^(.)\1+$/.test(password)) problems.push('كلمة المرور ضعيفة جداً.');
  return problems;
}
