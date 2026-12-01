// Sends a notification for each new request: Telegram and/or email (both optional).
// Settings come from the admin panel (الإعدادات ← الإشعارات); values in .env are used when those are empty.
import nodemailer from 'nodemailer';

const TELEGRAM_API = 'https://api.telegram.org';

export function createNotifier(config, log = console, getSettings = () => ({})) {
  function channels() {
    const s = getSettings() || {};
    const telegram = {
      token: s.telegram_token || config.telegram?.token || '',
      chatId: s.telegram_chat_id || config.telegram?.chatId || '',
    };
    let smtp = config.smtp || {};
    if (s.smtp_host) {
      const port = Number(s.smtp_port) || 465;
      smtp = {
        host: s.smtp_host,
        port,
        secure: port === 465,
        user: s.smtp_user || '',
        pass: s.smtp_pass || '',
        from: s.smtp_user || '',
        to: s.notify_email || s.smtp_user || '',
      };
    }
    return { telegram, smtp };
  }

  async function sendTelegram(telegram, text) {
    const res = await fetch(`${TELEGRAM_API}/bot${telegram.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // Plain text (no parse_mode), so nothing a visitor types can be interpreted as markup.
      body: JSON.stringify({ chat_id: telegram.chatId, text: text.slice(0, 4000), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.json()).description || '';
      } catch {
        /* not JSON */
      }
      throw new Error(`Telegram ${res.status}${detail ? `: ${detail}` : ''}`);
    }
  }

  async function sendEmail(smtp, subject, text) {
    const transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    await transport.sendMail({ from: smtp.from || smtp.user, to: smtp.to, subject, text });
  }

  /** Sends to every configured channel. Resolves to [{ channel, ok, error }]. Never rejects. */
  async function sendAll(subject, text) {
    const { telegram, smtp } = channels();
    const jobs = [];
    if (telegram.token && telegram.chatId) jobs.push(['telegram', sendTelegram(telegram, text)]);
    if (smtp.host && smtp.to) jobs.push(['email', sendEmail(smtp, subject, text)]);
    const results = await Promise.allSettled(jobs.map(([, p]) => p));
    return results.map((r, i) => {
      const channel = jobs[i][0];
      if (r.status === 'rejected') log.error(`[notify] ${channel}:`, r.reason?.message || r.reason);
      return { channel, ok: r.status === 'fulfilled', error: r.status === 'rejected' ? String(r.reason?.message || r.reason) : '' };
    });
  }

  return {
    get enabled() {
      const { telegram, smtp } = channels();
      return Boolean((telegram.token && telegram.chatId) || (smtp.host && smtp.to));
    },

    /** Which channels are configured: { telegram, email }. */
    status() {
      const { telegram, smtp } = channels();
      return { telegram: Boolean(telegram.token && telegram.chatId), email: Boolean(smtp.host && smtp.to) };
    },

    /** Returns a promise; callers that must not wait can ignore it (it never rejects). */
    newLead(lead, labels, adminUrl) {
      const lines = [
        `📩 طلب جديد ${lead.ref}`,
        `الاسم: ${lead.name}`,
        `الهاتف: ${lead.phone}`,
        lead.email && `الإيميل: ${lead.email}`,
        lead.business && `النشاط: ${lead.business}`,
        `الخدمات: ${labels.services || '-'}`,
        labels.budget && `الميزانية: ${labels.budget}`,
        labels.timeline && `الوقت: ${labels.timeline}`,
        `التواصل المفضل: ${labels.contactMethod}`,
        lead.message && `\nالرسالة:\n${lead.message}`,
        `\nلوحة التحكم: ${adminUrl}`,
      ].filter(Boolean);
      return sendAll(`طلب جديد ${lead.ref} — ${lead.name}`, lines.join('\n'));
    },

    /** A test message from the settings page. */
    test(siteUrl) {
      return sendAll('رسالة تجربة من موقع Four', `✅ رسالة تجربة من لوحة تحكم Four.\nإذا وصلتك، فإشعارات الطلبات الجديدة شغّالة.\n${siteUrl}`);
    },

    /**
     * Finds the chat that last wrote to the bot (after the user sends /start).
     * Resolves to { chatId, name } or throws an Error with a readable reason.
     */
    async detectTelegramChat(token) {
      if (!token) throw new Error('أضف توكن البوت أولاً.');
      const res = await fetch(`${TELEGRAM_API}/bot${token}/getUpdates`, { signal: AbortSignal.timeout(10_000) });
      if (res.status === 401 || res.status === 404) throw new Error('التوكن غير صحيح. انسخه من جديد من @BotFather.');
      if (!res.ok) throw new Error(`تيليگرام رجّع خطأ (${res.status}). حاول بعد شوي.`);
      const body = await res.json();
      const updates = Array.isArray(body.result) ? body.result : [];
      for (let i = updates.length - 1; i >= 0; i--) {
        const msg = updates[i].message || updates[i].channel_post || updates[i].my_chat_member;
        const chat = msg?.chat;
        if (chat && chat.id !== undefined) {
          const name = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || '';
          return { chatId: String(chat.id), name };
        }
      }
      throw new Error('ما لگينا رسالة. افتح البوت بتيليگرام، اضغط Start (أو أرسل /start)، وبعدها جرّب مرة ثانية.');
    },
  };
}
