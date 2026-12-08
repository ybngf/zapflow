/**
 * Hybrid Search — FTS5 + embeddings locais (sempre) + API embed se BYOK.
 */
import { db, getSetting, uid, naUnidade, unidadeAtualId } from '../db.mjs';
import { listLearnings } from './memory.mjs';
import {
  localVectorSearch,
  reindexLocalEmbeddings,
  upsertLocalEmbedding,
} from './embeddings-local.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS consult_embeddings (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    text_hash TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    dims INTEGER NOT NULL DEFAULT 0,
    vector_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(scope, ref_id)
  );
  CREATE INDEX IF NOT EXISTS idx_embeddings_scope ON consult_embeddings(scope);
`);

try {
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS consult_fts USING fts5(
      scope,
      ref_id,
      title,
      body,
      tokenize = 'unicode61'
    );
  `);
} catch (err) {
  console.warn('[intel/search] FTS5 indisponível:', err.message);
}

function fold(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function hasFts() {
  try {
    db.prepare('SELECT 1 FROM consult_fts LIMIT 1').get();
    return true;
  } catch {
    return false;
  }
}

function upsertFts({ scope, refId, title, body }) {
  if (!hasFts()) return;
  db.prepare('DELETE FROM consult_fts WHERE scope = ? AND ref_id = ?').run(scope, refId);
  db.prepare(
    `INSERT INTO consult_fts (scope, ref_id, title, body) VALUES (?, ?, ?, ?)`
  ).run(scope, refId, title || '', body || '');
}

/** Reindexa CRM + knowledge + learnings no FTS.
 *  Numa transação só e sem o DELETE por linha: em FTS5 o `WHERE ref_id = ?` varre a tabela
 *  inteira, então apagar linha a linha deixava o reindex quadrático (10 mil clientes = 72 s). */
export function reindexConsultFts() {
  if (!hasFts()) return { ok: false, error: 'FTS5 indisponível neste SQLite' };
  const inserir = db.prepare('INSERT INTO consult_fts (scope, ref_id, title, body) VALUES (?, ?, ?, ?)');
  const upsertFts = ({ scope, refId, title, body }) => inserir.run(scope, refId, title || '', body || '');
  // Se já houver uma transação aberta (chamada de dentro de outra), roda dentro dela.
  let abriu = false;
  try {
    db.exec('BEGIN');
    abriu = true;
  } catch {
    /* já em transação */
  }
  try {
    db.exec('DELETE FROM consult_fts');
    const r = reindexDentro(upsertFts);
    if (abriu) db.exec('COMMIT');
    return r;
  } catch (err) {
    if (abriu) db.exec('ROLLBACK');
    throw err;
  }
}

function reindexDentro(upsertFts) {
  let n = 0;

  const contacts = db.prepare('SELECT id, name, notes, email, city, stage, origin_campaign FROM contacts').all();
  for (const c of contacts) {
    upsertFts({
      scope: 'contact',
      refId: c.id,
      title: c.name,
      body: [c.notes, c.email, c.city, c.stage, c.origin_campaign].filter(Boolean).join(' · '),
    });
    n++;
  }

  const messages = db
    .prepare('SELECT id, contact_id, body, sender FROM messages ORDER BY created_at DESC LIMIT 5000')
    .all();
  for (const m of messages) {
    upsertFts({
      scope: 'message',
      refId: m.id,
      title: `${m.sender} ${m.contact_id}`,
      body: m.body,
    });
    n++;
  }

  const knowledge = db.prepare('SELECT id, name, blurb, site, tags_json FROM consult_knowledge').all();
  for (const k of knowledge) {
    upsertFts({
      scope: 'knowledge',
      refId: k.id,
      title: k.name,
      body: [k.blurb, k.site, k.tags_json].filter(Boolean).join(' · '),
    });
    n++;
  }

  for (const L of listLearnings({ limit: 500 })) {
    upsertFts({
      scope: 'learning',
      refId: L.id,
      title: L.title,
      body: [L.body, L.subject].filter(Boolean).join(' · '),
    });
    n++;
  }

  return { ok: true, indexed: n };
}

function ftsQuery(raw) {
  const tokens = fold(raw)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (!tokens.length) return '';
  return tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' OR ');
}

export function lexicalSearch(question, { limit = 20, scopes = null } = {}) {
  const q = String(question || '').trim();
  if (!q) return [];

  if (hasFts()) {
    const match = ftsQuery(q);
    if (match) {
      try {
        let sql = `SELECT scope, ref_id AS refId, title, body, bm25(consult_fts) AS score
                   FROM consult_fts WHERE consult_fts MATCH ?`;
        const params = [match];
        if (scopes?.length) {
          sql += ` AND scope IN (${scopes.map(() => '?').join(',')})`;
          params.push(...scopes);
        }
        sql += ' ORDER BY score LIMIT ?';
        params.push(limit);
        return db.prepare(sql).all(...params).map((r) => ({
          ...r,
          score: -Number(r.score) || 0,
          via: 'fts',
        }));
      } catch {
        /* cai no LIKE */
      }
    }
  }

  const like = `%${q.slice(0, 60)}%`;
  const out = [];
  const contacts = db
    .prepare(
      `SELECT id, name, notes FROM contacts
       WHERE name LIKE ? COLLATE NOCASE OR notes LIKE ? COLLATE NOCASE LIMIT ?`
    )
    .all(like, like, limit);
  for (const c of contacts) {
    out.push({ scope: 'contact', refId: c.id, title: c.name, body: c.notes || '', score: 1, via: 'like' });
  }
  return out.slice(0, limit);
}

function cosine(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

async function embedTexts(texts) {
  const cfg = getSetting('ai_config', {});
  const apiKey = (cfg.apiKey || '').trim();
  const provider = cfg.provider || 'openai';
  if (!apiKey || provider === 'ollama') return { ok: false, noKey: true, vectors: [] };

  // OpenAI-compatible embeddings; outros providers sem endpoint = skip
  const endpoint =
    (cfg.embedUrl || '').trim() ||
    (provider === 'openrouter'
      ? 'https://openrouter.ai/api/v1/embeddings'
      : 'https://api.openai.com/v1/embeddings');
  const model = (cfg.embedModel || '').trim() || 'text-embedding-3-small';

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, input: texts }),
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data?.error?.message || `HTTP ${res.status}`, vectors: [] };
    const vectors = (data.data || []).map((d) => d.embedding);
    return { ok: true, model, vectors };
  } catch (err) {
    return { ok: false, error: err.message, vectors: [] };
  }
}

export async function upsertEmbedding({ scope, refId, text }) {
  const body = String(text || '').slice(0, 4000);
  if (!body.trim()) return { ok: false };
  const emb = await embedTexts([body]);
  if (!emb.ok || !emb.vectors?.[0]) return emb;
  const vector = emb.vectors[0];
  const now = new Date().toISOString();
  const id = uid('emb');
  db.prepare(
    `INSERT INTO consult_embeddings (id, scope, ref_id, text_hash, model, dims, vector_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(scope, ref_id) DO UPDATE SET
       text_hash = excluded.text_hash,
       model = excluded.model,
       dims = excluded.dims,
       vector_json = excluded.vector_json,
       updated_at = excluded.updated_at`
  ).run(
    id,
    scope,
    refId,
    String(body.length),
    emb.model || '',
    vector.length,
    JSON.stringify(vector),
    now
  );
  return { ok: true };
}

export async function vectorSearch(question, { limit = 12 } = {}) {
  const emb = await embedTexts([String(question || '').slice(0, 2000)]);
  if (!emb.ok || !emb.vectors?.[0]) return { ok: false, hits: [], reason: emb.noKey ? 'no_key' : emb.error };
  const qv = emb.vectors[0];
  const rows = db.prepare('SELECT scope, ref_id, vector_json, model FROM consult_embeddings').all();
  const scored = rows
    .map((r) => {
      let v;
      try {
        v = JSON.parse(r.vector_json);
      } catch {
        return null;
      }
      return { scope: r.scope, refId: r.ref_id, score: cosine(qv, v), via: 'vector', model: r.model };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return { ok: true, hits: scored };
}

/** Busca híbrida: FTS + vetor local (sem BYOK) + API embed se houver chave. */
export async function hybridSearch(question, opts = {}) {
  const lexical = lexicalSearch(question, opts);
  const local = localVectorSearch(question, {
    limit: opts.limit || 12,
    scopes: opts.scopes || null,
  });
  const apiVec = await vectorSearch(question, { limit: opts.limit || 12 });
  const map = new Map();
  for (const h of lexical) {
    const key = `${h.scope}:${h.refId}`;
    map.set(key, { ...h, score: (h.score || 0) + 1 });
  }
  for (const h of local) {
    const key = `${h.scope}:${h.refId}`;
    const prev = map.get(key);
    if (prev) map.set(key, { ...prev, score: prev.score + h.score * 3, via: 'hybrid' });
    else map.set(key, { ...h, title: '', body: '', via: 'local_vector' });
  }
  for (const h of apiVec.hits || []) {
    const key = `${h.scope}:${h.refId}`;
    const prev = map.get(key);
    if (prev) map.set(key, { ...prev, score: prev.score + h.score * 2, via: 'hybrid' });
    else map.set(key, { ...h, title: '', body: '', via: 'vector' });
  }
  const merged = [...map.values()]
    .map((h) => ({
      ...h,
      // Hash local ≠ embedding neural — rotular a fonte
      embedKind:
        h.via === 'vector' || (h.via === 'hybrid' && apiVec.ok)
          ? 'neural'
          : h.via === 'local_vector' || h.via === 'hybrid'
            ? 'local_hash'
            : h.via === 'fts' || h.via === 'like'
              ? 'lexical'
              : 'unknown',
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, opts.limit || 20);
  return {
    ok: true,
    hits: merged,
    vector: local.length > 0 || Boolean(apiVec.ok),
    localVector: local.length > 0,
    apiVector: Boolean(apiVec.ok),
    neuralEmbeddings: Boolean(apiVec.ok),
    localHashEmbeddings: local.length > 0,
    fts: hasFts(),
    sourcesUsed: [
      hasFts() || lexical.length ? 'fts_or_like' : null,
      local.length ? 'local_hash' : null,
      apiVec.ok ? 'neural' : null,
    ].filter(Boolean),
  };
}

export function reindexAllSearch() {
  const fts = reindexConsultFts();
  const emb = reindexLocalEmbeddings();
  return { ok: true, fts, emb };
}

export { upsertLocalEmbedding, reindexLocalEmbeddings };

// Indexa na carga, mas depois que o servidor já está de pé (com base grande isto leva uns
// segundos e não pode segurar a porta fechada).
function indexarNaCarga() {
  try {
    reindexConsultFts();
    reindexLocalEmbeddings();
  } catch {
    /* ignore */
  }
}
if (process.env.NODE_ENV === 'test') indexarNaCarga();
// Depois da subida o banco exige unidade: a indexação da carga é da unidade principal.
else setTimeout(() => naUnidade(unidadeAtualId(), indexarNaCarga), 1500).unref?.();
