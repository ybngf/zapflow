// Fase 0 da V2: proposta com itens e escopo → aceite → contrato com fotografia.
//
// - A proposta ganha itens (do catálogo ou avulsos), escopo (incluído, não
//   incluído, limite de ajustes), validade, condições de pagamento e prazo
//   prometido. Só rascunho muda; depois de enviada, ela é o que o cliente viu.
// - Aceitar a proposta cria o contrato sozinho: número sequencial, fotografia
//   dos itens (preço, custo e composição do momento), escopo versão 1 e as
//   parcelas no Financeiro. Tudo ligado por elos e contado na linha do tempo.
// - Aceitar de novo não cria outro contrato (devolve o mesmo).
// - O contrato continua sendo `fin_contracts`: o Financeiro de hoje segue
//   funcionando, agora com número, origem e itens.
import { db, uid, localDate } from './db.mjs';
import { redeDb } from './rede.mjs';
const hoje = () => localDate().split('-').reverse().join('/');
import { createContract, listContracts } from './finance-v3.mjs';
import { computeCompositeCost, getProductComponents } from './catalog-v3.mjs';
import { moveKanbanCard } from './kanban.mjs';
import { lerAjuste } from './ajustes.mjs';
import { criarProcessosDoContrato } from './processos.mjs';
import { ligar, registrarEvento, autorDaRequisicao, proximoNumero, eventosDe, rastroDe } from './rastro.mjs';

const MAX_ITENS = 100;
const PERIODICIDADES = ['once', 'monthly', 'quarterly', 'yearly'];
const CANAIS_DE_ACEITE = ['whatsapp', 'presencial', 'email', 'telefone', 'link', 'manual'];
const GERAM_CONTRATO = ['proposta', 'contrato'];

for (const sql of [
  "ALTER TABLE proposals ADD COLUMN escopo_incluido TEXT NOT NULL DEFAULT ''",
  "ALTER TABLE proposals ADD COLUMN escopo_excluido TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE proposals ADD COLUMN limite_ajustes INTEGER',
  "ALTER TABLE proposals ADD COLUMN validade TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE proposals ADD COLUMN cond_parcelas INTEGER NOT NULL DEFAULT 1',
  "ALTER TABLE proposals ADD COLUMN cond_periodicidade TEXT NOT NULL DEFAULT 'once'",
  'ALTER TABLE proposals ADD COLUMN cond_dia_vencimento INTEGER',
  "ALTER TABLE proposals ADD COLUMN prazo_entrega TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE proposals ADD COLUMN aceite_json TEXT',
  "ALTER TABLE proposals ADD COLUMN recusa_motivo TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE proposals ADD COLUMN contrato_id TEXT',
  'ALTER TABLE fin_contracts ADD COLUMN numero TEXT',
  'ALTER TABLE fin_contracts ADD COLUMN proposta_id TEXT',
  'ALTER TABLE fin_contracts ADD COLUMN vendedor_id TEXT',
  "ALTER TABLE fin_contracts ADD COLUMN prazo_comprometido TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE fin_contracts ADD COLUMN aceite_json TEXT',
]) {
  try {
    db.exec(sql);
  } catch {}
}

db.exec(`
  CREATE TABLE IF NOT EXISTS proposta_itens (
    id TEXT PRIMARY KEY,
    proposal_id TEXT NOT NULL,
    ordem INTEGER NOT NULL DEFAULT 0,
    product_id TEXT,
    nome TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    item_type TEXT NOT NULL DEFAULT '',
    quantidade REAL NOT NULL DEFAULT 1,
    unidade TEXT NOT NULL DEFAULT 'un',
    preco_unit_cents INTEGER NOT NULL DEFAULT 0,
    desconto_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (proposal_id) REFERENCES proposals(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_proposta_itens ON proposta_itens (proposal_id, ordem);

  CREATE TABLE IF NOT EXISTS contrato_itens (
    id TEXT PRIMARY KEY,
    contrato_id TEXT NOT NULL,
    ordem INTEGER NOT NULL DEFAULT 0,
    product_id TEXT,
    nome TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    item_type TEXT NOT NULL DEFAULT '',
    quantidade REAL NOT NULL DEFAULT 1,
    unidade TEXT NOT NULL DEFAULT 'un',
    preco_unit_cents INTEGER NOT NULL DEFAULT 0,
    desconto_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    custo_unit_cents INTEGER,
    composicao_json TEXT NOT NULL DEFAULT '[]',
    criado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_contrato_itens ON contrato_itens (contrato_id, ordem);

  CREATE TABLE IF NOT EXISTS contrato_escopos (
    id TEXT PRIMARY KEY,
    contrato_id TEXT NOT NULL,
    versao INTEGER NOT NULL,
    incluido TEXT NOT NULL DEFAULT '',
    excluido TEXT NOT NULL DEFAULT '',
    limite_ajustes INTEGER,
    prazo_comprometido TEXT NOT NULL DEFAULT '',
    motivo TEXT NOT NULL DEFAULT '',
    autor_id TEXT,
    autor_nome TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    UNIQUE (contrato_id, versao)
  );
`);

// ── utilidades ────────────────────────────────────────────────────────────
const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const centavos = (reais) => Math.round(Number(reais || 0) * 100);
const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));

function somarDias(dataIso, dias) {
  const d = new Date(`${dataIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function lerProposta(id) {
  const p = db.prepare('SELECT * FROM proposals WHERE id = ?').get(String(id || ''));
  if (!p) throw erro(404, 'Proposta não encontrada.');
  return p;
}

export function itensDaProposta(propostaId) {
  return db.prepare('SELECT * FROM proposta_itens WHERE proposal_id = ? ORDER BY ordem, rowid').all(propostaId).map((i) => ({ ...i }));
}

function parseJson(s, fallback = null) {
  try {
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
}

/** Proposta com itens, condições e (se aceita) o contrato que gerou. */
export function detalheDaProposta(id) {
  const p = lerProposta(id);
  const itens = itensDaProposta(p.id);
  const contrato = p.contrato_id ? db.prepare('SELECT id, numero, title, status FROM fin_contracts WHERE id = ?').get(p.contrato_id) : null;
  return {
    ...p,
    itens,
    total_cents: itens.length ? itens.reduce((s, i) => s + i.total_cents, 0) : centavos(p.amount),
    aceite: parseJson(p.aceite_json),
    vencida: Boolean(p.validade && p.status !== 'accepted' && p.validade < localDate()),
    contrato: contrato ? { ...contrato } : null,
  };
}

// ── itens e escopo (só rascunho) ──────────────────────────────────────────
function exigirRascunho(p) {
  if (p.status !== 'draft') throw erro(409, 'Só rascunhos podem ser alterados. Para mudar uma proposta enviada, duplique e envie a nova versão.');
}

function limparItem(bruto, ordem) {
  const productId = bruto?.product_id ? String(bruto.product_id) : null;
  const prod = productId ? db.prepare('SELECT * FROM products WHERE id = ?').get(productId) : null;
  if (productId && !prod) throw erro(400, `Item ${ordem + 1}: produto não encontrado no catálogo.`);
  const nome = String(bruto?.nome ?? prod?.name ?? '').trim().slice(0, 200);
  if (!nome) throw erro(400, `Item ${ordem + 1}: informe o nome.`);
  const quantidade = bruto?.quantidade === undefined ? 1 : Number(bruto.quantidade);
  if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > 1_000_000) throw erro(400, `Item ${ordem + 1}: quantidade inválida.`);
  const preco = bruto?.preco_unit_cents !== undefined ? Number(bruto.preco_unit_cents) : centavos(prod?.price);
  if (!Number.isInteger(preco) || preco < 0 || preco > 1e12) throw erro(400, `Item ${ordem + 1}: preço inválido (em centavos).`);
  const bruto_cents = Math.round(preco * quantidade);
  const desconto = bruto?.desconto_cents === undefined ? 0 : Number(bruto.desconto_cents);
  if (!Number.isInteger(desconto) || desconto < 0 || desconto > bruto_cents) throw erro(400, `Item ${ordem + 1}: desconto inválido.`);
  return {
    product_id: productId,
    nome,
    descricao: String(bruto?.descricao || '').slice(0, 2000),
    item_type: String(prod?.item_type || bruto?.item_type || '').slice(0, 30),
    quantidade,
    unidade: String(bruto?.unidade || prod?.unit || 'un').slice(0, 10),
    preco_unit_cents: preco,
    desconto_cents: desconto,
    total_cents: bruto_cents - desconto,
  };
}

export function salvarItens(propostaId, itensBrutos, autor) {
  const p = lerProposta(propostaId);
  exigirRascunho(p);
  if (!Array.isArray(itensBrutos)) throw erro(400, 'Envie a lista de itens.');
  if (itensBrutos.length > MAX_ITENS) throw erro(400, `No máximo ${MAX_ITENS} itens por proposta.`);
  const itens = itensBrutos.map(limparItem);
  const total = itens.reduce((s, i) => s + i.total_cents, 0);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM proposta_itens WHERE proposal_id = ?').run(p.id);
    const ins = db.prepare(
      `INSERT INTO proposta_itens (id, proposal_id, ordem, product_id, nome, descricao, item_type, quantidade, unidade, preco_unit_cents, desconto_cents, total_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    itens.forEach((i, n) => ins.run(uid('pitem'), p.id, n, i.product_id, i.nome, i.descricao, i.item_type, i.quantidade, i.unidade, i.preco_unit_cents, i.desconto_cents, i.total_cents));
    // O valor da proposta passa a ser a soma dos itens (sem itens, fica o valor digitado).
    if (itens.length) db.prepare('UPDATE proposals SET amount = ? WHERE id = ?').run(total / 100, p.id);
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  }
  void autor;
  return detalheDaProposta(p.id);
}

export function salvarCondicoes(propostaId, corpo = {}) {
  const p = lerProposta(propostaId);
  exigirRascunho(p);
  const novo = {};
  if (corpo.escopo_incluido !== undefined) novo.escopo_incluido = String(corpo.escopo_incluido).slice(0, 20000);
  if (corpo.escopo_excluido !== undefined) novo.escopo_excluido = String(corpo.escopo_excluido).slice(0, 20000);
  if (corpo.limite_ajustes !== undefined) {
    const n = corpo.limite_ajustes === null || corpo.limite_ajustes === '' ? null : Number(corpo.limite_ajustes);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 100)) throw erro(400, 'Limite de ajustes: de 0 a 100 (vazio = sem limite).');
    novo.limite_ajustes = n;
  }
  for (const campo of ['validade', 'prazo_entrega']) {
    if (corpo[campo] === undefined) continue;
    const v = String(corpo[campo] || '');
    if (v && !dataValida(v)) throw erro(400, `Data inválida em ${campo === 'validade' ? 'validade' : 'prazo de entrega'} (use AAAA-MM-DD).`);
    novo[campo] = v;
  }
  if (corpo.cond_parcelas !== undefined) {
    const n = Number(corpo.cond_parcelas);
    if (!Number.isInteger(n) || n < 1 || n > 60) throw erro(400, 'Parcelas: de 1 a 60.');
    novo.cond_parcelas = n;
  }
  if (corpo.cond_periodicidade !== undefined) {
    if (!PERIODICIDADES.includes(corpo.cond_periodicidade)) throw erro(400, 'Periodicidade inválida.');
    novo.cond_periodicidade = corpo.cond_periodicidade;
  }
  if (corpo.cond_dia_vencimento !== undefined) {
    const n = corpo.cond_dia_vencimento === null || corpo.cond_dia_vencimento === '' ? null : Number(corpo.cond_dia_vencimento);
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 28)) throw erro(400, 'Dia de vencimento: de 1 a 28.');
    novo.cond_dia_vencimento = n;
  }
  const campos = Object.keys(novo);
  if (campos.length) db.prepare(`UPDATE proposals SET ${campos.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...campos.map((c) => novo[c]), p.id);
  return detalheDaProposta(p.id);
}

/** Copia itens e condições para uma proposta nova (duplicar). */
export function copiarDetalhes(deId, paraId) {
  const p = lerProposta(deId);
  const ins = db.prepare(
    `INSERT INTO proposta_itens (id, proposal_id, ordem, product_id, nome, descricao, item_type, quantidade, unidade, preco_unit_cents, desconto_cents, total_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const i of itensDaProposta(p.id)) ins.run(uid('pitem'), paraId, i.ordem, i.product_id, i.nome, i.descricao, i.item_type, i.quantidade, i.unidade, i.preco_unit_cents, i.desconto_cents, i.total_cents);
  db.prepare(
    `UPDATE proposals SET escopo_incluido = ?, escopo_excluido = ?, limite_ajustes = ?, cond_parcelas = ?, cond_periodicidade = ?, cond_dia_vencimento = ?, prazo_entrega = ? WHERE id = ?`
  ).run(p.escopo_incluido || '', p.escopo_excluido || '', p.limite_ajustes ?? null, p.cond_parcelas || 1, p.cond_periodicidade || 'once', p.cond_dia_vencimento ?? null, p.prazo_entrega || '', paraId);
}

// ── ciclo da proposta ─────────────────────────────────────────────────────
/** Ao enviar: grava a validade (se não tinha) e conta na linha do tempo. */
export function aoEnviarProposta(propostaId, autor) {
  const p = lerProposta(propostaId);
  if (!p.validade) db.prepare('UPDATE proposals SET validade = ? WHERE id = ?').run(somarDias(localDate(), lerAjuste('proposta.validade_dias')), p.id);
  registrarEvento({ clienteId: p.contact_id, entidade: { tipo: 'proposta', id: p.id }, tipo: 'proposta.enviada', resumo: `Proposta "${p.title}" enviada`, autor });
}

export function aoCriarProposta(propostaId, autor) {
  const p = lerProposta(propostaId);
  registrarEvento({ clienteId: p.contact_id, entidade: { tipo: 'proposta', id: p.id }, tipo: 'proposta.criada', resumo: `Proposta "${p.title}" criada`, autor });
}

export function recusarProposta(propostaId, { motivo = '' } = {}, autor = {}) {
  const p = lerProposta(propostaId);
  if (p.status !== 'sent') throw erro(409, 'Só uma proposta enviada pode ser recusada.');
  const m = String(motivo || '').trim().slice(0, 1000);
  db.prepare("UPDATE proposals SET status = 'rejected', recusa_motivo = ? WHERE id = ?").run(m, p.id);
  registrarEvento({ clienteId: p.contact_id, entidade: { tipo: 'proposta', id: p.id }, tipo: 'proposta.recusada', resumo: `Proposta "${p.title}" recusada`, motivo: m, autor });
  return detalheDaProposta(p.id);
}

/** Fotografia de um item no momento da venda: custo e composição do catálogo hoje. */
function fotografar(item) {
  if (!item.product_id) return { custo: null, composicao: [] };
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
  if (!prod) return { custo: null, composicao: [] };
  let composicao = [];
  try {
    composicao = (getProductComponents(prod.id) || []).map((c) => ({
      productId: c.component_product_id,
      nome: c.component_name || '',
      quantidade: c.effective_qty,
      unidade: c.component_unit,
      custoLinha: c.line_cost,
    }));
  } catch {}
  let custo = Number(prod.cost || 0);
  if (['composite', 'kit'].includes(prod.item_type)) {
    try {
      custo = computeCompositeCost(prod.id);
    } catch {}
  }
  return { custo: Math.round(custo * 100), composicao };
}

/**
 * Aceita a proposta e cria o contrato (com fotografia, escopo v1, parcelas e
 * elos). Idempotente: se já foi aceita, devolve o contrato que existe.
 */
export function aceitarProposta(propostaId, { canal = 'manual', quem = '', observacao = '' } = {}, autor = {}) {
  const p0 = lerProposta(propostaId);
  if (p0.status === 'accepted') {
    if (p0.contrato_id) return { ok: true, jaAceita: true, proposta: detalheDaProposta(p0.id), contrato: lerContrato(p0.contrato_id) };
    // Aceita antes da V2 (sem contrato): continua como está.
    return { ok: true, jaAceita: true, proposta: detalheDaProposta(p0.id), contrato: null };
  }
  if (!['draft', 'sent'].includes(p0.status)) throw erro(409, 'Esta proposta foi recusada. Volte para rascunho e envie de novo para poder aceitar.');
  if (!CANAIS_DE_ACEITE.includes(canal)) throw erro(400, 'Canal de aceite inválido.');
  if (p0.status === 'draft' && canal === 'whatsapp') throw erro(409, 'Esta proposta ainda não foi enviada pelo WhatsApp.');
  const hoje = localDate();
  if (p0.validade && p0.validade < hoje) throw erro(409, `Proposta vencida em ${p0.validade.split('-').reverse().join('/')}. Renove a validade antes de aceitar.`);

  const aceite = {
    canal,
    quem: String(quem || '').trim().slice(0, 200),
    observacao: String(observacao || '').trim().slice(0, 1000),
    registradoPor: autor.autorNome || '',
    registradoPorId: autor.autorId || null,
    em: new Date().toISOString(),
  };
  const docType = p0.doc_type || 'proposta';
  if (!GERAM_CONTRATO.includes(docType)) {
    db.prepare("UPDATE proposals SET status = 'accepted', aceite_json = ? WHERE id = ?").run(JSON.stringify(aceite), p0.id);
    registrarEvento({ clienteId: p0.contact_id, entidade: { tipo: 'proposta', id: p0.id }, tipo: 'proposta.aceita', resumo: `"${p0.title}" confirmado`, autor });
    return { ok: true, proposta: detalheDaProposta(p0.id), contrato: null };
  }

  let contratoId = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    // Relê dentro da transação: dois aceites ao mesmo tempo não viram dois contratos.
    const p = lerProposta(propostaId);
    if (p.status === 'accepted') {
      db.exec('ROLLBACK');
      return aceitarProposta(propostaId, { canal, quem, observacao }, autor);
    }
    let itens = itensDaProposta(p.id);
    if (!itens.length) {
      // Proposta da V1 (só título e valor): vira um item só.
      const prod = p.product_id ? db.prepare('SELECT * FROM products WHERE id = ?').get(p.product_id) : null;
      itens = [{ product_id: prod?.id || null, nome: prod?.name || p.title, descricao: '', item_type: prod?.item_type || '', quantidade: 1, unidade: prod?.unit || 'un', preco_unit_cents: centavos(p.amount), desconto_cents: 0, total_cents: centavos(p.amount) }];
    }
    const total = itens.reduce((s, i) => s + i.total_cents, 0);
    const parcelas = Math.max(1, Number(p.cond_parcelas || 1));
    const vendedor = autor.origem === 'pessoa' ? autor : {};
    const criado = createContract(
      {
        title: p.title,
        object: p.escopo_incluido || p.title,
        contact_id: p.contact_id,
        total_cents: total,
        installments: parcelas,
        // 'once' = venda única (parcelada ou não, parcelas mensais); as outras = recorrente.
        periodicity: PERIODICIDADES.includes(p.cond_periodicidade) ? p.cond_periodicidade : 'once',
        start_date: hoje,
        due_day: p.cond_dia_vencimento || lerAjuste('contrato.dia_vencimento'),
        status: 'active',
        owner_name: vendedor.autorNome || '',
        generate_entries: total > 0,
        notes: `Gerado pela proposta "${p.title}".`,
      },
      { actor: autor.autorNome || 'sistema' }
    );
    const contrato = criado.contract;
    contratoId = contrato.id;
    const numero = proximoNumero('contrato', 'CT');
    db.prepare('UPDATE fin_contracts SET numero = ?, proposta_id = ?, vendedor_id = ?, prazo_comprometido = ?, aceite_json = ? WHERE id = ?').run(
      numero,
      p.id,
      vendedor.autorId || null,
      p.prazo_entrega || '',
      JSON.stringify(aceite),
      contrato.id
    );

    const agora = new Date().toISOString();
    const insItem = db.prepare(
      `INSERT INTO contrato_itens (id, contrato_id, ordem, product_id, nome, descricao, item_type, quantidade, unidade, preco_unit_cents, desconto_cents, total_cents, custo_unit_cents, composicao_json, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    itens.forEach((i, n) => {
      const foto = fotografar(i);
      const itemId = uid('citem');
      insItem.run(itemId, contrato.id, n, i.product_id, i.nome, i.descricao, i.item_type, i.quantidade, i.unidade, i.preco_unit_cents, i.desconto_cents, i.total_cents, foto.custo, JSON.stringify(foto.composicao), agora);
      if (i.product_id) ligar({ origem: { tipo: 'produto', id: i.product_id }, destino: { tipo: 'contrato', id: contrato.id }, relacao: 'vendido_em', autor });
    });

    db.prepare(
      `INSERT INTO contrato_escopos (id, contrato_id, versao, incluido, excluido, limite_ajustes, prazo_comprometido, motivo, autor_id, autor_nome, criado_em)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(uid('escopo'), contrato.id, p.escopo_incluido || '', p.escopo_excluido || '', p.limite_ajustes ?? null, p.prazo_entrega || '', 'Escopo da proposta aceita.', autor.autorId || null, autor.autorNome || '', agora);

    db.prepare("UPDATE proposals SET status = 'accepted', aceite_json = ?, contrato_id = ? WHERE id = ?").run(JSON.stringify(aceite), contrato.id, p.id);

    ligar({ origem: { tipo: 'proposta', id: p.id }, destino: { tipo: 'contrato', id: contrato.id }, relacao: 'gerou', autor });
    for (const e of criado.generatedEntries || []) ligar({ origem: { tipo: 'contrato', id: contrato.id }, destino: { tipo: 'parcela', id: e.id }, relacao: 'gerou', autor });

    const quemTxt = aceite.quem ? ` por ${aceite.quem}` : '';
    registrarEvento({
      clienteId: p.contact_id,
      entidade: { tipo: 'proposta', id: p.id },
      tipo: 'proposta.aceita',
      resumo: `Proposta "${p.title}" aceita${quemTxt} (${canal})`,
      depois: aceite,
      autor,
    });
    registrarEvento({
      clienteId: p.contact_id,
      entidade: { tipo: 'contrato', id: contrato.id },
      tipo: 'contrato.criado',
      resumo: `Contrato ${numero} criado: ${(total / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} em ${parcelas}x`,
      depois: { numero, total_cents: total, parcelas, itens: itens.length },
      autor,
    });
    // Itens do catálogo com modelo de processo já abrem o trabalho do cliente.
    criarProcessosDoContrato(contrato.id, autor);
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  }

  // O cliente vai para "Fechado" no funil (fora da transação: o funil tem a dele).
  try {
    const c = db.prepare('SELECT stage FROM contacts WHERE id = ?').get(p0.contact_id);
    if (c && c.stage !== 'fechado') moveKanbanCard({ board: 'commercial', entityId: p0.contact_id, toStage: 'fechado', actor: autor.autorNome || 'sistema', note: 'Proposta aceita: contrato criado.' });
  } catch {}

  return { ok: true, proposta: detalheDaProposta(p0.id), contrato: lerContrato(contratoId) };
}

// ── contratos ─────────────────────────────────────────────────────────────
export function lerContrato(id) {
  const c = db.prepare('SELECT * FROM fin_contracts WHERE id = ?').get(String(id || ''));
  if (!c) throw erro(404, 'Contrato não encontrado.');
  const cliente = c.contact_id ? db.prepare('SELECT id, name, phone FROM contacts WHERE id = ?').get(c.contact_id) : null;
  const parcelas = db
    .prepare("SELECT id, title, status, amount_cents, paid_cents, due_date, installment_no, installment_total FROM fin_entries WHERE contract_id = ? AND status != 'canceled' ORDER BY due_date, installment_no")
    .all(c.id)
    .map((e) => ({ ...e }));
  return {
    ...c,
    aceite: parseJson(c.aceite_json),
    cliente: cliente ? { ...cliente } : null,
    itens: db.prepare('SELECT * FROM contrato_itens WHERE contrato_id = ? ORDER BY ordem').all(c.id).map((i) => ({ ...i, composicao: parseJson(i.composicao_json, []) })),
    escopos: db.prepare('SELECT * FROM contrato_escopos WHERE contrato_id = ? ORDER BY versao DESC').all(c.id).map((e) => ({ ...e })),
    parcelas,
    recebido_cents: parcelas.reduce((s, e) => s + Number(e.paid_cents || 0), 0),
    situacao: situacaoDoContrato(c),
    processos: (() => {
      try {
        return db.prepare('SELECT id, numero, titulo, status, inicio, concluido_em FROM processos WHERE contrato_id = ? ORDER BY criado_em').all(c.id).map((p) => ({ ...p }));
      } catch {
        return [];
      }
    })(),
    renovacao: (() => {
      try {
        const r = db.prepare("SELECT id, data, status, proposta_id FROM pos_venda WHERE contrato_id = ? AND tipo = 'renovacao' ORDER BY criado_em DESC LIMIT 1").get(c.id);
        return r ? { ...r } : null;
      } catch {
        return null;
      }
    })(),
    eventos: eventosDe('contrato', c.id),
    rastro: rastroDe('contrato', c.id),
  };
}

/** Situação para a tela: vigente, vencendo, vencido, encerrado, rascunho. */
export function situacaoDoContrato(c, hoje = localDate()) {
  if (c.status === 'canceled') return 'encerrado';
  if (c.status === 'draft') return 'rascunho';
  if (c.end_date && c.end_date < hoje) return 'vencido';
  const lim = new Date(`${hoje}T12:00:00Z`);
  lim.setUTCDate(lim.getUTCDate() + Number(lerAjuste('carteira.renovacao_dias') || 30));
  if (c.status === 'expiring' || (c.end_date && c.end_date <= lim.toISOString().slice(0, 10))) return 'vencendo';
  return 'vigente';
}

export function listarContratos({ clienteId = null } = {}) {
  const base = listContracts().filter((c) => c.kind !== 'supplier');
  const extra = new Map(db.prepare('SELECT id, numero, proposta_id, prazo_comprometido, vendedor_id FROM fin_contracts').all().map((r) => [r.id, r]));
  let procs = new Map();
  try {
    procs = new Map(db.prepare("SELECT contrato_id, COUNT(*) n, SUM(CASE WHEN status IN ('concluido','cancelado') THEN 0 ELSE 1 END) abertos FROM processos WHERE contrato_id IS NOT NULL GROUP BY contrato_id").all().map((r) => [r.contrato_id, r]));
  } catch {}
  const nomes = new Map(redeDb.prepare('SELECT id, name FROM auth_users').all().map((u) => [u.id, u.name]));
  const hoje = localDate();
  return base
    .filter((c) => !clienteId || c.contact_id === clienteId)
    .map((c) => {
      const x = extra.get(c.id) || {};
      const p = procs.get(c.id);
      return { ...c, ...x, situacao: situacaoDoContrato(c, hoje), vendedorNome: x.vendedor_id ? nomes.get(x.vendedor_id) || null : null, processos: p?.n || 0, processosAbertos: p?.abertos || 0 };
    });
}

/** Encerrar (cancelar) o contrato: exige motivo; parcelas em aberto podem ser canceladas junto. */
export function encerrarContrato(id, { motivo = '', cancelar_parcelas = false } = {}, autor = {}) {
  const c = db.prepare('SELECT * FROM fin_contracts WHERE id = ?').get(String(id || ''));
  if (!c) throw erro(404, 'Contrato não encontrado.');
  if (c.status === 'canceled') throw erro(409, 'Já está encerrado.');
  const m = String(motivo || '').trim();
  if (!m) throw erro(400, 'Diga o motivo do encerramento (fica guardado).');
  const agora = new Date().toISOString();
  let canceladas = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE fin_contracts SET status = 'canceled', notes = TRIM(notes || ?), updated_at = ? WHERE id = ?").run(`\nEncerrado em ${hoje()}: ${m}`, agora, c.id);
    if (cancelar_parcelas) canceladas = db.prepare("UPDATE fin_entries SET status = 'canceled', updated_at = ? WHERE contract_id = ? AND status IN ('planned','pending','overdue') AND COALESCE(paid_cents, 0) = 0").run(agora, c.id).changes;
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  registrarEvento({ clienteId: c.contact_id, entidade: { tipo: 'contrato', id: c.id }, tipo: 'contrato.encerrado', resumo: `Contrato ${c.numero || c.title} encerrado${canceladas ? ` (${canceladas} parcela(s) em aberto cancelada(s))` : ''}`, antes: { status: c.status }, depois: { status: 'canceled' }, motivo: m, autor });
  return { ...lerContrato(c.id), parcelasCanceladas: canceladas };
}

// ── rotas ─────────────────────────────────────────────────────────────────
function responder(res, fn) {
  try {
    res.json(fn());
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Erro ao processar.' });
    if (!e.statusCode) console.error('[contratos]', e);
  }
}

export function registerContratosRoutes(app) {
  app.get('/api/proposals/:id/detalhe', (req, res) => responder(res, () => detalheDaProposta(req.params.id)));
  app.put('/api/proposals/:id/itens', (req, res) => responder(res, () => salvarItens(req.params.id, req.body?.itens, autorDaRequisicao(req))));
  app.patch('/api/proposals/:id/condicoes', (req, res) => responder(res, () => salvarCondicoes(req.params.id, req.body || {})));
  app.post('/api/proposals/:id/aceitar', (req, res) => responder(res, () => aceitarProposta(req.params.id, req.body || {}, autorDaRequisicao(req))));
  app.post('/api/proposals/:id/recusar', (req, res) => responder(res, () => recusarProposta(req.params.id, req.body || {}, autorDaRequisicao(req))));

  app.get('/api/contratos', (req, res) => responder(res, () => ({ contratos: listarContratos({ clienteId: req.query.cliente ? String(req.query.cliente) : null }) })));
  app.get('/api/contratos/:id', (req, res) => responder(res, () => lerContrato(req.params.id)));
  app.post('/api/contratos/:id/encerrar', (req, res) => responder(res, () => encerrarContrato(req.params.id, req.body || {}, autorDaRequisicao(req))));
}
