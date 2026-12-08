/**
 * Embeddings locais sem BYOK — hashing de n-gramas (384 dims).
 * Bom o bastante pra rank de tools + retrieve; sem download de modelo.
 */
import crypto from 'node:crypto';
import { db, uid } from '../db.mjs';
import { listLearnings } from './memory.mjs';

export const LOCAL_EMBED_MODEL = 'local-hash-ngram-v1';
export const LOCAL_EMBED_DIMS = 384;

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
`);

function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashToIndex(token) {
  const h = crypto.createHash('sha256').update(token).digest();
  return h.readUInt32BE(0) % LOCAL_EMBED_DIMS;
}

/** Vetor denso normalizado a partir de char 3-gramas + tokens. */
export function embedTextLocal(text) {
  const raw = fold(text);
  const vec = new Float32Array(LOCAL_EMBED_DIMS);
  if (!raw) return Array.from(vec);

  const tokens = raw.split(' ').filter(Boolean);
  for (const t of tokens) {
    vec[hashToIndex(`w:${t}`)] += 1;
    if (t.length >= 3) {
      for (let i = 0; i <= t.length - 3; i++) {
        vec[hashToIndex(`g:${t.slice(i, i + 3)}`)] += 0.5;
      }
    }
  }
  // bigramas de palavra
  for (let i = 0; i < tokens.length - 1; i++) {
    vec[hashToIndex(`b:${tokens[i]}_${tokens[i + 1]}`)] += 1.2;
  }

  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const out = new Array(LOCAL_EMBED_DIMS);
  for (let i = 0; i < vec.length; i++) out[i] = vec[i] / norm;
  return out;
}

export function cosine(a, b) {
  if (!a?.length || !b?.length || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

export function upsertLocalEmbedding(scope, refId, text) {
  return upsertLocalEmbeddingDireto(scope, refId, text);
}

function upsertLocalEmbeddingDireto(scope, refId, text) {
  const body = String(text || '').slice(0, 4000);
  if (!body.trim()) return { ok: false };
  const vector = embedTextLocal(body);
  const now = new Date().toISOString();
  const textHash = crypto.createHash('sha1').update(body).digest('hex').slice(0, 16);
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
    uid('emb'),
    scope,
    refId,
    textHash,
    LOCAL_EMBED_MODEL,
    LOCAL_EMBED_DIMS,
    JSON.stringify(vector),
    now
  );
  return { ok: true };
}

export function localVectorSearch(question, { limit = 12, scopes = null } = {}) {
  const qv = embedTextLocal(question);
  let rows = db
    .prepare(
      `SELECT scope, ref_id, vector_json, model FROM consult_embeddings WHERE model = ? OR model = '' OR model LIKE 'local%'`
    )
    .all(LOCAL_EMBED_MODEL);
  // também pega embeddings antigos de API se existirem (dims podem diferir → skip)
  if (scopes?.length) {
    const set = new Set(scopes);
    rows = rows.filter((r) => set.has(r.scope));
  }
  const scored = [];
  for (const r of rows) {
    let v;
    try {
      v = JSON.parse(r.vector_json);
    } catch {
      continue;
    }
    if (!Array.isArray(v) || v.length !== qv.length) continue;
    scored.push({
      scope: r.scope,
      refId: r.ref_id,
      score: cosine(qv, v),
      via: 'local_vector',
      model: r.model,
    });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Reindexa CRM + knowledge + learnings com embed local. */
export function reindexLocalEmbeddings() {
  // Só recalcula o que mudou (o hash do texto bate = pula) e grava tudo numa transação.
  const ja = new Map(db.prepare('SELECT scope, ref_id, text_hash FROM consult_embeddings').all().map((r) => [`${r.scope}\u0000${r.ref_id}`, r.text_hash]));
  const upsertLocalEmbedding = (scope, refId, text) => {
    const body = String(text || '').slice(0, 4000);
    if (!body.trim()) return;
    const h = crypto.createHash('sha1').update(body).digest('hex').slice(0, 16);
    if (ja.get(`${scope}\u0000${refId}`) === h) return;
    upsertLocalEmbeddingDireto(scope, refId, body);
  };
  // Se já houver uma transação aberta (chamada de dentro de outra), roda dentro dela.
  let abriu = false;
  try {
    db.exec('BEGIN');
    abriu = true;
  } catch {
    /* já em transação */
  }
  try {
    const r = reindexEmbeddingsDentro(upsertLocalEmbedding);
    if (abriu) db.exec('COMMIT');
    return r;
  } catch (err) {
    if (abriu) db.exec('ROLLBACK');
    throw err;
  }
}

function reindexEmbeddingsDentro(upsertLocalEmbedding) {
  let n = 0;
  const contacts = db
    .prepare('SELECT id, name, notes, email, city, stage, origin_campaign FROM contacts')
    .all();
  for (const c of contacts) {
    upsertLocalEmbedding(
      'contact',
      c.id,
      [c.name, c.notes, c.email, c.city, c.stage, c.origin_campaign].filter(Boolean).join(' · ')
    );
    n++;
  }
  const messages = db
    .prepare('SELECT id, contact_id, body, sender FROM messages ORDER BY created_at DESC LIMIT 5000')
    .all();
  for (const m of messages) {
    upsertLocalEmbedding('message', m.id, `${m.sender} ${m.body}`);
    n++;
  }
  const knowledge = db.prepare('SELECT id, name, blurb, site FROM consult_knowledge').all();
  for (const k of knowledge) {
    upsertLocalEmbedding('knowledge', k.id, [k.name, k.blurb, k.site].filter(Boolean).join(' · '));
    n++;
  }
  for (const L of listLearnings({ limit: 500 })) {
    upsertLocalEmbedding('learning', L.id, `${L.title} ${L.body} ${L.subject}`);
    n++;
  }
  return { ok: true, indexed: n, model: LOCAL_EMBED_MODEL };
}

/** Rank tools por similaridade pergunta × descrição. */
export function rankToolsByQuery(question, toolDefs, limit = 6) {
  const qv = embedTextLocal(question);
  return toolDefs
    .map((t) => ({
      ...t,
      score: cosine(qv, embedTextLocal(`${t.name} ${t.description}`)),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
