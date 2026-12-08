// Pacotes de sessões (V2).
//
// - Um item do catálogo pode ser um pacote ("10 sessões"): products.pacote_sessoes.
// - Vendeu (contrato criado com esse item): nasce o pacote do cliente com o total de sessões
//   (quantidade × sessões do item), validade opcional (products.pacote_validade_dias).
// - Cada sessão usada fica registrada (data, quem, nota). Desfazer exige motivo (P6).
// - Quando sobram `pacote.avisar_restantes` sessões (padrão 1): aviso para o vendedor do cliente e
//   tarefa de pós-venda "Oferecer novo pacote". Acabou: pacote esgotado (e o aviso de recompra).
// - Pacote também pode ser criado à mão (sem contrato), por exemplo para migrar clientes.
import { db, uid, localDate, naUnidade, unidadeAtualId, aoAbrirUnidade } from './db.mjs';
import { aoRegistrarEvento, registrarEvento, autorDaRequisicao } from './rastro.mjs';
import { lerAjuste } from './ajustes.mjs';
import { criarAviso } from './avisos.mjs';
import { agendarPosVenda } from './carteira.mjs';
import { dataValida, somarCorridos } from './calendario.mjs';

aoAbrirUnidade(() => {
  for (const sql of ['ALTER TABLE products ADD COLUMN pacote_sessoes INTEGER', 'ALTER TABLE products ADD COLUMN pacote_validade_dias INTEGER']) {
    try {
      db.exec(sql);
    } catch {}
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS pacotes (
      id TEXT PRIMARY KEY,
      cliente_id TEXT NOT NULL,
      contrato_id TEXT,
      contrato_item_id TEXT UNIQUE,
      product_id TEXT,
      nome TEXT NOT NULL,
      total INTEGER NOT NULL,
      validade TEXT,
      status TEXT NOT NULL DEFAULT 'ativo',
      criado_por TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pacotes_cliente ON pacotes (cliente_id);
    CREATE TABLE IF NOT EXISTS pacote_usos (
      id TEXT PRIMARY KEY,
      pacote_id TEXT NOT NULL,
      data TEXT NOT NULL,
      nota TEXT NOT NULL DEFAULT '',
      autor_nome TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ok',
      desfeito_motivo TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pacote_usos ON pacote_usos (pacote_id);
  `);
});

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

function usadas(pacoteId) {
  return db.prepare("SELECT COUNT(*) n FROM pacote_usos WHERE pacote_id = ? AND status = 'ok'").get(pacoteId).n;
}

function formatar(p) {
  const u = usadas(p.id);
  const hoje = localDate();
  const vencido = Boolean(p.validade && p.validade < hoje && u < p.total);
  return {
    id: p.id,
    clienteId: p.cliente_id,
    contratoId: p.contrato_id,
    nome: p.nome,
    total: p.total,
    usadas: u,
    restantes: Math.max(0, p.total - u),
    validade: p.validade,
    status: p.status === 'cancelado' ? 'cancelado' : u >= p.total ? 'esgotado' : vencido ? 'vencido' : 'ativo',
    criadoEm: p.criado_em,
    usos: db.prepare('SELECT * FROM pacote_usos WHERE pacote_id = ? ORDER BY data DESC, criado_em DESC').all(p.id).map((x) => ({ id: x.id, data: x.data, nota: x.nota, autor: x.autor_nome, status: x.status, desfeitoMotivo: x.desfeito_motivo })),
  };
}

export function pacotesDoCliente(clienteId) {
  return db.prepare('SELECT * FROM pacotes WHERE cliente_id = ? ORDER BY criado_em DESC').all(clienteId).map(formatar);
}

export function criarPacote({ cliente_id, nome, total, validade = null, contrato_id = null, contrato_item_id = null, product_id = null }, autor = {}) {
  const c = db.prepare('SELECT id, name FROM contacts WHERE id = ?').get(String(cliente_id || ''));
  if (!c) throw erro(400, 'Cliente não encontrado.');
  const n = Number(total);
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw erro(400, 'Número de sessões: de 1 a 1000.');
  const t = String(nome || '').trim().slice(0, 200);
  if (!t) throw erro(400, 'Dê um nome ao pacote (ex.: "10 sessões de fisioterapia").');
  if (validade && !dataValida(validade)) throw erro(400, 'Validade inválida.');
  const id = uid('pac');
  const r = db
    .prepare('INSERT OR IGNORE INTO pacotes (id, cliente_id, contrato_id, contrato_item_id, product_id, nome, total, validade, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, c.id, contrato_id, contrato_item_id, product_id, t, n, validade || null, autor.autorNome || '', new Date().toISOString());
  if (!r.changes) return null;
  registrarEvento({ clienteId: c.id, entidade: { tipo: 'cliente', id: c.id }, tipo: 'pacote.criado', resumo: `Pacote: ${t} (${n} sessões${validade ? `, até ${dataBr(validade)}` : ''})`, autor });
  return formatar(db.prepare('SELECT * FROM pacotes WHERE id = ?').get(id));
}

function avisarSeAcabando(p, autor) {
  const f = formatar(p);
  const limite = Number(lerAjuste('pacote.avisar_restantes'));
  if (f.status === 'cancelado') return;
  const c = db.prepare('SELECT name, vendedor_id FROM contacts WHERE id = ?').get(p.cliente_id);
  if (f.restantes > 0 && f.restantes <= limite) {
    criarAviso({ chave: `pacote:${p.id}:${f.restantes}`, tipo: 'pacote_acabando', titulo: `${f.restantes === 1 ? '1 sessão restante' : `${f.restantes} sessões restantes`}: ${c?.name || ''}`, texto: `${p.nome}: ${f.usadas} de ${f.total} usadas. Boa hora para oferecer o próximo pacote.`, clienteId: p.cliente_id, responsavelId: c?.vendedor_id || null });
    try {
      agendarPosVenda({ clienteId: p.cliente_id, tipo: 'upsell', titulo: `Oferecer novo pacote: ${p.nome}`, data: localDate(), mensagem: `Oi! Falta ${f.restantes === 1 ? '1 sessão' : `${f.restantes} sessões`} do seu pacote "${p.nome}". Quer já garantir o próximo?`, origem: 'pacote', chave: `pacote-upsell:${p.id}` }, autor);
    } catch {}
  }
  if (f.restantes === 0) criarAviso({ chave: `pacote:${p.id}:0`, tipo: 'pacote_esgotado', titulo: `Pacote acabou: ${c?.name || ''}`, texto: `${p.nome}: todas as ${f.total} sessões usadas.`, clienteId: p.cliente_id, responsavelId: c?.vendedor_id || null });
}

export function usarSessao(pacoteId, { data = null, nota = '' } = {}, autor = {}) {
  const p = db.prepare('SELECT * FROM pacotes WHERE id = ?').get(String(pacoteId || ''));
  if (!p) throw erro(404, 'Pacote não encontrado.');
  if (p.status === 'cancelado') throw erro(409, 'Pacote cancelado.');
  const d = data || localDate();
  if (!dataValida(d) || d > localDate()) throw erro(400, 'Data inválida (não vale data futura).');
  if (usadas(p.id) >= p.total) throw erro(409, 'Todas as sessões deste pacote já foram usadas.');
  if (p.validade && d > p.validade) throw erro(409, `O pacote venceu em ${dataBr(p.validade)}.`);
  db.prepare('INSERT INTO pacote_usos (id, pacote_id, data, nota, autor_nome, criado_em) VALUES (?, ?, ?, ?, ?, ?)').run(uid('uso'), p.id, d, String(nota || '').slice(0, 300), autor.autorNome || '', new Date().toISOString());
  const u = usadas(p.id);
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'cliente', id: p.cliente_id }, tipo: 'pacote.sessao', resumo: `Sessão ${u}/${p.total} de ${p.nome}${nota ? `: ${String(nota).slice(0, 100)}` : ''}`, autor });
  avisarSeAcabando(p, autor);
  return formatar(p);
}

export function desfazerUso(usoId, { motivo = '' } = {}, autor = {}) {
  const u = db.prepare('SELECT * FROM pacote_usos WHERE id = ?').get(String(usoId || ''));
  if (!u) throw erro(404, 'Sessão não encontrada.');
  if (u.status !== 'ok') throw erro(409, 'Já desfeita.');
  const m = String(motivo || '').trim();
  if (!m) throw erro(400, 'Diga o motivo (fica guardado).');
  db.prepare("UPDATE pacote_usos SET status = 'desfeito', desfeito_motivo = ? WHERE id = ?").run(m.slice(0, 300), u.id);
  const p = db.prepare('SELECT * FROM pacotes WHERE id = ?').get(u.pacote_id);
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'cliente', id: p.cliente_id }, tipo: 'pacote.desfeito', resumo: `Sessão de ${dataBr(u.data)} desfeita (${p.nome})`, motivo: m, autor });
  return formatar(p);
}

export function cancelarPacote(pacoteId, { motivo = '' } = {}, autor = {}) {
  const p = db.prepare('SELECT * FROM pacotes WHERE id = ?').get(String(pacoteId || ''));
  if (!p) throw erro(404, 'Pacote não encontrado.');
  if (p.status === 'cancelado') throw erro(409, 'Já cancelado.');
  const m = String(motivo || '').trim();
  if (!m) throw erro(400, 'Diga o motivo (fica guardado).');
  db.prepare("UPDATE pacotes SET status = 'cancelado' WHERE id = ?").run(p.id);
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'cliente', id: p.cliente_id }, tipo: 'pacote.cancelado', resumo: `Pacote cancelado: ${p.nome}`, motivo: m, autor });
  return formatar(db.prepare('SELECT * FROM pacotes WHERE id = ?').get(p.id));
}

/** Contrato criado: um pacote por item de catálogo que é pacote. */
function aoCriarContrato(contratoId) {
  const ctr = db.prepare('SELECT id, contact_id, start_date FROM fin_contracts WHERE id = ?').get(contratoId);
  if (!ctr?.contact_id) return;
  const itens = db
    .prepare('SELECT ci.id, ci.nome, ci.quantidade, p.id pid, p.pacote_sessoes, p.pacote_validade_dias FROM contrato_itens ci JOIN products p ON p.id = ci.product_id WHERE ci.contrato_id = ? AND p.pacote_sessoes > 0')
    .all(ctr.id);
  for (const i of itens) {
    const total = Math.round(Number(i.pacote_sessoes) * Math.max(1, Number(i.quantidade || 1)));
    criarPacote({ cliente_id: ctr.contact_id, nome: i.nome, total, validade: i.pacote_validade_dias ? somarCorridos(ctr.start_date || localDate(), Number(i.pacote_validade_dias)) : null, contrato_id: ctr.id, contrato_item_id: i.id, product_id: i.pid }, { autorNome: 'Sistema', origem: 'sistema' });
  }
}

aoRegistrarEvento((ev) => {
  if (ev.tipo !== 'contrato.criado' || !ev.entidade?.id) return;
  const unidade = unidadeAtualId();
  setImmediate(() =>
    naUnidade(unidade, () => {
      try {
        aoCriarContrato(ev.entidade.id);
      } catch (e) {
        console.warn('[pacotes]', e.message);
      }
    })
  );
});

export function pacoteDoProduto(productId) {
  const p = db.prepare('SELECT pacote_sessoes, pacote_validade_dias FROM products WHERE id = ?').get(productId);
  return { sessoes: p?.pacote_sessoes || null, validadeDias: p?.pacote_validade_dias || null };
}

export function salvarPacoteDoProduto(productId, { sessoes, validade_dias } = {}) {
  if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(String(productId || ''))) throw erro(404, 'Item não encontrado.');
  const s = sessoes === null || sessoes === '' || sessoes === undefined || Number(sessoes) === 0 ? null : Number(sessoes);
  if (s !== null && (!Number.isInteger(s) || s < 1 || s > 1000)) throw erro(400, 'Sessões: de 1 a 1000.');
  const v = validade_dias === null || validade_dias === '' || validade_dias === undefined || Number(validade_dias) === 0 ? null : Number(validade_dias);
  if (v !== null && (!Number.isInteger(v) || v < 1 || v > 3650)) throw erro(400, 'Validade: de 1 a 3650 dias.');
  db.prepare('UPDATE products SET pacote_sessoes = ?, pacote_validade_dias = ? WHERE id = ?').run(s, s ? v : null, productId);
  return pacoteDoProduto(productId);
}

export function registerPacotesRoutes(app) {
  const responder = (res, fn, status = 200) => {
    try {
      res.status(status).json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Falha nos pacotes.' });
      if (!e.statusCode) console.error('[pacotes]', e);
    }
  };
  app.get('/api/contacts/:id/pacotes', (req, res) => responder(res, () => ({ pacotes: pacotesDoCliente(req.params.id) })));
  app.post('/api/contacts/:id/pacotes', (req, res) => responder(res, () => ({ pacote: criarPacote({ ...(req.body || {}), cliente_id: req.params.id }, autorDaRequisicao(req)) }), 201));
  app.post('/api/pacotes/:id/usar', (req, res) => responder(res, () => ({ pacote: usarSessao(req.params.id, req.body || {}, autorDaRequisicao(req)) })));
  app.post('/api/pacotes/:id/cancelar', (req, res) => responder(res, () => ({ pacote: cancelarPacote(req.params.id, req.body || {}, autorDaRequisicao(req)) })));
  app.post('/api/pacotes/usos/:id/desfazer', (req, res) => responder(res, () => ({ pacote: desfazerUso(req.params.id, req.body || {}, autorDaRequisicao(req)) })));
  app.get('/api/catalog/pacote/:id', (req, res) => responder(res, () => pacoteDoProduto(req.params.id)));
  app.put('/api/catalog/pacote/:id', (req, res) => responder(res, () => salvarPacoteDoProduto(req.params.id, req.body || {})));
}
