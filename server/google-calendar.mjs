// ============================================================================
// ZapFlow OS — Integração Oficial Google Calendar & Google Meet + Agenda Engine
// OAuth2 oficial, seleção de calendário, sincronização bidirecional (syncToken),
// disponibilidade sem conflitos, criação real de Google Meet (nunca links
// fictícios), reagendamento preservando link, cancelamento, histórico completo,
// automação WhatsApp idempotente e permissões para agentes.
// ============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, getSetting, setSetting, uid, aoAbrirUnidade, naUnidade, unidadeAtualId } from './db.mjs';
import { getWhatsAppStatus, sendWhatsAppText } from './baileys.mjs';
import { getSessionUser } from './auth-security.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const KEY_FILE = path.join(DATA_DIR, '.secret.key');

const GCAL_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];

const DEFAULT_AUTOMATION = {
  autoCreateMeet: true,
  autoSendConfirmation: true,
  autoSendReschedule: true,
  autoSendCancel: true,
  allowAgentsReadAvailability: true,
  allowAgentsSchedule: true,
  allowAgentsReschedule: false,
  allowAgentsCancel: false,
  workHoursStart: '08:00',
  workHoursEnd: '18:00',
  slotDurationMinutes: 30,
  timezone: 'America/Sao_Paulo',
};

const pendingStates = new Map();
let customTransport = null;

export function setGoogleCalendarTransportForTests(fn) {
  customTransport = typeof fn === 'function' ? fn : null;
}

function getMasterKey() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(KEY_FILE)) {
    const raw = fs.readFileSync(KEY_FILE, 'utf8').trim();
    if (raw.length === 64) return Buffer.from(raw, 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
  return key;
}

function encryptSecret(plain) {
  if (!plain) return '';
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptSecret(value) {
  if (!value || typeof value !== 'string') return '';
  if (!value.startsWith('enc:v1:')) return value;
  const parts = value.split(':');
  if (parts.length !== 5) return '';
  try {
    const key = getMasterKey();
    const iv = Buffer.from(parts[2], 'base64');
    const tag = Buffer.from(parts[3], 'base64');
    const enc = Buffer.from(parts[4], 'base64');
    // Tag de 16 bytes fixa: sem isso dá para forjar o texto com uma tag curta.
    if (iv.length !== 12 || tag.length !== 16) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function maskSecret(plain) {
  const s = String(plain || '');
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function initAgendaSchema() {
  const cols = [
    'ALTER TABLE meetings ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 30',
    'ALTER TABLE meetings ADD COLUMN end_at TEXT',
    'ALTER TABLE meetings ADD COLUMN agent_id TEXT',
    'ALTER TABLE meetings ADD COLUMN deal_id TEXT',
    "ALTER TABLE meetings ADD COLUMN attendees_json TEXT NOT NULL DEFAULT '[]'",
    'ALTER TABLE meetings ADD COLUMN google_event_id TEXT',
    'ALTER TABLE meetings ADD COLUMN google_calendar_id TEXT',
    'ALTER TABLE meetings ADD COLUMN google_etag TEXT',
    'ALTER TABLE meetings ADD COLUMN google_html_link TEXT',
    "ALTER TABLE meetings ADD COLUMN meet_status TEXT NOT NULL DEFAULT 'none'",
    "ALTER TABLE meetings ADD COLUMN source TEXT NOT NULL DEFAULT 'zapflow'",
    'ALTER TABLE meetings ADD COLUMN confirmation_sent_at TEXT',
    'ALTER TABLE meetings ADD COLUMN last_notified_hash TEXT',
    'ALTER TABLE meetings ADD COLUMN cancel_reason TEXT',
    'ALTER TABLE meetings ADD COLUMN updated_at TEXT',
  ];
  for (const sql of cols) {
    try { db.exec(sql); } catch {}
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS meeting_history (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      action TEXT NOT NULL, -- 'created' | 'rescheduled' | 'canceled' | 'done' | 'synced_from_google' | 'synced_to_google' | 'notification_sent' | 'notification_skipped' | 'meet_link_updated'
      actor TEXT NOT NULL DEFAULT 'owner',
      summary TEXT NOT NULL DEFAULT '',
      before_json TEXT NOT NULL DEFAULT '{}',
      after_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_history_mid ON meeting_history(meeting_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_meetings_google_event ON meetings(google_event_id) WHERE google_event_id IS NOT NULL AND google_event_id != '';
  `);
}

aoAbrirUnidade(initAgendaSchema);

function loadRawConfig() {
  const saved = getSetting('google_calendar_config', {}) || {};
  return {
    clientId: saved.clientId || process.env.GOOGLE_CALENDAR_CLIENT_ID || '',
    clientSecret: decryptSecret(saved.clientSecretEnc || '') || process.env.GOOGLE_CALENDAR_CLIENT_SECRET || '',
    redirectUri: saved.redirectUri || process.env.GOOGLE_CALENDAR_REDIRECT_URI || '',
    accessToken: decryptSecret(saved.accessTokenEnc || ''),
    refreshToken: decryptSecret(saved.refreshTokenEnc || ''),
    tokenExpiresAt: Number(saved.tokenExpiresAt || 0),
    connected: Boolean(saved.connected && (saved.refreshTokenEnc || saved.accessTokenEnc)),
    email: saved.email || '',
    selectedCalendarId: saved.selectedCalendarId || 'primary',
    selectedCalendarSummary: saved.selectedCalendarSummary || 'Calendário principal',
    calendars: Array.isArray(saved.calendars) ? saved.calendars : [],
    syncToken: saved.syncToken || '',
    lastSyncAt: saved.lastSyncAt || null,
    lastSyncError: saved.lastSyncError || null,
    automation: { ...DEFAULT_AUTOMATION, ...(saved.automation || {}) },
  };
}

function saveRawConfig(next) {
  const payload = {
    clientId: String(next.clientId || '').trim(),
    clientSecretEnc: next.clientSecret ? encryptSecret(next.clientSecret) : '',
    redirectUri: String(next.redirectUri || '').trim(),
    accessTokenEnc: next.accessToken ? encryptSecret(next.accessToken) : '',
    refreshTokenEnc: next.refreshToken ? encryptSecret(next.refreshToken) : '',
    tokenExpiresAt: Number(next.tokenExpiresAt || 0),
    connected: Boolean(next.connected),
    email: String(next.email || ''),
    selectedCalendarId: String(next.selectedCalendarId || 'primary'),
    selectedCalendarSummary: String(next.selectedCalendarSummary || 'Calendário principal'),
    calendars: Array.isArray(next.calendars) ? next.calendars : [],
    syncToken: String(next.syncToken || ''),
    lastSyncAt: next.lastSyncAt || null,
    lastSyncError: next.lastSyncError || null,
    automation: { ...DEFAULT_AUTOMATION, ...(next.automation || {}) },
  };
  setSetting('google_calendar_config', payload);
  return loadRawConfig();
}

export function getGoogleCalendarStatus(origin = '') {
  const cfg = loadRawConfig();
  const effectiveRedirect =
    cfg.redirectUri ||
    (origin ? `${origin.replace(/\/$/, '')}/api/integrations/google-calendar/callback` : 'http://127.0.0.1:4180/api/integrations/google-calendar/callback');
  return {
    configured: Boolean(cfg.clientId && cfg.clientSecret),
    connected: cfg.connected,
    email: cfg.email || null,
    clientIdMasked: maskSecret(cfg.clientId),
    clientId: cfg.clientId || '',
    hasClientSecret: Boolean(cfg.clientSecret),
    redirectUri: effectiveRedirect,
    selectedCalendarId: cfg.selectedCalendarId,
    selectedCalendarSummary: cfg.selectedCalendarSummary,
    calendars: cfg.calendars,
    lastSyncAt: cfg.lastSyncAt,
    lastSyncError: cfg.lastSyncError,
    automation: cfg.automation,
    scopes: GCAL_SCOPES,
    missingForLiveOAuth: !cfg.clientId || !cfg.clientSecret
      ? 'Informe o OAuth Client ID e Client Secret do Google Cloud Console (Google Calendar API habilitada) e cadastre a Redirect URI.'
      : !cfg.connected
        ? 'Credenciais salvas. Clique em "Conectar conta Google" para concluir o consentimento OAuth2.'
        : null,
  };
}

export function updateGoogleCalendarConfig(patch = {}) {
  const cur = loadRawConfig();
  const next = {
    ...cur,
    clientId: patch.clientId !== undefined ? String(patch.clientId).trim() : cur.clientId,
    clientSecret:
      typeof patch.clientSecret === 'string' && patch.clientSecret.trim() && !patch.clientSecret.includes('••••')
        ? patch.clientSecret.trim()
        : cur.clientSecret,
    redirectUri: patch.redirectUri !== undefined ? String(patch.redirectUri).trim() : cur.redirectUri,
    automation: patch.automation ? { ...cur.automation, ...patch.automation } : cur.automation,
  };
  saveRawConfig(next);
  return getGoogleCalendarStatus();
}

async function googleFetch(url, options = {}) {
  if (customTransport) {
    return await customTransport(url, options);
  }
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

export function buildGoogleOAuthUrl(origin = '', userId = null) {
  const cfg = loadRawConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    const err = new Error('Configure primeiro o OAuth Client ID e Client Secret do Google Cloud em Conexões → Agenda & Meet.');
    err.statusCode = 400;
    throw err;
  }
  const redirectUri =
    cfg.redirectUri || `${(origin || 'http://127.0.0.1:4180').replace(/\/$/, '')}/api/integrations/google-calendar/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  // O state é de quem pediu: a volta do Google só conecta na sessão da mesma pessoa.
  pendingStates.set(state, { createdAt: Date.now(), redirectUri, unidadeId: unidadeAtualId(), userId });
  // Limpa states antigos (> 20min)
  const cutoff = Date.now() - 20 * 60 * 1000;
  for (const [k, v] of pendingStates.entries()) {
    if (v.createdAt < cutoff) pendingStates.delete(k);
  }

  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GCAL_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
    redirectUri,
  };
}

export async function completeGoogleOAuthCallback({ code, state, origin = '', userId = undefined }) {
  // A volta do Google chega sem saber a unidade: o state guarda de qual unidade
  // a conexão foi pedida, e o token é salvo lá.
  const pedido = state ? pendingStates.get(state) : null;
  if (pedido?.unidadeId && pedido.unidadeId !== unidadeAtualId()) {
    return naUnidade(pedido.unidadeId, () => completeGoogleOAuthCallback({ code, state, origin, userId }));
  }
  const cfg = loadRawConfig();
  if (!code) throw new Error('Código de autorização OAuth ausente.');
  const st = state ? pendingStates.get(state) : null;
  // Sem state válido não troca o código (proteção CSRF do OAuth).
  if (!st && !customTransport) {
    throw new Error('Estado OAuth inválido ou expirado. Tente conectar novamente.');
  }
  if (state) pendingStates.delete(state);
  if (st?.userId && userId !== undefined && st.userId !== userId) {
    throw new Error('Esta conexão foi pedida por outra pessoa. Entre com a sua conta e conecte de novo.');
  }

  const redirectUri =
    st?.redirectUri ||
    cfg.redirectUri ||
    `${(origin || 'http://127.0.0.1:4180').replace(/\/$/, '')}/api/integrations/google-calendar/callback`;

  const body = new URLSearchParams({
    code: String(code),
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });

  const tokRes = await googleFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!tokRes.ok || !tokRes.data?.access_token) {
    throw new Error(tokRes.data?.error_description || tokRes.data?.error || 'Falha ao trocar código OAuth com o Google.');
  }

  const accessToken = tokRes.data.access_token;
  const refreshToken = tokRes.data.refresh_token || cfg.refreshToken;
  const expiresIn = Number(tokRes.data.expires_in || 3600);
  const tokenExpiresAt = Date.now() + Math.max(60, expiresIn - 60) * 1000;

  let email = cfg.email;
  try {
    const infoRes = await googleFetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (infoRes.ok && infoRes.data?.email) email = infoRes.data.email;
  } catch {}

  let calendars = [];
  let selectedCalendarId = cfg.selectedCalendarId || 'primary';
  let selectedCalendarSummary = cfg.selectedCalendarSummary || 'Calendário principal';
  try {
    const calRes = await googleFetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (calRes.ok && Array.isArray(calRes.data?.items)) {
      calendars = calRes.data.items
        .filter((c) => c.accessRole === 'owner' || c.accessRole === 'writer' || c.primary)
        .map((c) => ({
          id: c.id,
          summary: c.summary || c.id,
          primary: Boolean(c.primary),
          timeZone: c.timeZone || cfg.automation.timezone,
          accessRole: c.accessRole || 'writer',
        }));
      const primary = calendars.find((c) => c.primary) || calendars[0];
      if (primary) {
        selectedCalendarId = primary.id;
        selectedCalendarSummary = primary.summary;
      }
    }
  } catch {}

  saveRawConfig({
    ...cfg,
    redirectUri,
    accessToken,
    refreshToken,
    tokenExpiresAt,
    connected: true,
    email,
    calendars,
    selectedCalendarId,
    selectedCalendarSummary,
    syncToken: '',
    lastSyncError: null,
  });

  return getGoogleCalendarStatus(origin);
}

async function getValidAccessToken() {
  const cfg = loadRawConfig();
  if (!cfg.connected) return null;
  if (cfg.accessToken && cfg.tokenExpiresAt > Date.now() + 30_000) {
    return cfg.accessToken;
  }
  if (!cfg.refreshToken) {
    return cfg.accessToken || null;
  }

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: cfg.refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await googleFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok || !res.data?.access_token) {
    saveRawConfig({ ...cfg, lastSyncError: 'Sessão Google expirada. Reconecte a conta em Conexões.' });
    throw new Error('Falha ao renovar token do Google Calendar. Reconecte sua conta em Conexões.');
  }
  const accessToken = res.data.access_token;
  const expiresIn = Number(res.data.expires_in || 3600);
  saveRawConfig({
    ...cfg,
    accessToken,
    // O Google às vezes devolve um refresh_token novo: guarda para não perder a sessão.
    refreshToken: res.data.refresh_token || cfg.refreshToken,
    tokenExpiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000,
    lastSyncError: null,
  });
  return accessToken;
}

export async function listGoogleCalendars() {
  const cfg = loadRawConfig();
  if (!cfg.connected) {
    return { ok: false, error: 'Google Calendar não conectado.', calendars: [] };
  }
  const token = await getValidAccessToken();
  const res = await googleFetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    return { ok: false, error: res.data?.error?.message || `HTTP ${res.status}`, calendars: cfg.calendars };
  }
  const calendars = (res.data?.items || [])
    .filter((c) => c.accessRole === 'owner' || c.accessRole === 'writer' || c.primary)
    .map((c) => ({
      id: c.id,
      summary: c.summary || c.id,
      primary: Boolean(c.primary),
      timeZone: c.timeZone || cfg.automation.timezone,
      accessRole: c.accessRole || 'writer',
    }));
  saveRawConfig({ ...cfg, calendars });
  return { ok: true, calendars, selectedCalendarId: cfg.selectedCalendarId };
}

export function selectGoogleCalendar(calendarId) {
  const cfg = loadRawConfig();
  if (!cfg.connected) throw new Error('Conecte primeiro sua conta Google.');
  const found = cfg.calendars.find((c) => c.id === calendarId);
  const summary = found?.summary || (calendarId === 'primary' ? 'Calendário principal' : calendarId);
  saveRawConfig({
    ...cfg,
    selectedCalendarId: calendarId,
    selectedCalendarSummary: summary,
    syncToken: '', // reseta token para sincronizar o novo calendário
  });
  return getGoogleCalendarStatus();
}

export async function testGoogleCalendarConnection() {
  const cfg = loadRawConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    return { ok: false, error: 'Client ID e Client Secret não configurados.' };
  }
  if (!cfg.connected) {
    return { ok: false, error: 'Conta Google ainda não autorizada via OAuth2.' };
  }
  const started = Date.now();
  try {
    const token = await getValidAccessToken();
    const calId = encodeURIComponent(cfg.selectedCalendarId || 'primary');
    const res = await googleFetch(`https://www.googleapis.com/calendar/v3/calendars/${calId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: res.data?.error?.message || `Erro HTTP ${res.status} ao acessar calendário.` };
    }
    return {
      ok: true,
      ms: Date.now() - started,
      email: cfg.email,
      calendarId: res.data?.id || cfg.selectedCalendarId,
      calendarSummary: res.data?.summary || cfg.selectedCalendarSummary,
      timeZone: res.data?.timeZone || cfg.automation.timezone,
    };
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
}

export async function disconnectGoogleCalendar() {
  const cfg = loadRawConfig();
  if (cfg.accessToken || cfg.refreshToken) {
    try {
      await googleFetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: cfg.refreshToken || cfg.accessToken }).toString(),
      });
    } catch {}
  }
  saveRawConfig({
    ...cfg,
    accessToken: '',
    refreshToken: '',
    tokenExpiresAt: 0,
    connected: false,
    email: '',
    calendars: [],
    syncToken: '',
    lastSyncError: null,
  });
  return getGoogleCalendarStatus();
}

// ============================================================================
// Histórico, helpers de tempo, disponibilidade e notificação idempotente
// ============================================================================

export function recordMeetingHistory(meetingId, action, { actor = 'owner', summary = '', before = {}, after = {} } = {}) {
  const id = uid('mh');
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO meeting_history (id, meeting_id, action, actor, summary, before_json, after_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, meetingId, action, actor, summary, JSON.stringify(before || {}), JSON.stringify(after || {}), now);
  return { id, meeting_id: meetingId, action, actor, summary, created_at: now };
}

export function listMeetingHistory(meetingId, limit = 30) {
  const rows = db
    .prepare('SELECT * FROM meeting_history WHERE meeting_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(meetingId, Math.max(1, Math.min(100, Number(limit) || 30)));
  return rows.map((r) => ({
    ...r,
    before: JSON.parse(r.before_json || '{}'),
    after: JSON.parse(r.after_json || '{}'),
  }));
}

// Partes de data/hora de um instante no fuso `tz` (não no fuso da máquina).
function zonedParts(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  return Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
}

// Instante → "YYYY-MM-DDTHH:mm" no fuso `tz`.
function formatInZone(ms, tz) {
  const p = zonedParts(ms, tz);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// "YYYY-MM-DDTHH:mm" lido como horário de parede no fuso `tz` → instante (ms).
function zonedWallTimeToMs(wall, tz) {
  const asUtc = Date.parse(`${String(wall).slice(0, 16)}:00Z`);
  const offset = (ms) => {
    const p = zonedParts(ms, tz);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
  };
  return asUtc - offset(asUtc - offset(asUtc));
}

function configuredTimezone() {
  return loadRawConfig().automation.timezone || 'America/Sao_Paulo';
}

function normalizeStartEnd(scheduledAt, durationMinutes = 30) {
  const raw = String(scheduledAt || '').trim();
  if (!raw) throw new Error('Data e horário são obrigatórios.');
  const dur = Math.max(15, Math.min(480, Number(durationMinutes) || 30));
  // Aceita YYYY-MM-DDTHH:mm ou ISO completo
  const normalizedStart = raw.length === 16 ? `${raw}:00` : raw;
  const hasTz = /[zZ]$|[+-]\d{2}:\d{2}$/.test(normalizedStart);
  // Sem fuso explícito, o horário é o da agenda (fuso configurado), não o da máquina do servidor.
  const tz = configuredTimezone();
  const startDate = new Date(hasTz ? normalizedStart : zonedWallTimeToMs(normalizedStart, tz));
  if (Number.isNaN(startDate.getTime())) {
    throw new Error('Data/horário inválido. Use o formato YYYY-MM-DDTHH:mm.');
  }
  const endDate = new Date(startDate.getTime() + dur * 60 * 1000);
  // Preserva formato local YYYY-MM-DDTHH:mm quando vier sem timezone para não deslocar na grade local
  return {
    scheduledAt: hasTz ? startDate.toISOString() : formatInZone(startDate.getTime(), tz),
    endAt: hasTz ? endDate.toISOString() : formatInZone(endDate.getTime(), tz),
    startMs: startDate.getTime(),
    endMs: endDate.getTime(),
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    durationMinutes: dur,
  };
}

function extractMeetLinkFromGoogleEvent(ev) {
  if (!ev) return '';
  if (ev.hangoutLink) return String(ev.hangoutLink).trim();
  const entries = ev.conferenceData?.entryPoints || [];
  const video = entries.find((e) => e.entryPointType === 'video' && e.uri);
  return video ? String(video.uri).trim() : '';
}

function hydrateMeeting(row) {
  if (!row) return null;
  let attendees = [];
  try { attendees = JSON.parse(row.attendees_json || '[]'); } catch {}
  return {
    ...row,
    attendees,
    duration_minutes: Number(row.duration_minutes || 30),
  };
}

export function listMeetingsDetailed({ contactId = null, status = null, from = null, to = null } = {}) {
  const clauses = [];
  const params = [];
  if (contactId) { clauses.push('m.contact_id = ?'); params.push(contactId); }
  if (status) { clauses.push('m.status = ?'); params.push(status); }
  if (from) { clauses.push('m.scheduled_at >= ?'); params.push(from); }
  if (to) { clauses.push('m.scheduled_at <= ?'); params.push(to); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT m.*, c.name as contact_name, c.phone as contact_phone, a.name as agent_name
       FROM meetings m
       LEFT JOIN contacts c ON c.id = m.contact_id
       LEFT JOIN agents a ON a.id = m.agent_id
       ${where}
       ORDER BY m.scheduled_at ASC`
    )
    .all(...params);
  return rows.map(hydrateMeeting);
}

function findOverlappingMeetings(startMs, endMs, excludeMeetingId = null) {
  const rows = db.prepare("SELECT * FROM meetings WHERE status = 'scheduled'").all();
  const conflicts = [];
  for (const r of rows) {
    if (excludeMeetingId && r.id === excludeMeetingId) continue;
    try {
      const t = normalizeStartEnd(r.scheduled_at, r.duration_minutes || 30);
      if (startMs < t.endMs && endMs > t.startMs) {
        conflicts.push({
          id: r.id,
          title: r.title,
          scheduled_at: r.scheduled_at,
          end_at: r.end_at || t.endAt,
        });
      }
    } catch {}
  }
  return conflicts;
}

export async function getAvailability({ date, durationMinutes = 30, actor = 'owner' } = {}) {
  const cfg = loadRawConfig();
  if (actor === 'agent' && !cfg.automation.allowAgentsReadAvailability) {
    const err = new Error('Consulta de disponibilidade por agentes está desativada em Conexões → Agenda & Meet.');
    err.statusCode = 403;
    throw err;
  }
  const tz = cfg.automation.timezone || 'America/Sao_Paulo';
  const day = String(date || formatInZone(Date.now(), tz)).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error('Data inválida para disponibilidade. Use YYYY-MM-DD.');
  }
  const dur = Math.max(15, Math.min(240, Number(durationMinutes) || cfg.automation.slotDurationMinutes || 30));
  const [sh, sm] = String(cfg.automation.workHoursStart || '08:00').split(':').map(Number);
  const [eh, em] = String(cfg.automation.workHoursEnd || '18:00').split(':').map(Number);

  const dayStart = new Date(zonedWallTimeToMs(`${day}T${String(sh || 8).padStart(2, '0')}:${String(sm || 0).padStart(2, '0')}`, tz));
  const dayEnd = new Date(zonedWallTimeToMs(`${day}T${String(eh || 18).padStart(2, '0')}:${String(em || 0).padStart(2, '0')}`, tz));

  const busy = [];
  // 1. Compromissos locais ativos. Reunião salva com fuso fica em UTC e pode cair no dia
  // anterior ou seguinte; busca de D-1 a D+1 e o choque de horário abaixo filtra o resto.
  const shiftDay = (n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const localMeetings = db
    .prepare("SELECT id, title, scheduled_at, end_at, duration_minutes FROM meetings WHERE status = 'scheduled' AND scheduled_at >= ? AND scheduled_at < ?")
    .all(shiftDay(-1), shiftDay(2));
  for (const m of localMeetings) {
    try {
      const t = normalizeStartEnd(m.scheduled_at, m.duration_minutes || 30);
      busy.push({ startMs: t.startMs, endMs: t.endMs, source: 'zapflow', title: m.title, meetingId: m.id });
    } catch {}
  }

  // 2. Google Calendar FreeBusy se conectado
  let googleChecked = false;
  if (cfg.connected) {
    try {
      const token = await getValidAccessToken();
      const fbRes = await googleFetch('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeMin: dayStart.toISOString(),
          timeMax: dayEnd.toISOString(),
          timeZone: cfg.automation.timezone || 'America/Sao_Paulo',
          items: [{ id: cfg.selectedCalendarId || 'primary' }],
        }),
      });
      if (fbRes.ok) {
        googleChecked = true;
        const calBusy = fbRes.data?.calendars?.[cfg.selectedCalendarId || 'primary']?.busy || [];
        for (const b of calBusy) {
          const s = new Date(b.start).getTime();
          const e = new Date(b.end).getTime();
          if (Number.isFinite(s) && Number.isFinite(e)) {
            busy.push({ startMs: s, endMs: e, source: 'google', title: 'Ocupado no Google Calendar' });
          }
        }
      }
    } catch {}
  }

  const slots = [];
  for (let t = dayStart.getTime(); t + dur * 60 * 1000 <= dayEnd.getTime(); t += dur * 60 * 1000) {
    const slotEnd = t + dur * 60 * 1000;
    const conflict = busy.find((b) => t < b.endMs && slotEnd > b.startMs);
    const startLocal = formatInZone(t, tz);
    const endLocal = formatInZone(slotEnd, tz);
    slots.push({
      start: startLocal,
      end: endLocal,
      time: startLocal.slice(11, 16),
      available: !conflict,
      conflictSource: conflict?.source || null,
      conflictTitle: conflict?.title || null,
    });
  }

  return {
    ok: true,
    date: day,
    durationMinutes: dur,
    timezone: cfg.automation.timezone,
    googleConnected: cfg.connected,
    googleChecked,
    availableCount: slots.filter((s) => s.available).length,
    busyCount: slots.filter((s) => !s.available).length,
    slots,
  };
}

async function notifyContactAboutMeeting({ meeting, contact, kind, linkChanged = false, reason = '' }) {
  const cfg = loadRawConfig();
  if (!contact?.phone) {
    return { sent: false, reason: 'Contato sem telefone cadastrado.' };
  }
  const allowMap = {
    created: cfg.automation.autoSendConfirmation,
    rescheduled: cfg.automation.autoSendReschedule,
    canceled: cfg.automation.autoSendCancel,
  };
  if (!allowMap[kind]) {
    recordMeetingHistory(meeting.id, 'notification_skipped', {
      actor: 'system',
      summary: `Automação de aviso (${kind}) desativada em Conexões.`,
    });
    return { sent: false, reason: 'Automação desativada na configuração.' };
  }

  const waStatus = getWhatsAppStatus();
  if (waStatus?.status !== 'connected') {
    recordMeetingHistory(meeting.id, 'notification_skipped', {
      actor: 'system',
      summary: `WhatsApp desconectado — confirmação (${kind}) não enviada.`,
    });
    return { sent: false, reason: 'WhatsApp não conectado.' };
  }

  const whenLabel = `${meeting.scheduled_at.slice(8, 10)}/${meeting.scheduled_at.slice(5, 7)}/${meeting.scheduled_at.slice(0, 4)} às ${meeting.scheduled_at.slice(11, 16)}`;
  const meetPart = meeting.meet_url ? `\nLink Google Meet: ${meeting.meet_url}` : '';
  let text = '';
  if (kind === 'created') {
    text = `Olá ${contact.name.split(' ')[0]}! Sua reunião "${meeting.title}" está confirmada para ${whenLabel}.${meetPart}`;
  } else if (kind === 'rescheduled') {
    text = `Olá ${contact.name.split(' ')[0]}! Sua reunião "${meeting.title}" foi reagendada para ${whenLabel}.${
      linkChanged && meeting.meet_url ? `\nNovo link Google Meet: ${meeting.meet_url}` : meetPart
    }`;
  } else {
    text = `Olá ${contact.name.split(' ')[0]}! Informamos que a reunião "${meeting.title}" prevista para ${whenLabel} foi cancelada.${reason ? `\nMotivo: ${reason}` : ''}`;
  }

  // Idempotência: nunca envia duas vezes a mesma notificação
  const hash = crypto.createHash('sha256').update(`${kind}|${meeting.scheduled_at}|${meeting.meet_url || ''}|${reason}`).digest('hex').slice(0, 16);
  if (meeting.last_notified_hash === hash) {
    return { sent: false, deduplicated: true, reason: 'Notificação idêntica já enviada anteriormente.' };
  }

  const wa = await sendWhatsAppText(contact.phone, text);
  if (wa?.sentViaWhatsApp) {
    const now = new Date().toISOString();
    db.prepare('UPDATE meetings SET confirmation_sent_at = COALESCE(confirmation_sent_at, ?), last_notified_hash = ? WHERE id = ?').run(
      now,
      hash,
      meeting.id
    );
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      uid('msg'),
      contact.id,
      'ai',
      'Agenda · ZapFlow',
      text,
      JSON.stringify({ meetingId: meeting.id, kind, meetUrl: meeting.meet_url || null, ...wa }),
      now
    );
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
    recordMeetingHistory(meeting.id, 'notification_sent', {
      actor: 'system',
      summary: `Aviso (${kind}) enviado no WhatsApp para ${contact.name}.`,
      after: { hash, phone: contact.phone },
    });
    return { sent: true, text };
  }
  return { sent: false, reason: wa?.reason || 'Falha no envio via WhatsApp.' };
}

function appendClientMeetingTimeline(contactId, text, meta = {}) {
  if (!contactId) return;
  try {
    db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      uid('msg'),
      contactId,
      'system',
      'Agenda',
      text,
      JSON.stringify(meta),
      new Date().toISOString()
    );
  } catch {}
}

// ============================================================================
// CRUD de Reuniões integrado ao Google Calendar + Google Meet
// ============================================================================

export async function createMeeting(payload = {}, { actor = 'owner' } = {}) {
  const cfg = loadRawConfig();
  if (actor === 'agent' && !cfg.automation.allowAgentsSchedule) {
    const err = new Error('Agendamento automático por agentes está desativado em Conexões → Agenda & Meet.');
    err.statusCode = 403;
    throw err;
  }

  const contactId = String(payload.contact_id || '').trim();
  const title = String(payload.title || '').trim();
  if (!contactId || !title || !payload.scheduled_at) {
    const err = new Error('Contato, título e data/horário são obrigatórios.');
    err.statusCode = 400;
    throw err;
  }
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
  if (!contact) {
    const err = new Error('Contato não encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const timing = normalizeStartEnd(payload.scheduled_at, payload.duration_minutes || cfg.automation.slotDurationMinutes || 30);

  // Anti-duplicação: mesmo contato + título + horário já agendado
  const duplicate = db
    .prepare("SELECT * FROM meetings WHERE contact_id = ? AND lower(title) = lower(?) AND scheduled_at = ? AND status = 'scheduled'")
    .get(contactId, title, timing.scheduledAt);
  if (duplicate) {
    return {
      ok: true,
      deduplicated: true,
      meeting: hydrateMeeting({ ...duplicate, contact_name: contact.name }),
      warning: 'Compromisso idêntico já existente neste horário (duplicação evitada).',
    };
  }

  // Anti-conflito de horário
  if (!payload.force) {
    const conflicts = findOverlappingMeetings(timing.startMs, timing.endMs);
    if (conflicts.length > 0) {
      const err = new Error(`Conflito de horário com "${conflicts[0].title}" (${conflicts[0].scheduled_at.slice(11, 16)}). Escolha outro horário.`);
      err.statusCode = 409;
      err.conflicts = conflicts;
      throw err;
    }
  }

  const attendees = Array.isArray(payload.attendees)
    ? payload.attendees
        .map((a) => (typeof a === 'string' ? { email: a.trim() } : { email: String(a?.email || '').trim(), displayName: a?.displayName || '' }))
        .filter((a) => a.email && a.email.includes('@'))
    : [];

  const wantMeet = payload.create_meet !== undefined ? Boolean(payload.create_meet) : Boolean(cfg.automation.autoCreateMeet);
  const manualMeet = String(payload.meet_url || '').trim();

  let googleEventId = null;
  let googleCalendarId = null;
  let googleEtag = null;
  let googleHtmlLink = null;
  let finalMeetUrl = manualMeet; // NUNCA inventar link fictício!
  let meetStatus = manualMeet ? 'manual' : 'none';
  let googleSyncWarning = null;

  const id = uid('mtg');

  if (cfg.connected) {
    try {
      const token = await getValidAccessToken();
      const calId = encodeURIComponent(cfg.selectedCalendarId || 'primary');
      const evBody = {
        summary: title,
        description: [payload.notes || '', `Cliente: ${contact.name} (${contact.phone})`, `Ref ZapFlow: ${id}`].filter(Boolean).join('\n'),
        start: { dateTime: timing.startIso, timeZone: cfg.automation.timezone || 'America/Sao_Paulo' },
        end: { dateTime: timing.endIso, timeZone: cfg.automation.timezone || 'America/Sao_Paulo' },
        attendees: attendees.map((a) => ({ email: a.email, ...(a.displayName ? { displayName: a.displayName } : {}) })),
        extendedProperties: { private: { zapflowMeetingId: id, contactId } },
      };
      if (wantMeet && !manualMeet) {
        evBody.conferenceData = {
          createRequest: {
            requestId: `zfw-${id}`,
            conferenceSolutionKey: { type: 'hangoutsMeet' },
          },
        };
      }
      const qs = new URLSearchParams({
        conferenceDataVersion: '1',
        sendUpdates: attendees.length > 0 ? 'all' : 'none',
      });
      const gRes = await googleFetch(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events?${qs.toString()}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(evBody),
      });
      if (gRes.ok && gRes.data?.id) {
        googleEventId = gRes.data.id;
        googleCalendarId = cfg.selectedCalendarId || 'primary';
        googleEtag = gRes.data.etag || null;
        googleHtmlLink = gRes.data.htmlLink || null;
        const generatedMeet = extractMeetLinkFromGoogleEvent(gRes.data);
        if (generatedMeet) {
          finalMeetUrl = generatedMeet;
          meetStatus = 'created';
        } else if (wantMeet && !manualMeet) {
          meetStatus = 'unavailable';
          googleSyncWarning = 'Evento criado no Google Calendar, mas a conta não retornou link automático do Google Meet.';
        }
      } else {
        googleSyncWarning = gRes.data?.error?.message || `Google Calendar retornou HTTP ${gRes.status}; reunião salva localmente.`;
        if (wantMeet && !manualMeet) meetStatus = 'unavailable';
      }
    } catch (err) {
      googleSyncWarning = `Falha ao sincronizar com Google Calendar: ${err.message}. Reunião salva localmente.`;
      if (wantMeet && !manualMeet) meetStatus = 'unavailable';
    }
  } else if (wantMeet && !manualMeet) {
    meetStatus = 'unavailable';
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO meetings (
      id, contact_id, title, scheduled_at, end_at, duration_minutes, meet_url, meet_status,
      notes, status, agent_id, deal_id, attendees_json, google_event_id, google_calendar_id,
      google_etag, google_html_link, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, 'zapflow', ?, ?)`
  ).run(
    id,
    contactId,
    title,
    timing.scheduledAt,
    timing.endAt,
    timing.durationMinutes,
    finalMeetUrl,
    meetStatus,
    String(payload.notes || ''),
    payload.agent_id || null,
    payload.deal_id || null,
    JSON.stringify(attendees),
    googleEventId,
    googleCalendarId,
    googleEtag,
    googleHtmlLink,
    now,
    now
  );

  // Move lead para 'reuniao' somente se ainda não estiver fechado/perdido
  if (!['fechado', 'perdido', 'ganho', 'concluido'].includes(String(contact.stage || '').toLowerCase())) {
    db.prepare("UPDATE contacts SET stage = 'reuniao', updated_at = ? WHERE id = ?").run(now, contactId);
  }

  const saved = hydrateMeeting(
    db
      .prepare(
        `SELECT m.*, c.name as contact_name, c.phone as contact_phone, a.name as agent_name
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN agents a ON a.id = m.agent_id
         WHERE m.id = ?`
      )
      .get(id)
  );

  recordMeetingHistory(id, 'created', {
    actor,
    summary: `Reunião agendada para ${timing.scheduledAt}${googleEventId ? ' e sincronizada no Google Calendar' : ''}.`,
    after: { scheduled_at: timing.scheduledAt, meet_url: finalMeetUrl || null, meet_status: meetStatus, google_event_id: googleEventId },
  });

  appendClientMeetingTimeline(
    contactId,
    `Reunião agendada: ${title} (${timing.scheduledAt.slice(8, 10)}/${timing.scheduledAt.slice(5, 7)} às ${timing.scheduledAt.slice(11, 16)})${finalMeetUrl ? ` · Meet: ${finalMeetUrl}` : ''}`,
    { meetingId: id, kind: 'meeting_created', meetUrl: finalMeetUrl || null }
  );

  const shouldNotify = payload.send_confirmation !== undefined ? Boolean(payload.send_confirmation) : true;
  const notification = shouldNotify
    ? await notifyContactAboutMeeting({ meeting: saved, contact, kind: 'created' })
    : { sent: false, reason: 'Envio desmarcado nesta criação.' };

  return {
    ok: true,
    meeting: saved,
    googleSynced: Boolean(googleEventId),
    googleSyncWarning,
    notification,
  };
}

export async function updateMeeting(meetingId, patch = {}, { actor = 'owner' } = {}) {
  const cfg = loadRawConfig();
  if (actor === 'agent' && !cfg.automation.allowAgentsReschedule) {
    const err = new Error('Reagendamento automático por agentes está desativado em Conexões → Agenda & Meet.');
    err.statusCode = 403;
    throw err;
  }

  const cur = db.prepare('SELECT * FROM meetings WHERE id = ?').get(meetingId);
  if (!cur) {
    const err = new Error('Reunião não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(cur.contact_id);

  const nextTitle = patch.title !== undefined ? String(patch.title).trim() || cur.title : cur.title;
  const nextNotes = patch.notes !== undefined ? String(patch.notes) : cur.notes;
  const nextStatus = patch.status !== undefined && ['scheduled', 'done', 'canceled'].includes(patch.status) ? patch.status : cur.status;
  const nextAgentId = patch.agent_id !== undefined ? patch.agent_id || null : cur.agent_id;
  const nextDealId = patch.deal_id !== undefined ? patch.deal_id || null : cur.deal_id;
  const nextAttendees =
    patch.attendees !== undefined
      ? (Array.isArray(patch.attendees) ? patch.attendees : [])
          .map((a) => (typeof a === 'string' ? { email: a.trim() } : { email: String(a?.email || '').trim(), displayName: a?.displayName || '' }))
          .filter((a) => a.email && a.email.includes('@'))
      : JSON.parse(cur.attendees_json || '[]');

  const timing = normalizeStartEnd(
    patch.scheduled_at !== undefined ? patch.scheduled_at : cur.scheduled_at,
    patch.duration_minutes !== undefined ? patch.duration_minutes : cur.duration_minutes || 30
  );

  const rescheduled = timing.scheduledAt !== cur.scheduled_at || timing.durationMinutes !== Number(cur.duration_minutes || 30);
  if (rescheduled && nextStatus === 'scheduled' && !patch.force) {
    const conflicts = findOverlappingMeetings(timing.startMs, timing.endMs, meetingId);
    if (conflicts.length > 0) {
      const err = new Error(`Conflito de horário com "${conflicts[0].title}" (${conflicts[0].scheduled_at.slice(11, 16)}).`);
      err.statusCode = 409;
      err.conflicts = conflicts;
      throw err;
    }
  }

  // Preserva o link existente sempre que possível!
  let nextMeetUrl = patch.meet_url !== undefined ? String(patch.meet_url).trim() : cur.meet_url || '';
  let nextMeetStatus = patch.meet_url !== undefined ? (nextMeetUrl ? 'manual' : 'none') : cur.meet_status || 'none';
  let nextEtag = cur.google_etag;
  let linkChanged = false;
  let googleSyncWarning = null;

  if (cfg.connected && cur.google_event_id && nextStatus !== 'canceled') {
    try {
      const token = await getValidAccessToken();
      const calId = encodeURIComponent(cur.google_calendar_id || cfg.selectedCalendarId || 'primary');
      const gBody = {
        summary: nextTitle,
        description: [nextNotes, contact ? `Cliente: ${contact.name} (${contact.phone})` : '', `Ref ZapFlow: ${cur.id}`].filter(Boolean).join('\n'),
        start: { dateTime: timing.startIso, timeZone: cfg.automation.timezone || 'America/Sao_Paulo' },
        end: { dateTime: timing.endIso, timeZone: cfg.automation.timezone || 'America/Sao_Paulo' },
        attendees: nextAttendees.map((a) => ({ email: a.email, ...(a.displayName ? { displayName: a.displayName } : {}) })),
      };
      const qs = new URLSearchParams({
        conferenceDataVersion: '1',
        sendUpdates: nextAttendees.length > 0 ? 'all' : 'none',
      });
      const gRes = await googleFetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(cur.google_event_id)}?${qs.toString()}`,
        {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(gBody),
        }
      );
      if (gRes.ok && gRes.data) {
        nextEtag = gRes.data.etag || nextEtag;
        const returnedMeet = extractMeetLinkFromGoogleEvent(gRes.data);
        // Só altera se o Google efetivamente substituir o link
        if (returnedMeet && returnedMeet !== nextMeetUrl) {
          nextMeetUrl = returnedMeet;
          nextMeetStatus = 'created';
          linkChanged = true;
        }
      } else {
        googleSyncWarning = gRes.data?.error?.message || `Google Calendar retornou HTTP ${gRes.status} ao atualizar.`;
      }
    } catch (err) {
      googleSyncWarning = `Falha ao sincronizar atualização no Google Calendar: ${err.message}`;
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE meetings
     SET title = ?, scheduled_at = ?, end_at = ?, duration_minutes = ?, meet_url = ?, meet_status = ?,
         notes = ?, status = ?, agent_id = ?, deal_id = ?, attendees_json = ?, google_etag = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextTitle,
    timing.scheduledAt,
    timing.endAt,
    timing.durationMinutes,
    nextMeetUrl,
    nextMeetStatus,
    nextNotes,
    nextStatus,
    nextAgentId,
    nextDealId,
    JSON.stringify(nextAttendees),
    nextEtag,
    now,
    meetingId
  );

  const updated = hydrateMeeting(
    db
      .prepare(
        `SELECT m.*, c.name as contact_name, c.phone as contact_phone, a.name as agent_name
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN agents a ON a.id = m.agent_id
         WHERE m.id = ?`
      )
      .get(meetingId)
  );

  recordMeetingHistory(meetingId, rescheduled ? 'rescheduled' : nextStatus === 'done' ? 'done' : 'synced_to_google', {
    actor,
    summary: rescheduled
      ? `Reagendada de ${cur.scheduled_at} para ${timing.scheduledAt}${linkChanged ? ' (novo link Meet aplicado)' : ' (link Meet preservado)'}.`
      : `Compromisso atualizado (${nextStatus}).`,
    before: { scheduled_at: cur.scheduled_at, meet_url: cur.meet_url, status: cur.status },
    after: { scheduled_at: timing.scheduledAt, meet_url: nextMeetUrl, status: nextStatus, linkChanged },
  });

  if (rescheduled || linkChanged) {
    appendClientMeetingTimeline(
      cur.contact_id,
      `Reunião reagendada: ${nextTitle} para ${timing.scheduledAt.slice(8, 10)}/${timing.scheduledAt.slice(5, 7)} às ${timing.scheduledAt.slice(11, 16)}${
        linkChanged && nextMeetUrl ? ` · Novo Meet: ${nextMeetUrl}` : nextMeetUrl ? ` · Meet: ${nextMeetUrl}` : ''
      }`,
      { meetingId, kind: 'meeting_rescheduled', linkChanged, meetUrl: nextMeetUrl || null }
    );
  }

  let notification = { sent: false, reason: 'Sem alteração de horário.' };
  if ((rescheduled || linkChanged) && nextStatus === 'scheduled' && patch.send_notification !== false) {
    notification = await notifyContactAboutMeeting({ meeting: updated, contact, kind: 'rescheduled', linkChanged });
  }

  return { ok: true, meeting: updated, linkChanged, googleSyncWarning, notification };
}

export async function cancelMeeting(meetingId, { reason = '', actor = 'owner', sendNotification = true } = {}) {
  const cfg = loadRawConfig();
  if (actor === 'agent' && !cfg.automation.allowAgentsCancel) {
    const err = new Error('Cancelamento automático por agentes está desativado em Conexões → Agenda & Meet.');
    err.statusCode = 403;
    throw err;
  }

  const cur = db.prepare('SELECT * FROM meetings WHERE id = ?').get(meetingId);
  if (!cur) {
    const err = new Error('Reunião não encontrada.');
    err.statusCode = 404;
    throw err;
  }
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(cur.contact_id);

  let googleSyncWarning = null;
  if (cfg.connected && cur.google_event_id) {
    try {
      const token = await getValidAccessToken();
      const calId = encodeURIComponent(cur.google_calendar_id || cfg.selectedCalendarId || 'primary');
      const gRes = await googleFetch(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(cur.google_event_id)}?sendUpdates=all`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!gRes.ok && gRes.status !== 404 && gRes.status !== 410) {
        googleSyncWarning = gRes.data?.error?.message || `Google Calendar retornou HTTP ${gRes.status} ao cancelar.`;
      }
    } catch (err) {
      googleSyncWarning = `Falha ao remover evento no Google Calendar: ${err.message}`;
    }
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE meetings SET status = 'canceled', cancel_reason = ?, updated_at = ? WHERE id = ?").run(
    String(reason || ''),
    now,
    meetingId
  );

  const updated = hydrateMeeting(
    db
      .prepare(
        `SELECT m.*, c.name as contact_name, c.phone as contact_phone, a.name as agent_name
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN agents a ON a.id = m.agent_id
         WHERE m.id = ?`
      )
      .get(meetingId)
  );

  recordMeetingHistory(meetingId, 'canceled', {
    actor,
    summary: `Reunião cancelada${reason ? `: ${reason}` : ''}.`,
    before: { status: cur.status, scheduled_at: cur.scheduled_at },
    after: { status: 'canceled', reason },
  });

  appendClientMeetingTimeline(
    cur.contact_id,
    `Reunião cancelada: ${cur.title} (${cur.scheduled_at.slice(8, 10)}/${cur.scheduled_at.slice(5, 7)} às ${cur.scheduled_at.slice(11, 16)})${reason ? ` · Motivo: ${reason}` : ''}`,
    { meetingId, kind: 'meeting_canceled', reason }
  );

  const notification = sendNotification
    ? await notifyContactAboutMeeting({ meeting: updated, contact, kind: 'canceled', reason })
    : { sent: false, reason: 'Envio desmarcado.' };

  return { ok: true, meeting: updated, googleSyncWarning, notification };
}

// ============================================================================
// Sincronização Bidirecional (Google Calendar -> ZapFlow) com syncToken + Dedup
// ============================================================================

export async function syncFromGoogleCalendar({ fullResync = false } = {}) {
  const cfg = loadRawConfig();
  if (!cfg.connected) {
    return { ok: false, error: 'Google Calendar não conectado.' };
  }

  const token = await getValidAccessToken();
  const calId = encodeURIComponent(cfg.selectedCalendarId || 'primary');

  const runList = async (useSyncToken) => {
    const qs = new URLSearchParams({ singleEvents: 'true', maxResults: '250' });
    if (useSyncToken && cfg.syncToken) {
      qs.set('syncToken', cfg.syncToken);
    } else {
      const from = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
      const to = new Date(Date.now() + 90 * 86400 * 1000).toISOString();
      qs.set('timeMin', from);
      qs.set('timeMax', to);
      qs.set('showDeleted', 'true');
    }
    return await googleFetch(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  };

  let res = await runList(!fullResync && Boolean(cfg.syncToken));
  // 410 Gone: syncToken expirado -> faz ressincronização limpa
  if (res.status === 410) {
    res = await runList(false);
  }
  if (!res.ok) {
    const errMsg = res.data?.error?.message || `Erro HTTP ${res.status} na sincronização.`;
    saveRawConfig({ ...cfg, lastSyncError: errMsg });
    return { ok: false, error: errMsg };
  }

  const items = Array.isArray(res.data?.items) ? res.data.items : [];
  let created = 0;
  let updated = 0;
  let canceled = 0;
  let skipped = 0;

  const fallbackContact = db.prepare('SELECT id FROM contacts ORDER BY created_at ASC LIMIT 1').get();
  const now = new Date().toISOString();

  for (const ev of items) {
    if (!ev?.id) continue;
    const existing = db.prepare('SELECT * FROM meetings WHERE google_event_id = ?').get(ev.id);

    if (ev.status === 'cancelled') {
      if (existing && existing.status !== 'canceled') {
        db.prepare("UPDATE meetings SET status = 'canceled', cancel_reason = 'Cancelado no Google Calendar', updated_at = ? WHERE id = ?").run(
          now,
          existing.id
        );
        recordMeetingHistory(existing.id, 'synced_from_google', {
          actor: 'google_calendar',
          summary: 'Evento cancelado diretamente no Google Calendar.',
          before: { status: existing.status },
          after: { status: 'canceled' },
        });
        canceled += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    const startRaw = ev.start?.dateTime || (ev.start?.date ? `${ev.start.date}T09:00:00` : null);
    if (!startRaw) { skipped += 1; continue; }
    const endRaw = ev.end?.dateTime || null;
    const tz = configuredTimezone();
    const startMs = ev.start?.dateTime ? new Date(startRaw).getTime() : zonedWallTimeToMs(startRaw, tz);
    const endMs = endRaw ? new Date(endRaw).getTime() : startMs + 30 * 60 * 1000;
    const durMin = Math.max(15, Math.round((endMs - startMs) / 60000) || 30);
    const scheduledLocal = formatInZone(startMs, tz);
    const endLocal = formatInZone(endMs, tz);
    const meetLink = extractMeetLinkFromGoogleEvent(ev);
    const attendees = (ev.attendees || []).map((a) => ({ email: a.email, displayName: a.displayName || '', responseStatus: a.responseStatus || '' }));

    if (existing) {
      const changed =
        existing.title !== (ev.summary || existing.title) ||
        existing.scheduled_at !== scheduledLocal ||
        existing.meet_url !== (meetLink || existing.meet_url) ||
        existing.google_etag !== (ev.etag || existing.google_etag);

      if (!changed) {
        skipped += 1;
        continue;
      }

      const finalMeet = meetLink || existing.meet_url || '';
      const linkReplaced = Boolean(meetLink && existing.meet_url && meetLink !== existing.meet_url);

      db.prepare(
        `UPDATE meetings
         SET title = ?, scheduled_at = ?, end_at = ?, duration_minutes = ?, meet_url = ?, meet_status = ?,
             attendees_json = ?, google_etag = ?, google_html_link = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        ev.summary || existing.title,
        scheduledLocal,
        endLocal,
        durMin,
        finalMeet,
        finalMeet ? 'created' : existing.meet_status,
        JSON.stringify(attendees),
        ev.etag || existing.google_etag,
        ev.htmlLink || existing.google_html_link,
        now,
        existing.id
      );

      recordMeetingHistory(existing.id, linkReplaced ? 'meet_link_updated' : 'synced_from_google', {
        actor: 'google_calendar',
        summary: linkReplaced
          ? 'Alteração recebida do Google Calendar com novo link Google Meet.'
          : 'Alteração de data/título recebida do Google Calendar.',
        before: { scheduled_at: existing.scheduled_at, title: existing.title, meet_url: existing.meet_url },
        after: { scheduled_at: scheduledLocal, title: ev.summary || existing.title, meet_url: finalMeet },
      });

      // Se horário ou link mudou no Google Calendar, notifica cliente sem duplicar
      if (existing.scheduled_at !== scheduledLocal || linkReplaced) {
        const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(existing.contact_id);
        const refreshed = hydrateMeeting(db.prepare('SELECT * FROM meetings WHERE id = ?').get(existing.id));
        if (contact) {
          await notifyContactAboutMeeting({ meeting: refreshed, contact, kind: 'rescheduled', linkChanged: linkReplaced });
        }
      }
      updated += 1;
    } else {
      // Novo evento vindo do Google Calendar — associa ao contato por extendedProperties ou e-mail/fallback
      const linkedContactId = ev.extendedProperties?.private?.contactId || fallbackContact?.id || null;
      if (!linkedContactId) {
        skipped += 1;
        continue;
      }
      const id = uid('mtg');
      db.prepare(
        `INSERT INTO meetings (
          id, contact_id, title, scheduled_at, end_at, duration_minutes, meet_url, meet_status,
          notes, status, attendees_json, google_event_id, google_calendar_id, google_etag,
          google_html_link, source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, 'google', ?, ?)`
      ).run(
        id,
        linkedContactId,
        ev.summary || 'Compromisso Google Calendar',
        scheduledLocal,
        endLocal,
        durMin,
        meetLink,
        meetLink ? 'created' : 'none',
        ev.description || '',
        JSON.stringify(attendees),
        ev.id,
        cfg.selectedCalendarId || 'primary',
        ev.etag || null,
        ev.htmlLink || null,
        now,
        now
      );
      recordMeetingHistory(id, 'synced_from_google', {
        actor: 'google_calendar',
        summary: 'Evento importado do Google Calendar.',
        after: { google_event_id: ev.id, scheduled_at: scheduledLocal, meet_url: meetLink || null },
      });
      created += 1;
    }
  }

  saveRawConfig({
    ...cfg,
    syncToken: res.data?.nextSyncToken || cfg.syncToken,
    lastSyncAt: now,
    lastSyncError: null,
  });

  return {
    ok: true,
    syncedAt: now,
    created,
    updated,
    canceled,
    skipped,
    totalProcessed: items.length,
  };
}

// ============================================================================
// Registro das rotas Express do Google Calendar & Agenda
// ============================================================================

export function registerGoogleCalendarRoutes(app) {
  app.get('/api/integrations/google-calendar/status', (req, res) => {
    const origin = `${req.protocol}://${req.get('host')}`;
    res.json({ ok: true, ...getGoogleCalendarStatus(origin) });
  });

  app.post('/api/integrations/google-calendar/config', (req, res) => {
    try {
      const origin = `${req.protocol}://${req.get('host')}`;
      updateGoogleCalendarConfig(req.body || {});
      res.json({ ok: true, ...getGoogleCalendarStatus(origin) });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/integrations/google-calendar/auth-url', (req, res) => {
    try {
      const origin = `${req.protocol}://${req.get('host')}`;
      const out = buildGoogleOAuthUrl(origin, req.authType === 'session' ? req.authUser?.id || null : null);
      res.json({ ok: true, ...out });
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/integrations/google-calendar/callback', async (req, res) => {
    const origin = `${req.protocol}://${req.get('host')}`;
    if (req.query?.error) {
      return res.redirect(`/?tab=connections&group=agenda&gcal=error&reason=${encodeURIComponent(String(req.query.error))}`);
    }
    try {
      await completeGoogleOAuthCallback({
        code: String(req.query?.code || ''),
        state: String(req.query?.state || ''),
        origin,
        userId: getSessionUser(req)?.id || null,
      });
      return res.redirect('/?tab=connections&group=agenda&gcal=connected');
    } catch (err) {
      return res.redirect(`/?tab=connections&group=agenda&gcal=error&reason=${encodeURIComponent(err.message)}`);
    }
  });

  app.get('/api/integrations/google-calendar/calendars', async (_req, res) => {
    try {
      res.json(await listGoogleCalendars());
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message, calendars: [] });
    }
  });

  app.post('/api/integrations/google-calendar/select-calendar', (req, res) => {
    try {
      const status = selectGoogleCalendar(String(req.body?.calendarId || 'primary'));
      res.json({ ok: true, ...status });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/integrations/google-calendar/test', async (_req, res) => {
    res.json(await testGoogleCalendarConnection());
  });

  app.post('/api/integrations/google-calendar/sync', async (req, res) => {
    try {
      res.json(await syncFromGoogleCalendar({ fullResync: Boolean(req.body?.fullResync) }));
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/integrations/google-calendar/disconnect', async (_req, res) => {
    const status = await disconnectGoogleCalendar();
    res.json({ ok: true, ...status });
  });

  // --- Rotas completas da Agenda ---
  app.get('/api/meetings', (req, res) => {
    const items = listMeetingsDetailed({
      contactId: req.query?.contactId ? String(req.query.contactId) : null,
      status: req.query?.status ? String(req.query.status) : null,
      from: req.query?.from ? String(req.query.from) : null,
      to: req.query?.to ? String(req.query.to) : null,
    });
    res.json({ ok: true, meetings: items });
  });

  app.get('/api/meetings/availability', async (req, res) => {
    try {
      const out = await getAvailability({
        date: req.query?.date ? String(req.query.date) : undefined,
        durationMinutes: Number(req.query?.duration || 30),
        actor: req.query?.actor === 'agent' ? 'agent' : 'owner',
      });
      res.json(out);
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/meetings/:id/history', (req, res) => {
    res.json({ ok: true, history: listMeetingHistory(req.params.id) });
  });

  app.post('/api/meetings', async (req, res) => {
    try {
      const actor = req.body?.actor === 'agent' ? 'agent' : 'owner';
      const out = await createMeeting(req.body || {}, { actor });
      res.status(201).json(out);
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message, conflicts: err.conflicts || undefined });
    }
  });

  app.patch('/api/meetings/:id', async (req, res) => {
    try {
      const actor = req.body?.actor === 'agent' ? 'agent' : 'owner';
      const out = await updateMeeting(req.params.id, req.body || {}, { actor });
      res.json(out);
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message, conflicts: err.conflicts || undefined });
    }
  });

  app.post('/api/meetings/:id/cancel', async (req, res) => {
    try {
      const actor = req.body?.actor === 'agent' ? 'agent' : 'owner';
      const out = await cancelMeeting(req.params.id, {
        reason: String(req.body?.reason || ''),
        actor,
        sendNotification: req.body?.send_notification !== false,
      });
      res.json(out);
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/meetings/:id', async (req, res) => {
    try {
      const out = await cancelMeeting(req.params.id, { reason: String(req.body?.reason || 'Cancelado pelo usuário') });
      res.json(out);
    } catch (err) {
      res.status(err.statusCode || 400).json({ ok: false, error: err.message });
    }
  });
}
