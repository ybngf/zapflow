// Rastro: o que gerou o quê (elos) e tudo o que aconteceu (eventos).
//
// Regra de ouro da V2: nada existe solto. Quando um registro gera outro
// (proposta → contrato → parcelas…), fica um elo. Quando algo importante
// acontece, fica um evento na linha do tempo do cliente: quem, quando, o quê,
// antes, depois e por quê.
//
// - Eventos só são acrescentados: não existe rota para editar nem apagar.
// - Elos são únicos por (origem, destino, relação): gravar de novo não duplica.
// - Tudo fica no banco da unidade, como o resto dos dados do cliente.
import { db, uid } from './db.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS elos (
    id TEXT PRIMARY KEY,
    origem_tipo TEXT NOT NULL,
    origem_id TEXT NOT NULL,
    destino_tipo TEXT NOT NULL,
    destino_id TEXT NOT NULL,
    relacao TEXT NOT NULL,
    autor_id TEXT,
    autor_nome TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    UNIQUE (origem_tipo, origem_id, destino_tipo, destino_id, relacao)
  );
  CREATE INDEX IF NOT EXISTS idx_elos_origem ON elos (origem_tipo, origem_id);
  CREATE INDEX IF NOT EXISTS idx_elos_destino ON elos (destino_tipo, destino_id);

  CREATE TABLE IF NOT EXISTS eventos (
    id TEXT PRIMARY KEY,
    cliente_id TEXT,
    entidade_tipo TEXT NOT NULL,
    entidade_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    resumo TEXT NOT NULL DEFAULT '',
    antes_json TEXT,
    depois_json TEXT,
    motivo TEXT NOT NULL DEFAULT '',
    origem TEXT NOT NULL DEFAULT 'pessoa',
    autor_id TEXT,
    autor_nome TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_eventos_cliente ON eventos (cliente_id, criado_em);
  CREATE INDEX IF NOT EXISTS idx_eventos_entidade ON eventos (entidade_tipo, entidade_id, criado_em);

  CREATE TABLE IF NOT EXISTS sequencias (
    nome TEXT PRIMARY KEY,
    ultimo INTEGER NOT NULL DEFAULT 0
  );
`);

/** Como cada tipo aparece na tela e onde buscar o nome dele. */
const TIPOS = {
  cliente: { nome: 'Cliente', tabela: 'contacts', rotulo: (r) => r.name },
  proposta: { nome: 'Proposta', tabela: 'proposals', rotulo: (r) => r.title },
  contrato: { nome: 'Contrato', tabela: 'fin_contracts', rotulo: (r) => [r.numero, r.title].filter(Boolean).join(' · ') },
  parcela: { nome: 'Parcela', tabela: 'fin_entries', rotulo: (r) => r.title },
  pedido: { nome: 'Pedido', tabela: 'orders', rotulo: (r) => r.item_name },
  processo: { nome: 'Processo', tabela: 'processos', rotulo: (r) => [r.numero, r.titulo].filter(Boolean).join(' · ') },
  produto: { nome: 'Item do catálogo', tabela: 'products', rotulo: (r) => r.name },
};
export const TIPOS_DE_RASTRO = Object.keys(TIPOS);

/** Quem fez: pessoa logada, integração por token ou o próprio sistema. */
export function autorDaRequisicao(req) {
  if (req?.authUser) return { autorId: req.authUser.id, autorNome: req.authUser.name || '', origem: 'pessoa' };
  if (req?.authType === 'bearer') return { autorId: 'integracao', autorNome: 'Integração (token)', origem: 'integracao' };
  return { autorId: null, autorNome: 'Sistema', origem: 'sistema' };
}

/** Próximo número de uma sequência (CT-00001…). Nunca reaproveita um número. */
export function proximoNumero(nome, prefixo) {
  db.prepare('INSERT INTO sequencias (nome, ultimo) VALUES (?, 0) ON CONFLICT(nome) DO NOTHING').run(nome);
  db.prepare('UPDATE sequencias SET ultimo = ultimo + 1 WHERE nome = ?').run(nome);
  const n = db.prepare('SELECT ultimo FROM sequencias WHERE nome = ?').get(nome).ultimo;
  return `${prefixo}-${String(n).padStart(5, '0')}`;
}

export function ligar({ origem, destino, relacao = 'gerou', autor = {} }) {
  db.prepare(
    `INSERT INTO elos (id, origem_tipo, origem_id, destino_tipo, destino_id, relacao, autor_id, autor_nome, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (origem_tipo, origem_id, destino_tipo, destino_id, relacao) DO NOTHING`
  ).run(uid('elo'), origem.tipo, origem.id, destino.tipo, destino.id, relacao, autor.autorId || null, autor.autorNome || '', new Date().toISOString());
}

const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v));

export function registrarEvento({ clienteId = null, entidade, tipo, resumo = '', antes, depois, motivo = '', autor = {} }) {
  const ev = {
    id: uid('evt'),
    criado_em: new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO eventos (id, cliente_id, entidade_tipo, entidade_id, tipo, resumo, antes_json, depois_json, motivo, origem, autor_id, autor_nome, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    ev.id,
    clienteId,
    entidade.tipo,
    entidade.id,
    tipo,
    String(resumo).slice(0, 500),
    json(antes),
    json(depois),
    String(motivo || '').slice(0, 1000),
    autor.origem || 'pessoa',
    autor.autorId || null,
    autor.autorNome || '',
    ev.criado_em
  );
  for (const fn of ouvintes) {
    try {
      fn({ id: ev.id, clienteId, entidade, tipo, resumo, depois, motivo, autor });
    } catch (e) {
      console.warn('[rastro] ouvinte falhou:', e.message);
    }
  }
  return ev.id;
}

// Quem quer saber dos eventos (as regras "quando → então"). O ouvinte não pode
// demorar nem gravar aqui dentro: o evento pode estar no meio de uma transação.
const ouvintes = [];
export function aoRegistrarEvento(fn) {
  ouvintes.push(fn);
}

function lerEvento(r) {
  const parse = (s) => {
    try {
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  };
  return {
    id: r.id,
    clienteId: r.cliente_id,
    entidade: { tipo: r.entidade_tipo, id: r.entidade_id },
    tipo: r.tipo,
    resumo: r.resumo,
    antes: parse(r.antes_json),
    depois: parse(r.depois_json),
    motivo: r.motivo,
    origem: r.origem,
    autor: { id: r.autor_id, nome: r.autor_nome },
    em: r.criado_em,
  };
}

/** Linha do tempo do cliente, do mais novo para o mais velho, aos poucos (antes de uma data). */
export function linhaDoTempo(clienteId, { antes = null, limite = 50 } = {}) {
  const lim = Math.max(1, Math.min(200, Number(limite) || 50));
  const rows = antes
    ? db.prepare('SELECT * FROM eventos WHERE cliente_id = ? AND criado_em < ? ORDER BY criado_em DESC, rowid DESC LIMIT ?').all(clienteId, String(antes), lim)
    : db.prepare('SELECT * FROM eventos WHERE cliente_id = ? ORDER BY criado_em DESC, rowid DESC LIMIT ?').all(clienteId, lim);
  return { itens: rows.map(lerEvento), mais: rows.length === lim };
}

export function eventosDe(tipo, id) {
  return db.prepare('SELECT * FROM eventos WHERE entidade_tipo = ? AND entidade_id = ? ORDER BY criado_em ASC, rowid ASC').all(tipo, id).map(lerEvento);
}

function descrever(tipo, id) {
  const t = TIPOS[tipo];
  if (!t) return { tipo, id, tipoNome: tipo, rotulo: id };
  const r = db.prepare(`SELECT * FROM ${t.tabela} WHERE id = ?`).get(id);
  return { tipo, id, tipoNome: t.nome, rotulo: r ? t.rotulo(r) || id : '(apagado)', existe: Boolean(r) };
}

/** De onde veio e o que gerou um registro. */
export function rastroDe(tipo, id) {
  const veioDe = db
    .prepare('SELECT * FROM elos WHERE destino_tipo = ? AND destino_id = ? ORDER BY criado_em')
    .all(tipo, id)
    .map((e) => ({ relacao: e.relacao, em: e.criado_em, ...descrever(e.origem_tipo, e.origem_id) }));
  const gerou = db
    .prepare('SELECT * FROM elos WHERE origem_tipo = ? AND origem_id = ? ORDER BY criado_em')
    .all(tipo, id)
    .map((e) => ({ relacao: e.relacao, em: e.criado_em, ...descrever(e.destino_tipo, e.destino_id) }));
  return { registro: descrever(tipo, id), veioDe, gerou };
}

export function registerRastroRoutes(app) {
  app.get('/api/contacts/:id/linha-do-tempo', (req, res) => {
    if (!db.prepare('SELECT id FROM contacts WHERE id = ?').get(req.params.id)) return res.status(404).json({ error: 'Cliente não encontrado.' });
    res.json(linhaDoTempo(req.params.id, { antes: req.query.antes || null, limite: req.query.limite }));
  });

  app.get('/api/rastro/:tipo/:id', (req, res) => {
    const { tipo, id } = req.params;
    if (!TIPOS[tipo]) return res.status(400).json({ error: 'Tipo desconhecido.' });
    const r = rastroDe(tipo, id);
    if (!r.registro.existe) return res.status(404).json({ error: 'Registro não encontrado.' });
    res.json(r);
  });
}
