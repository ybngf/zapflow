/**
 * Histórico da Consulta — recentes, salvos e arquivados no SQLite.
 * Cada consulta é de quem fez (user_id): ninguém vê, abre ou apaga a de outra pessoa.
 * As antigas, de antes de existir dono (user_id vazio), ficam só com o dono da rede.
 * `quem` = { id, legado }: o id de quem pede e se ele também enxerga as antigas sem dono.
 */
import { db, uid, aoAbrirUnidade } from './db.mjs';

export function ensureConsultHistoryTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consult_chats (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Nova consulta',
      preview TEXT NOT NULL DEFAULT '',
      saved INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      turns_json TEXT NOT NULL DEFAULT '[]',
      focus_json TEXT NOT NULL DEFAULT 'null',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const cols = db.prepare('PRAGMA table_info(consult_chats)').all().map((c) => c.name);
  if (!cols.includes('archived')) {
    db.exec('ALTER TABLE consult_chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.includes('user_id')) {
    db.exec('ALTER TABLE consult_chats ADD COLUMN user_id TEXT');
  }
}

// Sem pessoa (chamada interna, integração): mexe só nas consultas sem dono.
const SEM_QUEM = { id: '', legado: true };
/** Filtro SQL "é desta pessoa" (e as antigas sem dono, para quem enxerga o legado). */
function minha(quem = SEM_QUEM) {
  return { sql: '(user_id = ? OR (? = 1 AND user_id IS NULL))', args: [String(quem.id || ''), quem.legado ? 1 : 0] };
}

aoAbrirUnidade(ensureConsultHistoryTable);

function rowToChat(row) {
  if (!row) return null;
  let turns = [];
  let focus = null;
  try {
    turns = JSON.parse(row.turns_json || '[]');
  } catch {}
  try {
    focus = JSON.parse(row.focus_json || 'null');
  } catch {}
  return {
    id: row.id,
    title: row.title,
    preview: row.preview,
    saved: Boolean(row.saved),
    archived: Boolean(row.archived),
    turns,
    focus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listConsultChats(limit = 20, { archived = false } = {}, quem = SEM_QUEM) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const m = minha(quem);
  const whereArchived =
    archived === 'all' ? `WHERE ${m.sql}` : archived ? `WHERE ${m.sql} AND COALESCE(archived, 0) = 1` : `WHERE ${m.sql} AND COALESCE(archived, 0) = 0`;
  const rows = db
    .prepare(
      `SELECT id, title, preview, saved, COALESCE(archived, 0) AS archived, created_at, updated_at
       FROM consult_chats
       ${whereArchived}
       ORDER BY saved DESC, updated_at DESC
       LIMIT ?`
    )
    .all(...m.args, safeLimit);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    preview: r.preview,
    saved: Boolean(r.saved),
    archived: Boolean(r.archived),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getConsultChatsCounts(quem = SEM_QUEM) {
  const m = minha(quem);
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN COALESCE(archived, 0) = 0 THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN COALESCE(archived, 0) = 1 THEN 1 ELSE 0 END) AS archived
       FROM consult_chats WHERE ${m.sql}`
    )
    .get(...m.args);
  return {
    active: Number(row?.active || 0),
    archived: Number(row?.archived || 0),
  };
}

export function getConsultChat(id, quem = SEM_QUEM) {
  const m = minha(quem);
  const row = db.prepare(`SELECT * FROM consult_chats WHERE id = ? AND ${m.sql}`).get(id, ...m.args);
  return rowToChat(row);
}

function cleanText(raw) {
  return String(raw || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleFromTurns(turns) {
  const firstUser = (turns || []).find((t) => t.role === 'user');
  const t = cleanText(firstUser?.text || 'Nova consulta');
  return t.slice(0, 72) || 'Nova consulta';
}

function previewFromTurns(turns) {
  const last = [...(turns || [])].reverse().find((t) => t.role === 'assistant' || t.role === 'user');
  const t = cleanText(last?.text || last?.title || '');
  return t.slice(0, 100);
}

/** Mantém no máximo 20 recentes não-salvos e não-arquivados; salvos e arquivados ficam. */
function pruneUnsaved(keepId, quem = SEM_QUEM) {
  const m = minha(quem);
  const unsaved = db
    .prepare(
      `SELECT id FROM consult_chats
       WHERE saved = 0 AND COALESCE(archived, 0) = 0 AND id != ? AND ${m.sql}
       ORDER BY updated_at DESC`
    )
    .all(keepId || '', ...m.args);
  const drop = unsaved.slice(19);
  for (const row of drop) {
    db.prepare('DELETE FROM consult_chats WHERE id = ? AND saved = 0 AND COALESCE(archived, 0) = 0').run(row.id);
  }
}

export function upsertConsultChat({ id, turns, focus, saved }, quem = SEM_QUEM) {
  const now = new Date().toISOString();
  const list = Array.isArray(turns) ? turns : [];
  const title = titleFromTurns(list);
  const preview = previewFromTurns(list);
  const turnsJson = JSON.stringify(list);
  const focusJson = JSON.stringify(focus || null);

  if (id) {
    const existing = db.prepare('SELECT id, saved, user_id, COALESCE(archived, 0) AS archived FROM consult_chats WHERE id = ?').get(id);
    // Id de consulta de outra pessoa: não mexe na dela, abre uma nova.
    const deOutro = existing && !(existing.user_id === String(quem.id || '') || (quem.legado && existing.user_id == null));
    if (deOutro) id = null;
    else if (existing) {
      const nextSaved = saved === true ? 1 : saved === false ? 0 : existing.saved;
      db.prepare(
        `UPDATE consult_chats
         SET title = ?, preview = ?, turns_json = ?, focus_json = ?, saved = ?, updated_at = ?
         WHERE id = ?`
      ).run(title, preview, turnsJson, focusJson, nextSaved, now, id);
      pruneUnsaved(id, quem);
      return { ok: true, id, saved: Boolean(nextSaved), archived: Boolean(existing.archived) };
    }
  }

  const newId = id || uid('cchat');
  db.prepare(
    `INSERT INTO consult_chats
      (id, title, preview, saved, archived, turns_json, focus_json, created_at, updated_at, user_id)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
  ).run(newId, title, preview, saved ? 1 : 0, turnsJson, focusJson, now, now, quem.id ? String(quem.id) : null);
  pruneUnsaved(newId, quem);
  return { ok: true, id: newId, saved: Boolean(saved), archived: false };
}

export function pinConsultChat(id, quem = SEM_QUEM) {
  const m = minha(quem);
  const row = db.prepare(`SELECT id FROM consult_chats WHERE id = ? AND ${m.sql}`).get(id, ...m.args);
  if (!row) return { ok: false, error: 'Consulta não encontrada.' };
  db.prepare('UPDATE consult_chats SET saved = 1, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    id
  );
  return { ok: true, id, saved: true };
}

export function archiveConsultChat(id, archived = true, quem = SEM_QUEM) {
  const m = minha(quem);
  const row = db.prepare(`SELECT id FROM consult_chats WHERE id = ? AND ${m.sql}`).get(id, ...m.args);
  if (!row) return { ok: false, error: 'Consulta não encontrada.' };
  const flag = archived ? 1 : 0;
  db.prepare('UPDATE consult_chats SET archived = ?, updated_at = ? WHERE id = ?').run(
    flag,
    new Date().toISOString(),
    id
  );
  return { ok: true, id, archived: Boolean(flag) };
}

export function deleteConsultChat(id, quem = SEM_QUEM) {
  const m = minha(quem);
  const r = db.prepare(`DELETE FROM consult_chats WHERE id = ? AND ${m.sql}`).run(id, ...m.args);
  return { ok: r.changes > 0, id };
}
