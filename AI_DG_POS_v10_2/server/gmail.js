'use strict';
const crypto = require('crypto');
const { z } = require('zod');
const MailComposer = require('nodemailer/lib/mail-composer');
const { sealJSON, openJSON } = require('./crypto');
const { appendAudit } = require('./audit');
const { pktDay, addDays, pktInstant } = require('./time');
const { buildReport } = require('./reports');

const SETTINGS_KEY = 'gmail.settings';
const TOKEN_KEY = 'gmail.tokens';

const emailListSchema = z.array(z.email()).max(5);

class GmailError extends Error {
  constructor(message, { status, permanent = false } = {}) {
    super(message);
    this.status = status;
    this.permanent = permanent;
  }
}

function createGmailService({ db, dbKey, cfg, eventStore, clock = Date.now, fetchImpl = globalThis.fetch, shopName = 'AI DG POS' }) {
  const kvGet = db.prepare('SELECT value FROM kv WHERE key = ?');
  const kvSet = db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const kvDel = db.prepare('DELETE FROM kv WHERE key = ?');
  const insertLog = db.prepare(`INSERT INTO mail_log (kind, report_day, subject, recipients, status, attempts, last_error, message_id, created_at, sent_at)
    VALUES (@kind, @report_day, @subject, @recipients, @status, @attempts, @last_error, @message_id, @created_at, @sent_at)`);
  const pending = new Map(); // OAuth state -> { verifier, expires }
  let accessCache = null; // { token, expiresAt }
  let timer = null;
  let running = false;

  const readJSON = key => {
    const row = kvGet.get(key);
    return row ? openJSON(dbKey, row.value, key) : null;
  };
  const writeJSON = (key, value) => kvSet.run(key, sealJSON(dbKey, value, key));

  function settings() {
    return { recipients: [], enabled: true, lastSentDay: null, lastAttemptAt: null, lastError: null, lastSentAt: null, account: null, ...(readJSON(SETTINGS_KEY) || {}) };
  }
  function saveSettings(patch) {
    writeJSON(SETTINGS_KEY, { ...settings(), ...patch });
  }
  function tokens() {
    return readJSON(TOKEN_KEY);
  }

  function startOAuth() {
    const state = crypto.randomBytes(24).toString('base64url');
    const verifier = crypto.randomBytes(48).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    pending.set(state, { verifier, expires: clock() + 10 * 60e3 });
    for (const [k, v] of pending) if (v.expires < clock()) pending.delete(k);
    const params = new URLSearchParams({
      client_id: cfg.google.clientId,
      redirect_uri: `${cfg.publicOrigin}/api/gmail/oauth/callback`,
      response_type: 'code',
      scope: cfg.google.scope,
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return { url: `${cfg.google.authUrl}?${params}`, state };
  }

  async function postForm(url, form) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const permanent = body.error === 'invalid_grant' || body.error === 'unauthorized_client';
      throw new GmailError(permanent ? 'Gmail access was revoked. Connect Gmail again.' : 'Google did not accept the request.', { status: res.status, permanent });
    }
    return body;
  }

  async function completeOAuth(state, code) {
    const entry = pending.get(state);
    pending.delete(state);
    if (!entry || entry.expires < clock()) throw new GmailError('Connection expired. Start again.', { status: 400 });
    if (!code || code.length > 2048) throw new GmailError('Missing authorization code.', { status: 400 });
    const body = await postForm(cfg.google.tokenUrl, {
      code,
      client_id: cfg.google.clientId,
      client_secret: cfg.google.clientSecret,
      redirect_uri: `${cfg.publicOrigin}/api/gmail/oauth/callback`,
      grant_type: 'authorization_code',
      code_verifier: entry.verifier,
    });
    if (!body.refresh_token) throw new GmailError('Google did not return a refresh token. Remove the app access in your Google account and connect again.', { status: 400 });
    writeJSON(TOKEN_KEY, { refresh_token: body.refresh_token, obtained_at: clock() });
    accessCache = { token: body.access_token, expiresAt: clock() + (Number(body.expires_in) || 3600) * 1000 - 60e3 };
    let account = null;
    try {
      const prof = await gmailApi('GET', '/gmail/v1/users/me/profile');
      account = prof.emailAddress || null;
    } catch (e) {
      account = null;
    }
    saveSettings({ account, lastError: null });
    appendAudit(db, 'owner', 'gmail_connected', account ? 'account linked' : 'linked');
    return { account };
  }

  async function accessToken() {
    if (accessCache && accessCache.expiresAt > clock()) return accessCache.token;
    const t = tokens();
    if (!t || !t.refresh_token) throw new GmailError('Gmail is not connected.', { status: 409, permanent: true });
    const body = await postForm(cfg.google.tokenUrl, {
      client_id: cfg.google.clientId,
      client_secret: cfg.google.clientSecret,
      refresh_token: t.refresh_token,
      grant_type: 'refresh_token',
    });
    accessCache = { token: body.access_token, expiresAt: clock() + (Number(body.expires_in) || 3600) * 1000 - 60e3 };
    return accessCache.token;
  }

  async function gmailApi(method, path, json) {
    const token = await accessToken();
    const res = await fetchImpl(`${cfg.google.apiBase}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(json ? { 'Content-Type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) accessCache = null;
    if (!res.ok) throw new GmailError(`Gmail API error (${res.status}).`, { status: res.status, permanent: res.status === 403 && /insufficient/i.test(JSON.stringify(data)) });
    return data;
  }

  async function buildRaw({ to, subject, text, html, attachments = [] }) {
    const account = settings().account;
    const mail = new MailComposer({
      from: account ? `${shopName} <${account}>` : shopName,
      to,
      subject,
      text,
      html,
      attachments: attachments.map(a => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
      headers: { 'X-Mailer': 'AI-DG-POS' },
    });
    const message = await new Promise((resolve, reject) => mail.compile().build((err, buf) => (err ? reject(err) : resolve(buf))));
    return message.toString('base64url');
  }

  async function send(mail) {
    const raw = await buildRaw(mail);
    const data = await gmailApi('POST', '/gmail/v1/users/me/messages/send', { raw });
    return data.id;
  }

  async function sendWithRetry(mail, attempts = 3) {
    let last;
    for (let i = 1; i <= attempts; i++) {
      try {
        return { id: await send(mail), attempts: i };
      } catch (e) {
        last = e;
        if (e.permanent || i === attempts) break;
        await new Promise(r => setTimeout(r, cfg.google.retryDelayMs * i));
      }
    }
    last.attempts = attempts;
    throw last;
  }

  function recipientsOrThrow() {
    const list = settings().recipients;
    if (!list.length) throw new GmailError('Add at least one report recipient first.', { status: 400, permanent: true });
    return list;
  }

  function logMail(entry) {
    insertLog.run({
      kind: entry.kind, report_day: entry.report_day || null, subject: entry.subject.slice(0, 200),
      recipients: entry.recipients.join(','), status: entry.status, attempts: entry.attempts || 0,
      last_error: entry.last_error || null, message_id: entry.message_id || null,
      created_at: clock(), sent_at: entry.status === 'sent' ? clock() : null,
    });
  }

  function incidentsOn(dayStr) {
    const start = pktInstant(dayStr, 0, 0);
    const end = start + 24 * 3600e3;
    return db.prepare('SELECT id, severity FROM incidents WHERE ts >= ? AND ts < ?').all(start, end);
  }

  async function sendReportFor(dayStr, { kind = 'daily' } = {}) {
    const recipients = recipientsOrThrow();
    const events = eventStore.eventsForDay(dayStr);
    const report = buildReport(dayStr, events, { incidents: incidentsOn(dayStr), shopName, generatedAt: clock() });
    const attachments = [{ filename: report.csvName, content: Buffer.from(report.csv, 'utf8'), contentType: 'text/csv; charset=utf-8' }];
    try {
      const out = await sendWithRetry({ to: recipients, subject: report.subject, text: report.text, html: report.html, attachments });
      logMail({ kind, report_day: dayStr, subject: report.subject, recipients, status: 'sent', attempts: out.attempts, message_id: out.id });
      appendAudit(db, 'system', 'report_sent', `${dayStr} ${kind}`);
      saveSettings({ lastSentDay: kind === 'daily' ? pktDay(clock()) : settings().lastSentDay, lastAttemptAt: clock(), lastError: null, lastSentAt: clock() });
      return { ok: true, day: dayStr, messageId: out.id, summary: report.summary, alerts: report.alerts };
    } catch (e) {
      logMail({ kind, report_day: dayStr, subject: report.subject, recipients, status: 'failed', attempts: e.attempts || 1, last_error: e.message });
      saveSettings({ lastAttemptAt: clock(), lastError: e.message });
      throw e;
    }
  }

  async function sendTest() {
    const recipients = recipientsOrThrow();
    const subject = `${shopName} · Gmail test`;
    const text = `Gmail reporting is connected. Daily reports arrive at 05:00 PKT (Asia/Karachi).`;
    const html = `<p>${text}</p>`;
    try {
      const out = await sendWithRetry({ to: recipients, subject, text, html });
      logMail({ kind: 'test', subject, recipients, status: 'sent', attempts: out.attempts, message_id: out.id });
      saveSettings({ lastError: null });
      return { ok: true, messageId: out.id };
    } catch (e) {
      logMail({ kind: 'test', subject, recipients, status: 'failed', attempts: e.attempts || 1, last_error: e.message });
      saveSettings({ lastError: e.message });
      throw e;
    }
  }

  // Decides whether today's report is due. Sends yesterday's report at or after the scheduled time, once per day.
  async function runDue(now = clock()) {
    const s = settings();
    const t = tokens();
    if (!s.enabled || !t || !s.recipients.length) return { ran: false, reason: 'not configured' };
    const today = pktDay(now);
    if (s.lastSentDay === today) return { ran: false, reason: 'already sent today' };
    const due = pktInstant(today, cfg.reportHour, cfg.reportMinute);
    if (now < due) return { ran: false, reason: 'not yet due', dueAt: new Date(due).toISOString() };
    if (s.lastAttemptAt && now - s.lastAttemptAt < 10 * 60e3 && s.lastError) return { ran: false, reason: 'waiting before retry' };
    const yesterday = addDays(today, -1);
    try {
      const r = await sendReportFor(yesterday, { kind: 'daily' });
      return { ran: true, ...r };
    } catch (e) {
      return { ran: true, ok: false, error: e.message };
    }
  }

  function start(intervalMs = 30e3) {
    if (timer) return;
    timer = setInterval(async () => {
      if (running) return;
      running = true;
      try { await runDue(); } catch (e) { console.error('[gmail] scheduler:', e.message); } finally { running = false; }
    }, intervalMs);
    timer.unref();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function status() {
    const s = settings();
    const t = tokens();
    const now = clock();
    const today = pktDay(now);
    const dueAt = pktInstant(s.lastSentDay === today ? addDays(today, 1) : today, cfg.reportHour, cfg.reportMinute);
    const recent = db.prepare('SELECT kind, report_day, subject, status, attempts, last_error, created_at, sent_at FROM mail_log ORDER BY id DESC LIMIT 10').all();
    return {
      connected: !!(t && t.refresh_token),
      account: s.account,
      enabled: s.enabled,
      recipients: s.recipients,
      schedule: { timeZone: 'Asia/Karachi', time: `${String(cfg.reportHour).padStart(2, '0')}:${String(cfg.reportMinute).padStart(2, '0')}`, nextRunAt: new Date(dueAt).toISOString() },
      lastSentDay: s.lastSentDay,
      lastSentAt: s.lastSentAt,
      lastError: s.lastError,
      recent,
    };
  }

  function setRecipients(list) {
    const parsed = emailListSchema.safeParse(list);
    if (!parsed.success) throw new GmailError('Enter up to 5 valid email addresses.', { status: 400, permanent: true });
    saveSettings({ recipients: [...new Set(parsed.data.map(e => e.toLowerCase()))] });
    return settings().recipients;
  }

  function setEnabled(enabled) {
    saveSettings({ enabled: !!enabled });
  }

  function disconnect() {
    kvDel.run(TOKEN_KEY);
    accessCache = null;
    saveSettings({ account: null, lastError: null });
    appendAudit(db, 'owner', 'gmail_disconnected', '');
  }

  return {
    startOAuth, completeOAuth, accessToken, send, sendWithRetry, sendReportFor, sendTest,
    runDue, start, stop, status, setRecipients, setEnabled, disconnect, settings, _pending: pending,
  };
}

module.exports = { createGmailService, GmailError };
