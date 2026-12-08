// Campos próprios (V2, Fase 2: Construtor): a empresa cria os campos dela no cliente, no processo e no contrato.
//
// - Tipos: texto, número, data, lista (opções), sim/não.
// - Campo não se apaga: arquiva (o valor que já foi preenchido continua no histórico).
// - Mudar um valor vira evento na linha do tempo do cliente (antes → depois).
// - Quem define os campos: Configurações. Quem preenche: quem pode editar a coisa (cliente, processo, contrato).
import { db, uid } from './db.mjs';
import { registrarEvento, autorDaRequisicao } from './rastro.mjs';
import { dataValida } from './calendario.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS campos (
    id TEXT PRIMARY KEY,
    entidade TEXT NOT NULL,
    nome TEXT NOT NULL,
    tipo TEXT NOT NULL,
    opcoes_json TEXT NOT NULL DEFAULT '[]',
    ajuda TEXT NOT NULL DEFAULT '',
    obrigatorio INTEGER NOT NULL DEFAULT 0,
    ordem INTEGER NOT NULL DEFAULT 0,
    arquivado INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS campos_valores (
    entidade TEXT NOT NULL,
    entidade_id TEXT NOT NULL,
    campo_id TEXT NOT NULL,
    valor TEXT,
    atualizado_em TEXT NOT NULL,
    atualizado_por TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (entidade, entidade_id, campo_id)
  );
`);

export const ENTIDADES = {
  cliente: { nome: 'Cliente', tabela: 'contacts', clienteDe: (id) => id },
  processo: { nome: 'Processo', tabela: 'processos', clienteDe: (id) => db.prepare('SELECT cliente_id c FROM processos WHERE id = ?').get(id)?.c || null },
  contrato: { nome: 'Contrato', tabela: 'fin_contracts', clienteDe: (id) => db.prepare('SELECT contact_id c FROM fin_contracts WHERE id = ?').get(id)?.c || null },
};
export const TIPOS = { texto: 'Texto', numero: 'Número', data: 'Data', lista: 'Lista de opções', sim_nao: 'Sim ou não' };
const MAX_CAMPOS = 60;
const MAX_OPCOES = 40;

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

function formatar(r) {
  let opcoes = [];
  try {
    opcoes = JSON.parse(r.opcoes_json || '[]');
  } catch {}
  return { id: r.id, entidade: r.entidade, nome: r.nome, tipo: r.tipo, opcoes, ajuda: r.ajuda, obrigatorio: Boolean(r.obrigatorio), ordem: r.ordem, arquivado: Boolean(r.arquivado) };
}

export function listarCampos(entidade = null, { arquivados = false } = {}) {
  const rows = entidade
    ? db.prepare(`SELECT * FROM campos WHERE entidade = ? ${arquivados ? '' : 'AND arquivado = 0'} ORDER BY ordem, criado_em`).all(entidade)
    : db.prepare(`SELECT * FROM campos ${arquivados ? '' : 'WHERE arquivado = 0'} ORDER BY entidade, ordem, criado_em`).all();
  return rows.map(formatar);
}

function limparDefinicao(corpo, atual = null) {
  const entidade = atual ? atual.entidade : String(corpo?.entidade || '');
  if (!ENTIDADES[entidade]) throw erro(400, 'Escolha onde o campo fica: cliente, processo ou contrato.');
  const nome = String(corpo?.nome ?? atual?.nome ?? '').trim().slice(0, 80);
  if (!nome) throw erro(400, 'Dê um nome ao campo.');
  const tipo = atual ? atual.tipo : String(corpo?.tipo || '');
  if (!TIPOS[tipo]) throw erro(400, 'Tipo de campo inválido.');
  let opcoes = atual?.opcoes || [];
  if (tipo === 'lista' && corpo?.opcoes !== undefined) {
    if (!Array.isArray(corpo.opcoes)) throw erro(400, 'Envie as opções da lista.');
    opcoes = [...new Set(corpo.opcoes.map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean))];
    if (opcoes.length > MAX_OPCOES) throw erro(400, `No máximo ${MAX_OPCOES} opções.`);
  }
  if (tipo === 'lista' && !opcoes.length) throw erro(400, 'Uma lista precisa de ao menos uma opção.');
  const repetido = db.prepare('SELECT id FROM campos WHERE entidade = ? AND lower(nome) = lower(?) AND arquivado = 0 AND id != ?').get(entidade, nome, atual?.id || '');
  if (repetido) throw erro(409, `Já existe um campo "${nome}" em ${ENTIDADES[entidade].nome}.`);
  return {
    entidade,
    nome,
    tipo,
    opcoes,
    ajuda: String(corpo?.ajuda ?? atual?.ajuda ?? '').trim().slice(0, 200),
    obrigatorio: corpo?.obrigatorio !== undefined ? Boolean(corpo.obrigatorio) : Boolean(atual?.obrigatorio),
    arquivado: corpo?.arquivado !== undefined ? Boolean(corpo.arquivado) : Boolean(atual?.arquivado),
  };
}

export function criarCampo(corpo) {
  const d = limparDefinicao(corpo);
  if (db.prepare('SELECT COUNT(*) n FROM campos WHERE entidade = ? AND arquivado = 0').get(d.entidade).n >= MAX_CAMPOS) throw erro(400, `No máximo ${MAX_CAMPOS} campos em ${ENTIDADES[d.entidade].nome}.`);
  const id = uid('cmp');
  const t = new Date().toISOString();
  const ordem = db.prepare('SELECT COALESCE(MAX(ordem), 0) + 1 o FROM campos WHERE entidade = ?').get(d.entidade).o;
  db.prepare('INSERT INTO campos (id, entidade, nome, tipo, opcoes_json, ajuda, obrigatorio, ordem, arquivado, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)').run(
    id, d.entidade, d.nome, d.tipo, JSON.stringify(d.opcoes), d.ajuda, d.obrigatorio ? 1 : 0, ordem, t, t
  );
  return formatar(db.prepare('SELECT * FROM campos WHERE id = ?').get(id));
}

export function editarCampo(id, corpo) {
  const r = db.prepare('SELECT * FROM campos WHERE id = ?').get(id);
  if (!r) throw erro(404, 'Campo não encontrado.');
  const atual = formatar(r);
  const d = limparDefinicao(corpo, atual);
  db.prepare('UPDATE campos SET nome = ?, opcoes_json = ?, ajuda = ?, obrigatorio = ?, arquivado = ?, atualizado_em = ? WHERE id = ?').run(
    d.nome, JSON.stringify(d.opcoes), d.ajuda, d.obrigatorio ? 1 : 0, d.arquivado ? 1 : 0, new Date().toISOString(), id
  );
  return formatar(db.prepare('SELECT * FROM campos WHERE id = ?').get(id));
}

export function reordenarCampos(entidade, ids) {
  if (!ENTIDADES[entidade] || !Array.isArray(ids)) throw erro(400, 'Envie a entidade e a ordem.');
  const up = db.prepare('UPDATE campos SET ordem = ? WHERE id = ? AND entidade = ?');
  ids.forEach((id, i) => up.run(i + 1, String(id), entidade));
  return listarCampos(entidade);
}

/** Valor do jeito que fica guardado (texto) ou null. Lança 400 se não serve para o tipo. */
function limparValor(campo, v) {
  if (v === null || v === undefined || v === '') return null;
  switch (campo.tipo) {
    case 'texto':
      return String(v).trim().slice(0, 2000) || null;
    case 'numero': {
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n)) throw erro(400, `${campo.nome}: use um número.`);
      return String(n);
    }
    case 'data':
      if (!dataValida(String(v))) throw erro(400, `${campo.nome}: data inválida.`);
      return String(v);
    case 'lista':
      if (!campo.opcoes.includes(String(v))) throw erro(400, `${campo.nome}: escolha uma das opções.`);
      return String(v);
    case 'sim_nao':
      if (v === true || v === 'true' || v === 'sim') return 'sim';
      if (v === false || v === 'false' || v === 'nao') return 'nao';
      throw erro(400, `${campo.nome}: sim ou não.`);
    default:
      return null;
  }
}

const mostrar = (campo, v) => (v === null || v === undefined ? '—' : campo.tipo === 'sim_nao' ? (v === 'sim' ? 'Sim' : 'Não') : campo.tipo === 'data' ? v.split('-').reverse().join('/') : v);

function conferirAlvo(entidade, id) {
  const e = ENTIDADES[entidade];
  if (!e) throw erro(400, 'Entidade inválida.');
  if (!db.prepare(`SELECT 1 FROM ${e.tabela} WHERE id = ?`).get(String(id || ''))) throw erro(404, `${e.nome} não encontrado.`);
  return e;
}

export function valoresDe(entidade, id) {
  conferirAlvo(entidade, id);
  const campos = listarCampos(entidade);
  const salvos = new Map(db.prepare('SELECT campo_id, valor, atualizado_em, atualizado_por FROM campos_valores WHERE entidade = ? AND entidade_id = ?').all(entidade, id).map((r) => [r.campo_id, { ...r }]));
  return {
    campos,
    valores: Object.fromEntries(campos.map((c) => [c.id, salvos.get(c.id)?.valor ?? null])),
    quem: Object.fromEntries(campos.filter((c) => salvos.has(c.id)).map((c) => [c.id, { em: salvos.get(c.id).atualizado_em, por: salvos.get(c.id).atualizado_por }])),
    faltam: campos.filter((c) => c.obrigatorio && !salvos.get(c.id)?.valor).map((c) => c.nome),
  };
}

export function salvarValores(entidade, id, valores, req) {
  const e = conferirAlvo(entidade, id);
  if (!valores || typeof valores !== 'object') throw erro(400, 'Envie os valores.');
  const campos = new Map(listarCampos(entidade).map((c) => [c.id, c]));
  const autor = autorDaRequisicao(req);
  const t = new Date().toISOString();
  const mudancas = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [campoId, bruto] of Object.entries(valores)) {
      const campo = campos.get(campoId);
      if (!campo) throw erro(400, 'Campo desconhecido ou arquivado.');
      const novo = limparValor(campo, bruto);
      const antes = db.prepare('SELECT valor FROM campos_valores WHERE entidade = ? AND entidade_id = ? AND campo_id = ?').get(entidade, id, campoId)?.valor ?? null;
      if (antes === novo) continue;
      if (novo === null) db.prepare('DELETE FROM campos_valores WHERE entidade = ? AND entidade_id = ? AND campo_id = ?').run(entidade, id, campoId);
      else
        db.prepare(
          `INSERT INTO campos_valores (entidade, entidade_id, campo_id, valor, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(entidade, entidade_id, campo_id) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`
        ).run(entidade, id, campoId, novo, t, autor.autorNome || '');
      mudancas.push({ campo, antes, novo });
    }
    const clienteId = e.clienteDe(id);
    for (const m of mudancas)
      registrarEvento({
        clienteId,
        entidade: { tipo: entidade, id },
        tipo: 'campo.alterado',
        resumo: `${m.campo.nome}: ${mostrar(m.campo, m.antes)} → ${mostrar(m.campo, m.novo)}`,
        antes: { campoId: m.campo.id, valor: m.antes },
        depois: { campoId: m.campo.id, campo: m.campo.nome, valor: m.novo },
        autor,
      });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return valoresDe(entidade, id);
}

export function registerCamposRoutes(app) {
  const responder = (res, fn) => {
    try {
      res.json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha nos campos.' });
    }
  };
  // Definição (Configurações › Construtor)
  app.get('/api/construtor/campos', (req, res) => responder(res, () => ({ campos: listarCampos(null, { arquivados: true }), tipos: TIPOS, entidades: Object.fromEntries(Object.entries(ENTIDADES).map(([k, v]) => [k, v.nome])) })));
  app.post('/api/construtor/campos', (req, res) => responder(res, () => criarCampo(req.body || {})));
  app.put('/api/construtor/campos/:id', (req, res) => responder(res, () => editarCampo(req.params.id, req.body || {})));
  app.post('/api/construtor/campos-ordem', (req, res) => responder(res, () => ({ campos: reordenarCampos(req.body?.entidade, req.body?.ordem) })));
  // Valores (quem pode ver/editar a coisa)
  // Uma rota por entidade: cada uma segue a permissão do módulo dela (clientes, processos, contratos).
  const valores = (entidade) => [
    (req, res) => responder(res, () => valoresDe(entidade, req.params.id)),
    (req, res) => responder(res, () => salvarValores(entidade, req.params.id, req.body?.valores, req)),
  ];
  const [gc, pc] = valores('cliente');
  app.get('/api/campos/cliente/:id', gc);
  app.put('/api/campos/cliente/:id', pc);
  const [gp, pp] = valores('processo');
  app.get('/api/campos/processo/:id', gp);
  app.put('/api/campos/processo/:id', pp);
  const [gt, pt] = valores('contrato');
  app.get('/api/campos/contrato/:id', gt);
  app.put('/api/campos/contrato/:id', pt);
}
