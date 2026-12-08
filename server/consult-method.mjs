/**
 * MÉTODO DA CONSULTA (o que uma IA de operação faz)
 *
 * 1. ENTENDER   — tipar, corrigir typo, extrair assunto
 * 2. LEMBRAR    — conhecimento salvo + CRM + marcas locais
 * 3. ROTEAR     — atalho duro (CNPJ/CEP/processo/câmbio) ou who_is/site
 * 4. BUSCAR     — camadas: local → wiki → DNS/site → GitHub → web curta
 * 5. MONTAR     — board só com entidade; senão texto curto
 * 6. AGIR       — lead / esteira / copiar / abrir ficha
 * 7. FALHAR BEM — se zero achado: frase zoada + “formule melhor, chefe”
 * 8. APRENDER   — pessoa pode SALVAR o que a busca achou (persistente)
 */

import { db, uid, aoAbrirUnidade } from './db.mjs';

export const CONSULT_METHOD = {
  version: 1,
  name: 'Consulta · método operacional',
  steps: [
    { id: 'entender', label: 'Entender', do: 'Corrige typo, extrai assunto, decide intent.' },
    { id: 'lembrar', label: 'Lembrar', do: 'Olha conhecimento salvo, CRM e marcas locais.' },
    { id: 'rotear', label: 'Rotear', do: 'Atalho duro (CNPJ/CEP/processo) ou who_is/site.' },
    { id: 'buscar', label: 'Buscar', do: 'Camadas: local → wiki → DNS/site → GitHub → web.' },
    { id: 'montar', label: 'Montar', do: 'Board com entidade; senão resposta curta.' },
    { id: 'agir', label: 'Agir', do: 'Lead, esteira, copiar, abrir ficha.' },
    { id: 'falhar', label: 'Falhar bem', do: 'Zero achado → frase zoada + reformula.' },
    { id: 'aprender', label: 'Aprender', do: 'Usuário salva o que a busca descobriu.' },
  ],
};

const MISS_LINES = [
  'Lá ele. Não achei isso.',
  'Chefe… isso aí não pingou em lugar nenhum.',
  'Zero. Formule melhor essa pergunta ae.',
  'Não encontrei. Joga de novo com CNPJ, domínio ou nome mais seco.',
  'Caiu no vazio. Reformula pra mim.',
  'Não rolou. Me dá um gancho: site, CNPJ, processo…',
  'Busquei e deu mole. Tenta outra formulação.',
  'Oxe, não achei ficha. Manda o domínio ou o CNPJ.',
];

const MISS_NUDGES = [
  'Ex: `quem é a Korely` · `domínio notholy.com` · `CNPJ 00.000.000/0001-91`.',
  'Nome sozinho às vezes não basta. Site ou CNPJ fecha.',
  'Pergunta torta eu engulo; pergunta vazia eu devolvo.',
];

function fold(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function ensureKnowledgeTable() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS consult_knowledge (
      id TEXT PRIMARY KEY,
      key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      blurb TEXT NOT NULL DEFAULT '',
      site TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      payload_json TEXT NOT NULL DEFAULT '{}',
      hits INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

aoAbrirUnidade(ensureKnowledgeTable);

export function knowledgeKey(name) {
  return fold(name).replace(/[^a-z0-9]+/g, '').slice(0, 64);
}

export function getKnowledge(nameOrKey) {
  const key = knowledgeKey(nameOrKey);
  if (!key) return null;
  const row = db.prepare('SELECT * FROM consult_knowledge WHERE key = ?').get(key);
  if (!row) return null;
  let tags = [];
  let payload = {};
  try {
    tags = JSON.parse(row.tags_json || '[]');
  } catch {}
  try {
    payload = JSON.parse(row.payload_json || '{}');
  } catch {}
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    blurb: row.blurb,
    site: row.site,
    tags,
    payload,
    hits: row.hits,
    updatedAt: row.updated_at,
  };
}

export function listKnowledge(limit = 40) {
  return db
    .prepare(
      'SELECT id, key, name, blurb, site, tags_json, hits, updated_at FROM consult_knowledge ORDER BY updated_at DESC LIMIT ?'
    )
    .all(limit)
    .map((row) => {
      let tags = [];
      try {
        tags = JSON.parse(row.tags_json || '[]');
      } catch {}
      return {
        id: row.id,
        key: row.key,
        name: row.name,
        blurb: row.blurb,
        site: row.site,
        tags,
        hits: row.hits,
        updatedAt: row.updated_at,
      };
    });
}

export function saveKnowledge({ name, blurb = '', site = '', tags = [], payload = {} }) {
  const key = knowledgeKey(name);
  if (!key || !String(name || '').trim()) {
    return { ok: false, error: 'Falta o nome pra salvar.' };
  }
  const now = new Date().toISOString();
  const existing = db.prepare('SELECT id, hits FROM consult_knowledge WHERE key = ?').get(key);
  if (existing) {
    db.prepare(
      `UPDATE consult_knowledge
       SET name = ?, blurb = ?, site = ?, tags_json = ?, payload_json = ?, hits = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      String(name).trim(),
      String(blurb || ''),
      String(site || ''),
      JSON.stringify(tags || []),
      JSON.stringify(payload || {}),
      Number(existing.hits || 0) + 1,
      now,
      existing.id
    );
    return { ok: true, id: existing.id, key, updated: true };
  }
  const id = uid('know');
  db.prepare(
    `INSERT INTO consult_knowledge
      (id, key, name, blurb, site, tags_json, payload_json, hits, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    key,
    String(name).trim(),
    String(blurb || ''),
    String(site || ''),
    JSON.stringify(tags || []),
    JSON.stringify(payload || {}),
    now,
    now
  );
  return { ok: true, id, key, created: true };
}

export function bumpKnowledgeHit(nameOrKey) {
  const key = knowledgeKey(nameOrKey);
  if (!key) return;
  db.prepare(
    'UPDATE consult_knowledge SET hits = hits + 1, updated_at = ? WHERE key = ?'
  ).run(new Date().toISOString(), key);
}

export function deleteKnowledge(idOrKey) {
  const byId = db.prepare('DELETE FROM consult_knowledge WHERE id = ?').run(idOrKey);
  if (byId.changes) return { ok: true };
  const key = knowledgeKey(idOrKey);
  const byKey = db.prepare('DELETE FROM consult_knowledge WHERE key = ?').run(key);
  return { ok: byKey.changes > 0 };
}

/** Frase zoada + pedido de reformular — método passo 7 */
export function missAnswer(subject = '', { tried = [] } = {}) {
  const who = subject ? `**${subject}**` : 'isso';
  return {
    ok: true,
    title: 'Não achei',
    answer: [pick(MISS_LINES), `Sobre ${who}.`, tried.length ? `Tentei: ${tried.join(' · ')}.` : null, pick(MISS_NUDGES)]
      .filter(Boolean)
      .join('\n'),
    intent: 'miss',
    suggestions: subject
      ? [`domínio ${knowledgeKey(subject) || 'empresa'}.com`, `CNPJ de ${subject}`, 'ajuda']
      : ['ajuda'],
    followUps: subject ? [`domínio ${knowledgeKey(subject)}.com`, 'Formule com CNPJ'] : ['ajuda'],
    methodStep: 'falhar',
  };
}

/** Soft refuse com o mesmo espírito do método (sem dump de API) */
export function methodRefuse(question, { corrected, from, nudge } = {}) {
  return {
    ok: true,
    title: 'Lá ele',
    answer: [
      pick(MISS_LINES),
      corrected && from ? `Li como: ${question}` : null,
      nudge || pick(MISS_NUDGES),
    ]
      .filter(Boolean)
      .join('\n'),
    intent: 'soft_refuse',
    suggestions: [],
    methodStep: 'falhar',
  };
}

export function attachMethodMeta(payload, step) {
  if (!payload || typeof payload !== 'object') return payload;
  const intent = String(payload.intent || '');
  // Só salva quando a busca ACHOU de verdade — nunca em miss/refuse/lero
  const canSave =
    payload.canSaveKnowledge === true &&
    payload.ok !== false &&
    !/^(miss|soft_refuse|refuse|chat_react|help)$/.test(intent);
  return {
    ...payload,
    method: CONSULT_METHOD.name,
    methodStep: step || payload.methodStep || null,
    canSaveKnowledge: canSave,
    // não vaza draft em falha
    knowledgeDraft: canSave ? payload.knowledgeDraft : undefined,
  };
}
