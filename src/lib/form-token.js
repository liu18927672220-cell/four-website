// Signed, time-stamped tokens for public forms.
// They stop bots that post directly (no token), bots that submit instantly (too fast),
// stale pages (too old) and the same token being replayed. No cookies are needed.
import crypto from 'node:crypto';

export function createFormTokens({ secret, minSeconds = 3, maxHours = 6 }) {
  const used = new Map(); // nonce -> expiry time

  function sign(payload) {
    return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  }

  function prune() {
    const t = Date.now();
    for (const [k, exp] of used) if (exp <= t) used.delete(k);
  }
  setInterval(prune, 10 * 60 * 1000).unref();

  return {
    issue() {
      const payload = `${Date.now()}.${crypto.randomBytes(9).toString('base64url')}`;
      return `${payload}.${sign(payload)}`;
    },

    /** Returns 'ok' | 'missing' | 'invalid' | 'too_fast' | 'expired' | 'replayed'. */
    check(token) {
      if (typeof token !== 'string' || !token) return 'missing';
      const parts = token.split('.');
      if (parts.length !== 3) return 'invalid';
      const [ts, nonce, sig] = parts;
      const expected = Buffer.from(sign(`${ts}.${nonce}`));
      const given = Buffer.from(sig);
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return 'invalid';
      const age = Date.now() - Number(ts);
      if (!Number.isFinite(age) || age < 0) return 'invalid';
      if (age < minSeconds * 1000) return 'too_fast';
      if (age > maxHours * 3600 * 1000) return 'expired';
      if (used.has(nonce)) return 'replayed';
      used.set(nonce, Number(ts) + maxHours * 3600 * 1000);
      return 'ok';
    },
  };
}
