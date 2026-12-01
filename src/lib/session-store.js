// A small express-session store backed by the app's SQLite database.
import session from 'express-session';

export class SQLiteSessionStore extends session.Store {
  constructor(db, { ttlMs = 2 * 60 * 60 * 1000 } = {}) {
    super();
    this.ttlMs = ttlMs;
    this.q = {
      get: db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires > ?'),
      set: db.prepare(
        'INSERT INTO sessions (sid, expires, data) VALUES (?, ?, ?) ' +
          'ON CONFLICT(sid) DO UPDATE SET expires = excluded.expires, data = excluded.data'
      ),
      touch: db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM sessions WHERE sid = ?'),
      prune: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
    };
    this.touched = new Map(); // sid -> expiry last written
    this.timer = setInterval(() => this.prune(), 15 * 60 * 1000);
    this.timer.unref();
  }

  expiry(sess) {
    const e = sess?.cookie?.expires ? new Date(sess.cookie.expires).getTime() : NaN;
    return Number.isFinite(e) ? e : Date.now() + this.ttlMs;
  }

  get(sid, cb) {
    try {
      const row = this.q.get.get(sid, Date.now());
      cb(null, row ? JSON.parse(row.data) : null);
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb = () => {}) {
    try {
      this.q.set.run(sid, this.expiry(sess), JSON.stringify(sess));
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  touch(sid, sess, cb = () => {}) {
    try {
      // Keeping a session alive only needs a write about once a minute, not on every page view.
      const expires = this.expiry(sess);
      const last = this.touched.get(sid);
      if (last === undefined || Math.abs(expires - last) > 60_000) {
        this.q.touch.run(expires, sid);
        this.touched.set(sid, expires);
        if (this.touched.size > 1000) this.touched.clear();
      }
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  destroy(sid, cb = () => {}) {
    try {
      this.touched.delete(sid);
      this.q.destroy.run(sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  prune() {
    try {
      this.q.prune.run(Date.now());
    } catch {
      /* ignore */
    }
  }

  close() {
    clearInterval(this.timer);
  }
}
