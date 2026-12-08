// Comissão do vendedor (V2).
//
// - Quem fechou o contrato (fin_contracts.vendedor_id) ganha comissão sobre o que o cliente PAGA
//   das parcelas daquele contrato: só entra quando o dinheiro entra.
// - Percentual: o da pessoa (rede_comissoes, vale em todas as unidades) ou o padrão da empresa
//   (ajuste comissao.pct_padrao; 0 = ninguém ganha sem percentual próprio). O percentual fica
//   gravado na comissão do momento: mudar depois não mexe no que já foi gerado.
// - Estorno do cliente: a comissão ainda não paga diminui; já paga, nasce uma comissão negativa
//   (desconta da próxima). Nada some (P6).
// - Pagar a comissão marca como paga e lança a despesa no Financeiro (categoria Comissões).
import { db, uid, localDate, aoAbrirUnidade } from './db.mjs';
import { redeDb, ehDono } from './rede.mjs';
import { permissoesNaUnidade, pode, temEspecial } from './permissoes.mjs';
import { podeMexerNaPessoa } from './equipe-routes.mjs';
import { lerAjuste } from './ajustes.mjs';
import { registrarEvento, autorDaRequisicao } from './rastro.mjs';
import { createFinancialEntry } from './finance-v3.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_comissoes (
    user_id TEXT PRIMARY KEY,
    pct REAL,
    atualizado_em TEXT NOT NULL,
    atualizado_por TEXT NOT NULL DEFAULT ''
  );
`);

aoAbrirUnidade(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS comissoes (
      id TEXT PRIMARY KEY,
      parcela_id TEXT NOT NULL,
      contrato_id TEXT NOT NULL,
      cliente_id TEXT,
      vendedor_id TEXT NOT NULL,
      vendedor_nome TEXT NOT NULL DEFAULT '',
      base_cents INTEGER NOT NULL,
      pct REAL NOT NULL,
      valor_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'a_pagar',
      competencia TEXT NOT NULL,
      pago_em TEXT,
      pago_por TEXT NOT NULL DEFAULT '',
      despesa_id TEXT,
      cancelado_motivo TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comissoes_vendedor ON comissoes (vendedor_id, competencia);
    CREATE INDEX IF NOT EXISTS idx_comissoes_parcela ON comissoes (parcela_id);
  `);
});
const tabela = () => {};

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const nomeDe = (id) => redeDb.prepare('SELECT name FROM auth_users WHERE id = ?').get(id)?.name || '';

export function pctDaPessoa(userId) {
  const r = redeDb.prepare('SELECT pct FROM rede_comissoes WHERE user_id = ?').get(userId);
  if (r && r.pct !== null && r.pct !== undefined) return { pct: Number(r.pct), proprio: true };
  return { pct: Number(lerAjuste('comissao.pct_padrao') || 0), proprio: false };
}

export function definirPct(userId, pct, autor = {}) {
  if (!redeDb.prepare('SELECT 1 FROM auth_users WHERE id = ?').get(userId)) throw erro(404, 'Pessoa não encontrada.');
  let v = null;
  if (pct !== null && pct !== undefined && pct !== '') {
    v = Math.round(Number(String(pct).replace(',', '.')) * 100) / 100;
    if (!Number.isFinite(v) || v < 0 || v > 100) throw erro(400, 'Percentual de 0 a 100.');
  }
  redeDb
    .prepare('INSERT INTO rede_comissoes (user_id, pct, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET pct = excluded.pct, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por')
    .run(userId, v, new Date().toISOString(), autor.autorNome || '');
  return pctDaPessoa(userId);
}

/**
 * Confere as parcelas recebidas dos contratos com vendedor e acerta as comissões (idempotente).
 * Roda ao abrir a tela e na rodada da carteira.
 */
export function apurarComissoes() {
  tabela();
  const parcelas = db
    .prepare(
      `SELECT e.id, e.contract_id, e.contact_id, e.paid_cents, COALESCE(e.refunded_cents, 0) refunded_cents, e.paid_at, e.status, c.vendedor_id
         FROM fin_entries e JOIN fin_contracts c ON c.id = e.contract_id
        WHERE e.entry_type = 'income' AND c.kind = 'client' AND c.vendedor_id IS NOT NULL AND c.vendedor_id != ''
          AND (e.paid_cents > 0 OR e.id IN (SELECT parcela_id FROM comissoes))`
    )
    .all();
  const agora = new Date().toISOString();
  let mudou = 0;
  for (const p of parcelas) {
    const base = Math.max(0, Number(p.paid_cents) - Number(p.refunded_cents));
    // Todas as linhas contam (a cancelada à mão segura a base: não volta na próxima apuração).
    const linhas = db.prepare('SELECT * FROM comissoes WHERE parcela_id = ? ORDER BY criado_em').all(p.id);
    const jaTem = linhas.reduce((s, l) => s + Number(l.base_cents), 0);
    const diff = base - jaTem;
    if (!diff) continue;
    const aberta = linhas.find((l) => l.status === 'a_pagar' && l.vendedor_id === p.vendedor_id);
    if (aberta && Number(aberta.base_cents) + diff >= 0 && (diff > 0 || Number(aberta.base_cents) > 0)) {
      const nb = Number(aberta.base_cents) + diff;
      if (nb === 0) db.prepare("UPDATE comissoes SET base_cents = 0, valor_cents = 0, status = 'cancelada', cancelado_motivo = 'parcela estornada' WHERE id = ?").run(aberta.id);
      else db.prepare('UPDATE comissoes SET base_cents = ?, valor_cents = ? WHERE id = ?').run(nb, Math.round((nb * Number(aberta.pct)) / 100), aberta.id);
      mudou += 1;
      continue;
    }
    const { pct } = diff > 0 ? pctDaPessoa(p.vendedor_id) : { pct: Number(linhas[linhas.length - 1]?.pct || 0) };
    if (!pct && diff > 0) continue; // sem percentual: não gera
    db.prepare('INSERT INTO comissoes (id, parcela_id, contrato_id, cliente_id, vendedor_id, vendedor_nome, base_cents, pct, valor_cents, competencia, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      uid('com'),
      p.id,
      p.contract_id,
      p.contact_id,
      p.vendedor_id,
      nomeDe(p.vendedor_id),
      diff,
      pct,
      Math.round((diff * pct) / 100),
      String(p.paid_at || agora).slice(0, 7),
      agora
    );
    mudou += 1;
  }
  return mudou;
}

function formatar(r, contratos, clientes) {
  return {
    id: r.id,
    vendedorId: r.vendedor_id,
    vendedor: r.vendedor_nome,
    contrato: contratos.get(r.contrato_id) || null,
    cliente: clientes.get(r.cliente_id) || null,
    clienteId: r.cliente_id,
    baseCents: r.base_cents,
    pct: r.pct,
    valorCents: r.valor_cents,
    status: r.status,
    competencia: r.competencia,
    pagoEm: r.pago_em,
    pagoPor: r.pago_por,
    canceladoMotivo: r.cancelado_motivo,
  };
}

export function listarComissoes({ mes = null, vendedorId = null, status = null } = {}) {
  apurarComissoes();
  const cond = [];
  const args = [];
  if (mes) cond.push('competencia = ?'), args.push(mes);
  if (vendedorId) cond.push('vendedor_id = ?'), args.push(vendedorId);
  if (status) cond.push('status = ?'), args.push(status);
  const rows = db.prepare(`SELECT * FROM comissoes ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''} ORDER BY competencia DESC, criado_em DESC LIMIT 2000`).all(...args);
  const contratos = new Map(db.prepare('SELECT id, numero, title FROM fin_contracts').all().map((c) => [c.id, { id: c.id, numero: c.numero, titulo: c.title }]));
  const clientes = new Map(db.prepare('SELECT id, name FROM contacts').all().map((c) => [c.id, c.name]));
  const itens = rows.map((r) => formatar(r, contratos, clientes));
  const porVendedor = new Map();
  for (const i of itens) {
    if (i.status === 'cancelada') continue;
    const v = porVendedor.get(i.vendedorId) || { id: i.vendedorId, nome: i.vendedor, aPagarCents: 0, pagoCents: 0, vendidoRecebidoCents: 0 };
    if (i.status === 'a_pagar') v.aPagarCents += i.valorCents;
    else v.pagoCents += i.valorCents;
    v.vendidoRecebidoCents += i.baseCents;
    porVendedor.set(i.vendedorId, v);
  }
  return { itens, porVendedor: [...porVendedor.values()].sort((a, b) => b.aPagarCents - a.aPagarCents), pctPadrao: Number(lerAjuste('comissao.pct_padrao') || 0) };
}

export function pagarComissoes(ids, { lancar_despesa = true } = {}, autor = {}) {
  tabela();
  const lista = (Array.isArray(ids) ? ids : []).map(String);
  if (!lista.length) throw erro(400, 'Escolha as comissões.');
  const rows = lista.map((id) => db.prepare('SELECT * FROM comissoes WHERE id = ?').get(id));
  if (rows.some((r) => !r)) throw erro(404, 'Comissão não encontrada.');
  if (rows.some((r) => r.status !== 'a_pagar')) throw erro(409, 'Só comissões a pagar.');
  const vendedores = new Set(rows.map((r) => r.vendedor_id));
  if (vendedores.size > 1) throw erro(400, 'Pague uma pessoa de cada vez.');
  const total = rows.reduce((s, r) => s + Number(r.valor_cents), 0);
  if (total < 0) throw erro(409, 'O total ficou negativo (estornos): espere novas comissões para compensar.');
  const agora = new Date().toISOString();
  const nome = rows[0].vendedor_nome || nomeDe(rows[0].vendedor_id);
  let despesaId = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (lancar_despesa && total > 0) {
      const r = createFinancialEntry({ entry_type: 'expense', title: `Comissão · ${nome}`, description: `${rows.length} comissão(ões): ${[...new Set(rows.map((x) => x.competencia))].join(', ')}`, amount_cents: total, due_date: localDate(), category_name: 'Comissões', cost_type: 'variable', status: 'paid', origin_type: 'comissao' }, { actor: autor.autorNome || 'owner' });
      despesaId = r.entries?.[0]?.id || null;
    }
    for (const r of rows) db.prepare("UPDATE comissoes SET status = 'paga', pago_em = ?, pago_por = ?, despesa_id = ? WHERE id = ?").run(agora, autor.autorNome || '', despesaId, r.id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { pagas: rows.length, totalCents: total, despesaId };
}

export function cancelarComissao(id, { motivo = '' } = {}, autor = {}) {
  tabela();
  const r = db.prepare('SELECT * FROM comissoes WHERE id = ?').get(String(id || ''));
  if (!r) throw erro(404, 'Comissão não encontrada.');
  if (r.status !== 'a_pagar') throw erro(409, 'Só comissões a pagar.');
  const m = String(motivo || '').trim();
  if (!m) throw erro(400, 'Diga o motivo (fica guardado).');
  db.prepare("UPDATE comissoes SET status = 'cancelada', cancelado_motivo = ? WHERE id = ?").run(m.slice(0, 300), r.id);
  if (r.cliente_id) registrarEvento({ clienteId: r.cliente_id, entidade: { tipo: 'contrato', id: r.contrato_id }, tipo: 'comissao.cancelada', resumo: `Comissão de ${r.vendedor_nome} cancelada`, motivo: m, autor });
  return { ok: true };
}

// ── rotas ────────────────────────────────────────────────────────────────
function ehGestor(req) {
  if (req.authType !== 'session' || ehDono(req.authUser)) return true;
  return pode(req.permissoes, 'financeiro', 'ver') || temEspecial(req.permissoes, 'gerenciar_equipe');
}

export function registerComissoesRoutes(app) {
  const responder = (res, fn) => {
    try {
      res.json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Falha nas comissões.' });
      if (!e.statusCode) console.error('[comissoes]', e);
    }
  };
  const soGestor = (req) => {
    if (!ehGestor(req)) throw erro(403, 'Só o financeiro (ou quem gerencia a equipe) mexe nas comissões.');
  };
  app.get('/api/comissoes', (req, res) =>
    responder(res, () => {
      const gestor = ehGestor(req);
      // Quem não é gestor vê só as próprias.
      const vendedorId = gestor ? (req.query.vendedor ? String(req.query.vendedor) : null) : req.authUser?.id || '-';
      const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes || '')) ? String(req.query.mes) : null;
      const status = ['a_pagar', 'paga', 'cancelada'].includes(String(req.query.status)) ? String(req.query.status) : null;
      const r = listarComissoes({ mes, vendedorId, status });
      const meu = req.authUser?.id ? pctDaPessoa(req.authUser.id) : null;
      return {
        ...r,
        gestor,
        meuPct: meu,
        equipe: gestor
          ? redeDb
              .prepare('SELECT id, name FROM auth_users WHERE ativo = 1 ORDER BY name')
              .all()
              .filter((u) => podeDefinirDe(req, u.id) || u.id === req.authUser?.id)
              .map((u) => ({ id: u.id, nome: u.name, ...pctDaPessoa(u.id), podeMudar: podeDefinirDe(req, u.id) }))
          : [],
      };
    })
  );
  app.post('/api/comissoes/pagar', (req, res) => responder(res, () => (soGestor(req), pagarComissoes(req.body?.ids, req.body || {}, autorDaRequisicao(req)))));
  app.post('/api/comissoes/:id/cancelar', (req, res) => responder(res, () => (soGestor(req), cancelarComissao(req.params.id, req.body || {}, autorDaRequisicao(req)))));
  // O percentual vale na rede inteira: quem define precisa gerenciar a pessoa em todas as
  // unidades dela e estar acima. Ninguém define o próprio, e o do dono só o dono.
  const podeDefinirDe = (req, id) => {
    if (req.authType !== 'session' || ehDono(req.authUser)) return true;
    const alvo = redeDb.prepare('SELECT id, dono FROM auth_users WHERE id = ?').get(String(id || ''));
    // Unidades onde quem define é gestor de comissão (financeiro ou gerencia a equipe).
    const geridas = redeDb
      .prepare('SELECT id FROM rede_unidades')
      .all()
      .map((u) => u.id)
      .filter((u) => {
        const p = permissoesNaUnidade(req.authUser.id, u);
        return pode(p, 'financeiro', 'ver') || temEspecial(p, 'gerenciar_equipe');
      });
    return Boolean(alvo && alvo.id !== req.authUser.id && geridas.length && podeMexerNaPessoa(req, alvo, geridas));
  };
  app.put('/api/comissoes/pessoa/:id', (req, res) =>
    responder(res, () => {
      soGestor(req);
      if (!podeDefinirDe(req, req.params.id)) throw erro(403, 'Você só define a comissão de quem está abaixo de você, nas unidades que você gerencia.');
      return definirPct(req.params.id, req.body?.pct, autorDaRequisicao(req));
    })
  );
}
