// Recursos do processo (V2, Fase 4): materiais, compras, despesas, custo real, margem e parcela por etapa.
//
// - Materiais: quando o processo nasce de um item de contrato, a composição fotografada na venda vira
//   a lista de materiais do processo. O que tem no estoque fica reservado; o que falta aparece com
//   sugestão de compra. Material ligado a uma etapa é usado (baixa) quando ela conclui; o resto,
//   quando o processo conclui. Processo cancelado devolve a reserva.
// - Compras: pedido de compra ligado ao processo e a uma etapa, com data prevista do fornecedor.
//   A etapa não conclui antes da compra chegar. Passou da data sem chegar: a etapa trava por
//   "fornecedor" e o responsável é avisado. Chegou: entra no estoque, reserva para o processo e destrava.
// - Despesas: qualquer custo do processo (frete, domínio, terceiro) lançado no Financeiro já ligado.
// - Dinheiro: vendido × recebido × custo previsto × custo real = margem real.
// - Parcela por etapa: "cobrar quando a etapa X concluir": a parcela fica planejada e é liberada
//   (vencimento = conclusão + N dias) quando a etapa termina.
import { db, uid, localDate, naUnidade, unidadeAtualId, aoAbrirUnidade } from './db.mjs';
import { registrarEvento, autorDaRequisicao, aoRegistrarEvento, ligar } from './rastro.mjs';
import { recordStockMovement, createPurchaseOrder, aoMudarCompra, expandConsumptionTree, roundQty } from './catalog-v3.mjs';
import { createFinancialEntry } from './finance-v3.mjs';
import { acaoNaEtapa, antesDeConcluirEtapa } from './processos.mjs';
import { criarAviso } from './avisos.mjs';
import { somarCorridos, dataValida } from './calendario.mjs';
import { idsDasUnidadesAtivas } from './rede.mjs';

aoAbrirUnidade(() => {
  for (const sql of [
    'ALTER TABLE purchase_orders ADD COLUMN processo_id TEXT',
    'ALTER TABLE purchase_orders ADD COLUMN etapa_id TEXT',
    'ALTER TABLE purchase_orders ADD COLUMN previsto_em TEXT',
    'ALTER TABLE purchase_orders ADD COLUMN travou_etapa INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE fin_entries ADD COLUMN processo_id TEXT',
    'ALTER TABLE fin_entries ADD COLUMN etapa_id TEXT',
    'ALTER TABLE fin_entries ADD COLUMN liberar_dias INTEGER',
    'ALTER TABLE fin_entries ADD COLUMN vencimento_original TEXT',
    'ALTER TABLE products ADD COLUMN recorrente INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE products ADD COLUMN recorrencia_dias INTEGER',
  ]) {
    try {
      db.exec(sql);
    } catch {}
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS processo_materiais (
      id TEXT PRIMARY KEY,
      processo_id TEXT NOT NULL,
      etapa_id TEXT,
      product_id TEXT NOT NULL,
      nome TEXT NOT NULL,
      quantidade REAL NOT NULL,
      unidade TEXT NOT NULL DEFAULT 'un',
      custo_unit_cents INTEGER NOT NULL DEFAULT 0,
      controla_estoque INTEGER NOT NULL DEFAULT 1,
      reservado REAL NOT NULL DEFAULT 0,
      consumido REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pendente',
      origem TEXT NOT NULL DEFAULT 'manual',
      criado_por TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_processo_materiais ON processo_materiais (processo_id);
    CREATE INDEX IF NOT EXISTS idx_fin_entries_processo ON fin_entries (processo_id);
    CREATE INDEX IF NOT EXISTS idx_po_processo ON purchase_orders (processo_id);
  `);
});

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const reais = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const centavos = (reaisValor) => Math.round(Number(reaisValor || 0) * 100);
const fmtQtd = (q) => String(roundQty(q)).replace('.', ',');
const SISTEMA = { autorNome: 'ZapFlow', origem: 'sistema' };
const COMPRA_ABERTA = ['draft', 'approved', 'sent'];
const STATUS_COMPRA = { draft: 'Rascunho', approved: 'Aprovada', sent: 'Enviada', received: 'Recebida', canceled: 'Cancelada' };

function processo(id) {
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(String(id || ''));
  if (!p) throw erro(404, 'Processo não encontrado.');
  return p;
}
const aberto = (p) => !['concluido', 'cancelado'].includes(p.status);
function etapaDo(p, etapaId) {
  if (!etapaId) return null;
  const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ? AND processo_id = ?').get(etapaId, p.id);
  if (!e) throw erro(400, 'Etapa não é deste processo.');
  return e;
}
function evento(p, tipo, resumo, extra = {}, autor = SISTEMA) {
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo, resumo: `${p.numero} · ${resumo}`, autor, ...extra });
}

// ── materiais ────────────────────────────────────────────────────────────
function formatarMaterial(m) {
  const prod = db.prepare('SELECT stock, reserved_stock, track_stock FROM products WHERE id = ?').get(m.product_id);
  const livre = prod && prod.track_stock && Number(prod.stock) >= 0 ? roundQty(Number(prod.stock) - Number(prod.reserved_stock || 0)) : null;
  const falta = m.controla_estoque ? Math.max(0, roundQty(m.quantidade - m.reservado - m.consumido)) : 0;
  // Já pedido ao fornecedor para este processo e ainda não chegou.
  const aCaminho = falta
    ? roundQty(db.prepare("SELECT COALESCE(SUM(poi.quantity), 0) q FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.purchase_order_id WHERE po.processo_id = ? AND po.status IN ('draft','approved','sent') AND poi.product_id = ?").get(m.processo_id, m.product_id).q)
    : 0;
  const etapa = m.etapa_id ? db.prepare('SELECT nome FROM processo_etapas WHERE id = ?').get(m.etapa_id)?.nome || null : null;
  return {
    id: m.id,
    productId: m.product_id,
    nome: m.nome,
    quantidade: m.quantidade,
    unidade: m.unidade,
    custoUnitCents: m.custo_unit_cents,
    custoCents: Math.round(m.quantidade * m.custo_unit_cents),
    controlaEstoque: Boolean(m.controla_estoque),
    reservado: m.reservado,
    consumido: m.consumido,
    falta,
    aCaminho,
    livreNoEstoque: livre,
    status: m.status,
    etapaId: m.etapa_id,
    etapa,
    origem: m.origem,
  };
}

function statusDoMaterial(m) {
  if (m.status === 'liberado') return 'liberado';
  if (!m.controla_estoque) return 'sem_estoque';
  if (m.consumido >= m.quantidade - 1e-9) return 'usado';
  if (m.reservado + m.consumido >= m.quantidade - 1e-9) return 'reservado';
  return 'faltando';
}

/** Reserva o que der do estoque livre para este material. Devolve quanto reservou agora. */
function reservarO(m, p, actor = 'sistema') {
  if (!m.controla_estoque || m.status === 'liberado') return 0;
  const precisa = roundQty(m.quantidade - m.reservado - m.consumido);
  if (precisa <= 0) return 0;
  const prod = db.prepare('SELECT stock, reserved_stock FROM products WHERE id = ?').get(m.product_id);
  const livre = Math.max(0, roundQty(Number(prod?.stock || 0) - Number(prod?.reserved_stock || 0)));
  const qtd = roundQty(Math.min(precisa, livre));
  if (qtd <= 0) return 0;
  recordStockMovement({ product_id: m.product_id, movement_type: 'reserve', quantity: qtd, reference_type: 'processo', reference_id: p.id, notes: `Reserva para ${p.numero} (${m.nome})`, actor, skipTransaction: true });
  db.prepare('UPDATE processo_materiais SET reservado = reservado + ? WHERE id = ?').run(qtd, m.id);
  return qtd;
}

function atualizarStatus(id) {
  const m = db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(id);
  db.prepare('UPDATE processo_materiais SET status = ? WHERE id = ?').run(statusDoMaterial(m), id);
}

function emTransacao(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function materiaisDoProcesso(processoId) {
  return db.prepare('SELECT * FROM processo_materiais WHERE processo_id = ? ORDER BY criado_em').all(processoId).map(formatarMaterial);
}

/** Do item do contrato: a composição fotografada na venda (ou o próprio item, se controla estoque). */
export function planejarMateriais(processoId) {
  const p = processo(processoId);
  if (!p.contrato_item_id) return [];
  if (db.prepare("SELECT 1 FROM processo_materiais WHERE processo_id = ? AND origem = 'contrato'").get(p.id)) return materiaisDoProcesso(p.id);
  const item = db.prepare('SELECT * FROM contrato_itens WHERE id = ?').get(p.contrato_item_id);
  if (!item?.product_id) return [];
  let comp = [];
  try {
    comp = JSON.parse(item.composicao_json || '[]');
  } catch {}
  const qtdItem = Number(item.quantidade || 1);
  let linhas = comp
    .filter((c) => c.productId && Number(c.quantidade) > 0)
    .map((c) => ({ productId: c.productId, nome: c.nome, quantidade: roundQty(Number(c.quantidade) * qtdItem), unidade: c.unidade || 'un', custoUnit: Number(c.custoLinha || 0) / Number(c.quantidade || 1) }));
  if (!linhas.length) {
    // Sem composição: o próprio item, se ele tem estoque (ex.: vendeu uma peça física).
    linhas = expandConsumptionTree(item.product_id, qtdItem).map((x) => ({ productId: x.product_id, nome: x.name, quantidade: x.quantity, unidade: x.unit, custoUnit: x.unit_cost }));
  }
  if (!linhas.length) return [];
  const faltando = [];
  emTransacao(() => {
    for (const l of linhas) {
      const prod = db.prepare('SELECT name, track_stock, stock, unit FROM products WHERE id = ?').get(l.productId);
      if (!prod) continue;
      const id = uid('pmat');
      const controla = prod.track_stock && Number(prod.stock) >= 0 ? 1 : 0;
      db.prepare('INSERT INTO processo_materiais (id, processo_id, product_id, nome, quantidade, unidade, custo_unit_cents, controla_estoque, origem, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, p.id, l.productId, l.nome || prod.name, l.quantidade, prod.unit || l.unidade, centavos(l.custoUnit), controla, 'contrato', 'ZapFlow', new Date().toISOString()
      );
      const m = db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(id);
      reservarO(m, p);
      atualizarStatus(id);
      const depois = db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(id);
      if (depois.status === 'faltando') faltando.push(formatarMaterial(depois));
    }
  });
  const lista = materiaisDoProcesso(p.id);
  evento(p, 'materiais.planejados', `materiais da venda: ${lista.length} item(ns)${faltando.length ? `; falta: ${faltando.map((f) => `${f.nome} (${fmtQtd(f.falta)} ${f.unidade})`).join(', ')}` : ', tudo reservado no estoque'}`);
  if (faltando.length) avisarFalta(p, faltando);
  return lista;
}

function avisarFalta(p, faltando) {
  const cliente = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.cliente_id);
  criarAviso({
    chave: `falta:${p.id}:${faltando.map((f) => f.id).join(',')}`,
    tipo: 'falta_material',
    titulo: `Falta material: ${cliente?.name} › ${p.titulo}`,
    texto: `${p.numero} · ${faltando.map((f) => `${f.nome}: faltam ${fmtQtd(f.falta)} ${f.unidade}`).join('; ')}. Abra o processo para criar a compra.`,
    clienteId: p.cliente_id,
    processoId: p.id,
    responsavelId: p.responsavel_id || null,
  });
}

export function adicionarMaterial(processoId, { product_id, quantidade, etapa_id = null } = {}, autor = {}) {
  const p = processo(processoId);
  if (!aberto(p)) throw erro(409, 'Processo encerrado.');
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(String(product_id || ''));
  if (!prod) throw erro(400, 'Escolha o item do catálogo.');
  const qtd = roundQty(Number(quantidade));
  if (!(qtd > 0) || qtd > 1e7) throw erro(400, 'Quantidade inválida.');
  const e = etapaDo(p, etapa_id);
  if (e && ['concluida', 'pulada'].includes(e.status)) throw erro(409, 'Essa etapa já terminou.');
  const id = uid('pmat');
  emTransacao(() => {
    db.prepare('INSERT INTO processo_materiais (id, processo_id, etapa_id, product_id, nome, quantidade, unidade, custo_unit_cents, controla_estoque, origem, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id, p.id, e?.id || null, prod.id, prod.name, qtd, prod.unit || 'un', centavos(prod.cost), prod.track_stock && Number(prod.stock) >= 0 ? 1 : 0, 'manual', autor.autorNome || '', new Date().toISOString()
    );
    reservarO(db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(id), p, autor.autorNome || 'equipe');
    atualizarStatus(id);
  });
  const m = formatarMaterial(db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(id));
  evento(p, 'material.adicionado', `material: ${m.nome} (${fmtQtd(m.quantidade)} ${m.unidade})${e ? ` para "${e.nome}"` : ''}${m.falta ? `; faltam ${fmtQtd(m.falta)}` : m.controlaEstoque ? '; reservado' : ''}`, {}, autor);
  return m;
}

export function editarMaterial(processoId, materialId, { etapa_id, remover = false } = {}, autor = {}) {
  const p = processo(processoId);
  const m = db.prepare('SELECT * FROM processo_materiais WHERE id = ? AND processo_id = ?').get(materialId, p.id);
  if (!m) throw erro(404, 'Material não encontrado.');
  if (m.consumido > 0) throw erro(409, 'Este material já foi usado: não muda mais.');
  if (remover) {
    emTransacao(() => {
      if (m.reservado > 0) recordStockMovement({ product_id: m.product_id, movement_type: 'release', quantity: m.reservado, reference_type: 'processo', reference_id: p.id, notes: `Tirado de ${p.numero}`, actor: autor.autorNome || 'equipe', skipTransaction: true });
      db.prepare('DELETE FROM processo_materiais WHERE id = ?').run(m.id);
    });
    evento(p, 'material.removido', `material removido: ${m.nome}`, {}, autor);
    return null;
  }
  if (etapa_id !== undefined) {
    const e = etapaDo(p, etapa_id || null);
    if (e && ['concluida', 'pulada'].includes(e.status)) throw erro(409, 'Essa etapa já terminou.');
    db.prepare('UPDATE processo_materiais SET etapa_id = ? WHERE id = ?').run(e?.id || null, m.id);
  }
  return formatarMaterial(db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(m.id));
}

/** Baixa no estoque do que está reservado (etapa concluída ou processo concluído). */
function usarMateriais(p, filtro, motivo) {
  const lista = db.prepare(`SELECT * FROM processo_materiais WHERE processo_id = ? AND status != 'liberado' AND ${filtro.sql}`).all(p.id, ...filtro.args);
  const usados = [];
  const faltaram = [];
  emTransacao(() => {
    for (const m of lista) {
      if (!m.controla_estoque) continue;
      reservarO(m, p); // última chance: chegou estoque desde a reserva
      const atual = db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(m.id);
      if (atual.reservado > 0) {
        recordStockMovement({ product_id: m.product_id, movement_type: 'release', quantity: atual.reservado, reference_type: 'processo', reference_id: p.id, notes: motivo, actor: 'sistema', skipTransaction: true });
        recordStockMovement({ product_id: m.product_id, movement_type: 'consume', quantity: atual.reservado, unit_cost: atual.custo_unit_cents / 100, reference_type: 'processo', reference_id: p.id, notes: motivo, actor: 'sistema', skipTransaction: true });
        db.prepare('UPDATE processo_materiais SET consumido = consumido + reservado, reservado = 0 WHERE id = ?').run(m.id);
        usados.push(`${m.nome} (${fmtQtd(atual.reservado)} ${m.unidade})`);
      }
      atualizarStatus(m.id);
      const fim = db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(m.id);
      if (fim.status === 'faltando') faltaram.push(`${m.nome} (${fmtQtd(fim.quantidade - fim.consumido)} ${m.unidade})`);
    }
  });
  if (usados.length || faltaram.length) evento(p, 'materiais.usados', `${motivo}: baixa de ${usados.join(', ') || 'nada'}${faltaram.length ? `; não havia: ${faltaram.join(', ')}` : ''}`);
}

function liberarMateriais(p, motivo) {
  const lista = db.prepare("SELECT * FROM processo_materiais WHERE processo_id = ? AND reservado > 0").all(p.id);
  emTransacao(() => {
    for (const m of lista) {
      recordStockMovement({ product_id: m.product_id, movement_type: 'release', quantity: m.reservado, reference_type: 'processo', reference_id: p.id, notes: motivo, actor: 'sistema', skipTransaction: true });
    }
    db.prepare("UPDATE processo_materiais SET reservado = 0, status = 'liberado' WHERE processo_id = ? AND consumido = 0").run(p.id);
    db.prepare("UPDATE processo_materiais SET reservado = 0 WHERE processo_id = ?").run(p.id);
  });
  if (lista.length) evento(p, 'materiais.liberados', `${motivo}: reserva devolvida ao estoque (${lista.map((m) => m.nome).join(', ')})`);
}

// ── compras ──────────────────────────────────────────────────────────────
function formatarCompra(po) {
  const sup = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(po.supplier_id);
  const itens = db
    .prepare('SELECT poi.*, p.name, p.track_stock, p.stock FROM purchase_order_items poi LEFT JOIN products p ON p.id = poi.product_id WHERE poi.purchase_order_id = ?')
    .all(po.id)
    .map((i) => ({ productId: i.product_id, nome: i.name, quantidade: i.quantity, unidade: i.unit, custoUnitCents: centavos(i.unit_cost), totalCents: centavos(i.total_cost), controlaEstoque: Boolean(i.track_stock && Number(i.stock) >= 0) }));
  const etapa = po.etapa_id ? db.prepare('SELECT nome, status FROM processo_etapas WHERE id = ?').get(po.etapa_id) : null;
  const hoje = localDate();
  return {
    id: po.id,
    fornecedor: sup?.name || '',
    fornecedorId: po.supplier_id,
    status: po.status,
    statusNome: STATUS_COMPRA[po.status] || po.status,
    totalCents: centavos(po.total_amount),
    itens,
    etapaId: po.etapa_id,
    etapa: etapa?.nome || null,
    previstoEm: po.previsto_em,
    atrasada: COMPRA_ABERTA.includes(po.status) && Boolean(po.previsto_em) && po.previsto_em < hoje,
    travouEtapa: Boolean(po.travou_etapa),
    observacao: po.notes,
    criadaEm: po.created_at,
    recebidaEm: po.received_at,
  };
}

export function comprasDoProcesso(processoId) {
  verificarAtrasos(processoId);
  return db.prepare('SELECT * FROM purchase_orders WHERE processo_id = ? ORDER BY created_at DESC').all(processoId).map(formatarCompra);
}

/** O que falta, agrupado pelo fornecedor preferido (ou o mais barato) de cada item. */
export function sugestaoDeCompra(processoId) {
  const p = processo(processoId);
  // O que falta e ainda não foi pedido (compra aberta deste processo já conta).
  const pedido = new Map();
  const faltando = materiaisDoProcesso(p.id)
    .filter((m) => m.falta > 0)
    .map((m) => {
      const ja = pedido.get(m.productId) ?? m.aCaminho;
      const resto = roundQty(Math.max(0, m.falta - ja));
      pedido.set(m.productId, Math.max(0, roundQty(ja - m.falta)));
      return { ...m, falta: resto };
    })
    .filter((m) => m.falta > 0);
  const grupos = new Map();
  const semFornecedor = [];
  for (const m of faltando) {
    const ps = db.prepare('SELECT ps.*, s.name FROM product_suppliers ps JOIN suppliers s ON s.id = ps.supplier_id WHERE ps.product_id = ? ORDER BY ps.is_preferred DESC, ps.purchase_price ASC LIMIT 1').get(m.productId);
    if (!ps) {
      semFornecedor.push({ productId: m.productId, nome: m.nome, quantidade: m.falta, unidade: m.unidade });
      continue;
    }
    const g = grupos.get(ps.supplier_id) || { fornecedorId: ps.supplier_id, fornecedor: ps.name, prazoDias: 0, itens: [] };
    g.prazoDias = Math.max(g.prazoDias, Number(ps.lead_time_days || 0));
    g.itens.push({ productId: m.productId, nome: m.nome, quantidade: Math.max(m.falta, Number(ps.min_order_qty || 0)), unidade: m.unidade, custoUnitCents: centavos(ps.purchase_price), etapaId: m.etapaId });
    grupos.set(ps.supplier_id, g);
  }
  return {
    fornecedores: [...grupos.values()].map((g) => ({ ...g, previstoEm: somarCorridos(localDate(), g.prazoDias || 0) })),
    semFornecedor,
  };
}

export function criarCompraDoProcesso(processoId, { supplier_id, itens = [], etapa_id = null, previsto_em = null, observacao = '' } = {}, autor = {}) {
  const p = processo(processoId);
  if (!aberto(p)) throw erro(409, 'Processo encerrado.');
  const e = etapaDo(p, etapa_id);
  if (e && ['concluida', 'pulada'].includes(e.status)) throw erro(409, 'Essa etapa já terminou.');
  if (previsto_em && !dataValida(previsto_em)) throw erro(400, 'Data prevista inválida.');
  if (!Array.isArray(itens) || !itens.length) throw erro(400, 'Inclua pelo menos um item.');
  const limpos = itens.map((i) => ({ product_id: String(i.product_id || ''), quantity: Number(i.quantidade ?? i.quantity), unit_cost: i.custo_unit_cents !== undefined ? Number(i.custo_unit_cents) / 100 : undefined }));
  for (const i of limpos) {
    if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(i.product_id)) throw erro(400, 'Item do catálogo não encontrado.');
    if (!(i.quantity > 0)) throw erro(400, 'Quantidade inválida.');
  }
  const obs = [`Para ${p.numero} · ${p.titulo}`, String(observacao || '').trim()].filter(Boolean).join(' · ').slice(0, 500);
  const po = createPurchaseOrder({ supplier_id, items: limpos, notes: obs, actor: autor.autorNome || 'equipe' });
  db.prepare('UPDATE purchase_orders SET processo_id = ?, etapa_id = ?, previsto_em = ? WHERE id = ?').run(p.id, e?.id || null, previsto_em || null, po.id);
  ligar({ origem: { tipo: 'processo', id: p.id }, destino: { tipo: 'compra', id: po.id }, relacao: 'gerou', autor });
  const c = formatarCompra(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id));
  evento(p, 'compra.criada', `compra com ${c.fornecedor} (${reais(c.totalCents)})${e ? ` para "${e.nome}"` : ''}${previsto_em ? `, chega até ${dataBr(previsto_em)}` : ''}: ${c.itens.map((i) => `${fmtQtd(i.quantidade)} ${i.unidade} ${i.nome}`).join(', ')}`, { depois: { compraId: po.id } }, autor);
  return c;
}

export function mudarPrevisaoDaCompra(processoId, compraId, { previsto_em, motivo = '' } = {}, autor = {}) {
  const p = processo(processoId);
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ? AND processo_id = ?').get(compraId, p.id);
  if (!po) throw erro(404, 'Compra não encontrada neste processo.');
  if (!COMPRA_ABERTA.includes(po.status)) throw erro(409, 'Compra já encerrada.');
  if (!dataValida(previsto_em)) throw erro(400, 'Data inválida.');
  db.prepare('UPDATE purchase_orders SET previsto_em = ? WHERE id = ?').run(previsto_em, po.id);
  evento(p, 'compra.prevista', `fornecedor ${db.prepare('SELECT name FROM suppliers WHERE id = ?').get(po.supplier_id)?.name}: chegada ${dataBr(po.previsto_em) || 'sem data'} → ${dataBr(previsto_em)}`, { motivo: String(motivo || '').slice(0, 500) || null }, autor);
  // Nova data no futuro e a trava foi nossa: destrava.
  if (po.travou_etapa && previsto_em >= localDate()) destravar(p, po, 'nova data do fornecedor');
  return formatarCompra(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po.id));
}

function motivoDaTrava(po) {
  const sup = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(po.supplier_id)?.name || 'fornecedor';
  return `Esperando a compra de ${sup} (prevista para ${dataBr(po.previsto_em)})`;
}

function destravar(p, po, porque) {
  db.prepare('UPDATE purchase_orders SET travou_etapa = 0 WHERE id = ?').run(po.id);
  const e = po.etapa_id ? db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(po.etapa_id) : null;
  const pAtual = processo(p.id);
  if (e && e.status === 'bloqueada' && e.bloqueio_tipo === 'fornecedor' && String(e.bloqueio_motivo).startsWith('Esperando a compra de') && pAtual.status !== 'pausado') {
    acaoNaEtapa(p.id, e.id, { acao: 'desbloquear' }, { ...SISTEMA, autorNome: `ZapFlow (${porque})` });
  }
}

/** Compra que passou da data sem chegar trava a etapa por fornecedor (uma vez) e avisa. */
export function verificarAtrasos(processoId = null) {
  const hoje = localDate();
  const lista = db
    .prepare(`SELECT * FROM purchase_orders WHERE processo_id IS NOT NULL ${processoId ? 'AND processo_id = ?' : ''} AND status IN ('draft','approved','sent') AND previsto_em IS NOT NULL AND previsto_em < ? AND travou_etapa = 0 AND etapa_id IS NOT NULL`)
    .all(...(processoId ? [processoId, hoje] : [hoje]));
  let n = 0;
  for (const po of lista) {
    const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(po.processo_id);
    const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(po.etapa_id);
    if (!p || !aberto(p) || p.status === 'pausado' || !e || !['nao_iniciada', 'andamento'].includes(e.status)) continue;
    try {
      acaoNaEtapa(p.id, e.id, { acao: 'bloquear', tipo: 'fornecedor', motivo: motivoDaTrava(po) }, SISTEMA);
      db.prepare('UPDATE purchase_orders SET travou_etapa = 1 WHERE id = ?').run(po.id);
      n += 1;
      const cliente = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.cliente_id);
      criarAviso({ chave: `compra-atrasada:${po.id}`, tipo: 'compra_atrasada', titulo: `Fornecedor atrasou: ${cliente?.name} › ${e.nome}`, texto: `${p.numero} · ${motivoDaTrava(po)}. A etapa travou; cobre o fornecedor ou mude a data prevista.`, clienteId: p.cliente_id, processoId: p.id, responsavelId: p.responsavel_id || null });
    } catch (err) {
      console.warn('[recursos] trava de compra', err.message);
    }
  }
  return n;
}

aoMudarCompra(({ poId, mudanca }) => {
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
  if (!po?.processo_id) return;
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(po.processo_id);
  if (!p) return;
  const sup = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(po.supplier_id)?.name || 'fornecedor';
  if (mudanca === 'recebida') {
    if (po.finance_entry_id) db.prepare('UPDATE fin_entries SET processo_id = ?, etapa_id = ?, contact_id = COALESCE(contact_id, ?) WHERE id = ?').run(p.id, po.etapa_id, p.cliente_id, po.finance_entry_id);
    // O que chegou e faz falta neste processo fica reservado para ele, com o custo da compra.
    const reservados = [];
    if (aberto(p)) {
      emTransacao(() => {
        for (const it of db.prepare('SELECT * FROM purchase_order_items WHERE purchase_order_id = ?').all(po.id)) {
          for (const m of db.prepare("SELECT * FROM processo_materiais WHERE processo_id = ? AND product_id = ? AND status = 'faltando'").all(p.id, it.product_id)) {
            if (Number(it.unit_cost) > 0) db.prepare('UPDATE processo_materiais SET custo_unit_cents = ? WHERE id = ?').run(centavos(it.unit_cost), m.id);
            const q = reservarO(db.prepare('SELECT * FROM processo_materiais WHERE id = ?').get(m.id), p);
            atualizarStatus(m.id);
            if (q) reservados.push(`${m.nome} (${fmtQtd(q)})`);
          }
        }
      });
    }
    evento(p, 'compra.recebida', `chegou a compra de ${sup}${reservados.length ? `; reservado: ${reservados.join(', ')}` : ''}`, { depois: { compraId: po.id } });
    if (aberto(p)) destravar(p, po, 'compra chegou');
    const cliente = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.cliente_id);
    criarAviso({ chave: `compra-chegou:${po.id}`, tipo: 'compra_chegou', titulo: `Chegou: compra de ${sup} › ${cliente?.name}`, texto: `${p.numero} · ${p.titulo}${po.etapa_id ? ' · a etapa pode seguir' : ''}`, clienteId: p.cliente_id, processoId: p.id, responsavelId: p.responsavel_id || null });
  } else if (mudanca === 'cancelada') {
    evento(p, 'compra.cancelada', `compra de ${sup} cancelada`);
    if (aberto(p) && po.travou_etapa) destravar(p, po, 'compra cancelada');
  }
});

antesDeConcluirEtapa(({ etapa }) => {
  const abertas = db.prepare("SELECT po.id, s.name FROM purchase_orders po LEFT JOIN suppliers s ON s.id = po.supplier_id WHERE po.etapa_id = ? AND po.status IN ('draft','approved','sent')").all(etapa.id);
  if (!abertas.length) return null;
  return `Esperando a compra de ${abertas.map((c) => c.name || 'fornecedor').join(', ')}: receba a compra (ou cancele) antes de concluir.`;
});

// ── despesas ─────────────────────────────────────────────────────────────
export function lancarDespesa(processoId, { titulo, valor_cents, vencimento = null, pago = false, etapa_id = null } = {}, autor = {}) {
  const p = processo(processoId);
  const t = String(titulo || '').trim().slice(0, 160);
  if (!t) throw erro(400, 'Diga o que foi (ex.: frete, domínio, terceirizado).');
  const v = Math.round(Number(valor_cents));
  if (!(v > 0) || v > 1e11) throw erro(400, 'Valor inválido.');
  if (vencimento && !dataValida(vencimento)) throw erro(400, 'Vencimento inválido.');
  const e = etapaDo(p, etapa_id);
  const r = createFinancialEntry(
    {
      entry_type: 'expense',
      status: pago ? 'paid' : 'pending',
      title: `${t} · ${p.numero}`,
      description: `Custo do processo ${p.numero} (${p.titulo})`,
      amount_cents: v,
      cost_type: 'direct',
      contact_id: p.cliente_id,
      contract_id: p.contrato_id || null,
      origin_type: 'project',
      origin_ref_id: p.id,
      competence_date: localDate(),
      due_date: vencimento || localDate(),
    },
    { actor: autor.autorNome || 'equipe' }
  );
  const ids = (r.entries || []).map((x) => x.id);
  for (const id of ids) db.prepare('UPDATE fin_entries SET processo_id = ?, etapa_id = ? WHERE id = ?').run(p.id, e?.id || null, id);
  evento(p, 'despesa.lancada', `custo lançado: ${t} (${reais(v)})${e ? ` em "${e.nome}"` : ''}`, {}, autor);
  return { ids };
}

// ── parcela por etapa ────────────────────────────────────────────────────
function parcelasDoProcesso(p) {
  // Parcelas do processo: ligadas a ele, ou do contrato dele quando o contrato só tem este processo.
  const unico = p.contrato_id && db.prepare("SELECT COUNT(*) n FROM processos WHERE contrato_id = ? AND status != 'cancelado'").get(p.contrato_id).n <= 1;
  return db
    .prepare(
      `SELECT * FROM fin_entries WHERE entry_type = 'income' AND status NOT IN ('canceled') AND (processo_id = ? ${unico ? 'OR (contract_id = ? AND processo_id IS NULL)' : ''}) ORDER BY due_date`
    )
    .all(...(unico ? [p.id, p.contrato_id] : [p.id]));
}

export function ligarParcela(processoId, entryId, { etapa_id = null, dias = 0 } = {}, autor = {}) {
  const p = processo(processoId);
  const f = parcelasDoProcesso(p).find((x) => x.id === entryId);
  if (!f) throw erro(404, 'Parcela não é deste processo.');
  if (Number(f.paid_cents) > 0 || ['paid', 'partial', 'refunded'].includes(f.status)) throw erro(409, 'Parcela já (parcialmente) paga: não muda.');
  const valor = reais(Number(f.amount_cents) - Number(f.discount_cents || 0));
  if (!etapa_id) {
    if (!f.etapa_id) return parcelaFormatada(f);
    const venc = f.vencimento_original || f.due_date;
    db.prepare("UPDATE fin_entries SET etapa_id = NULL, liberar_dias = NULL, status = ?, due_date = ?, updated_at = ? WHERE id = ?").run(venc < localDate() ? 'overdue' : 'pending', venc, new Date().toISOString(), f.id);
    evento(p, 'parcela.desligada', `parcela de ${valor} volta a vencer em ${dataBr(venc)} (não espera mais etapa)`, {}, autor);
    return parcelaFormatada(db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(f.id));
  }
  const e = etapaDo(p, etapa_id);
  if (['concluida', 'pulada'].includes(e.status)) throw erro(409, 'Essa etapa já terminou: cobre direto no Financeiro.');
  const d = Math.round(Number(dias || 0));
  if (!Number.isInteger(d) || d < 0 || d > 365) throw erro(400, 'Dias depois da etapa: 0 a 365.');
  db.prepare("UPDATE fin_entries SET processo_id = ?, etapa_id = ?, liberar_dias = ?, vencimento_original = COALESCE(vencimento_original, due_date), status = 'planned', updated_at = ? WHERE id = ?").run(p.id, e.id, d, new Date().toISOString(), f.id);
  ligar({ origem: { tipo: 'etapa', id: e.id }, destino: { tipo: 'parcela', id: f.id }, relacao: 'libera', autor });
  evento(p, 'parcela.ligada', `parcela de ${valor} só vence quando "${e.nome}" concluir${d ? ` (+${d} dia(s))` : ''}`, {}, autor);
  return parcelaFormatada(db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(f.id));
}

function liberarParcelas(p, etapa, comoTerminou) {
  const lista = db.prepare("SELECT * FROM fin_entries WHERE etapa_id = ? AND status = 'planned' AND entry_type = 'income'").all(etapa.id);
  if (!lista.length) return;
  const hoje = localDate();
  const cliente = db.prepare('SELECT name FROM contacts WHERE id = ?').get(p.cliente_id);
  for (const f of lista) {
    const venc = somarCorridos(hoje, Number(f.liberar_dias || 0));
    db.prepare("UPDATE fin_entries SET status = 'pending', due_date = ?, updated_at = ? WHERE id = ?").run(venc, new Date().toISOString(), f.id);
    const valor = reais(Number(f.amount_cents) - Number(f.discount_cents || 0));
    evento(p, 'parcela.liberada', `"${etapa.nome}" ${comoTerminou}: parcela de ${valor} liberada, vence em ${dataBr(venc)}`, { depois: { parcelaId: f.id } });
    criarAviso({ chave: `parcela-liberada:${f.id}`, tipo: 'parcela_liberada', titulo: `Pode cobrar: ${cliente?.name} · ${valor}`, texto: `${p.numero} · "${etapa.nome}" ${comoTerminou}. Vencimento: ${dataBr(venc)}.`, clienteId: p.cliente_id, processoId: p.id, responsavelId: p.responsavel_id || null });
  }
}

function parcelaFormatada(f) {
  const etapa = f.etapa_id ? db.prepare('SELECT nome, status FROM processo_etapas WHERE id = ?').get(f.etapa_id) : null;
  return {
    id: f.id,
    titulo: f.title,
    valorCents: Number(f.amount_cents) - Number(f.discount_cents || 0),
    pagoCents: Number(f.paid_cents || 0),
    vencimento: f.due_date,
    status: f.status,
    etapaId: f.etapa_id,
    etapa: etapa?.nome || null,
    liberarDias: f.liberar_dias,
    parcela: f.installment_total > 1 ? `${f.installment_no}/${f.installment_total}` : null,
  };
}

// ── dinheiro do processo ─────────────────────────────────────────────────
export function dinheiroDoProcesso(processoId) {
  const p = processo(processoId);
  const item = p.contrato_item_id ? db.prepare('SELECT * FROM contrato_itens WHERE id = ?').get(p.contrato_item_id) : null;
  const parcelas = parcelasDoProcesso(p);
  const unico = p.contrato_id && db.prepare("SELECT COUNT(*) n FROM processos WHERE contrato_id = ? AND status != 'cancelado'").get(p.contrato_id).n <= 1;
  const contrato = p.contrato_id ? db.prepare('SELECT total_cents FROM fin_contracts WHERE id = ?').get(p.contrato_id) : null;
  const negociado = db.prepare("SELECT COALESCE(SUM(valor_cents), 0) v FROM negociacoes WHERE processo_id = ? AND status = 'aceita'").get(p.id).v;
  // Vendido: o item do contrato; sem item, o contrato inteiro se o processo é o único dele.
  const base = item ? Number(item.total_cents) : unico && contrato ? Number(contrato.total_cents) : 0;
  const vendidoCents = base + Number(negociado);
  const recebidoCents = parcelas.reduce((s, f) => s + Number(f.paid_cents || 0), 0);
  const parcelasCents = parcelas.reduce((s, f) => s + Number(f.amount_cents) - Number(f.discount_cents || 0), 0);
  const custoPrevistoCents = item && item.custo_unit_cents !== null ? Math.round(Number(item.custo_unit_cents) * Number(item.quantidade || 1)) : null;

  const materiais = materiaisDoProcesso(p.id);
  const materiaisCents = materiais.filter((m) => m.status !== 'liberado').reduce((s, m) => s + Math.round((m.controlaEstoque ? m.reservado + m.consumido : m.quantidade) * m.custoUnitCents), 0);
  const materiaisPrevistosCents = materiais.filter((m) => m.status !== 'liberado').reduce((s, m) => s + m.custoCents, 0);
  // Compras de itens sem estoque (serviço, domínio...) entram direto como custo. As de material
  // viram estoque e contam pelo material (não conta duas vezes).
  const comprasServicoCents = db
    .prepare("SELECT COALESCE(SUM(poi.total_cost), 0) v FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.purchase_order_id JOIN products pr ON pr.id = poi.product_id WHERE po.processo_id = ? AND po.status = 'received' AND (pr.track_stock = 0 OR pr.stock < 0)")
    .get(p.id).v;
  const despesasCents = db.prepare("SELECT COALESCE(SUM(amount_cents - discount_cents), 0) v FROM fin_entries WHERE processo_id = ? AND entry_type = 'expense' AND status != 'canceled' AND origin_type != 'restock'").get(p.id).v;
  // Horas da equipe no processo (com as extras já pelo adicional): horas.mjs.
  let horas = { v: 0, m: 0, x: 0 };
  try {
    horas = db.prepare("SELECT COALESCE(SUM(custo_cents), 0) v, COALESCE(SUM(minutos), 0) m, COALESCE(SUM(extra_minutos), 0) x FROM apontamentos WHERE processo_id = ? AND status = 'ok'").get(p.id);
  } catch {}
  const custoRealCents = materiaisCents + centavos(comprasServicoCents) + Number(despesasCents) + Number(horas.v);
  const margemCents = vendidoCents - custoRealCents;
  return {
    vendidoCents,
    negociadoCents: Number(negociado),
    parcelasCents,
    recebidoCents,
    aReceberCents: Math.max(0, parcelasCents - recebidoCents),
    custoPrevistoCents: custoPrevistoCents ?? (materiaisPrevistosCents || null),
    custoRealCents,
    custo: { materiaisCents, comprasCents: centavos(comprasServicoCents), despesasCents: Number(despesasCents), horasCents: Number(horas.v), horasMinutos: Number(horas.m), extraMinutos: Number(horas.x) },
    margemCents,
    margemPct: vendidoCents > 0 ? Math.round((margemCents / vendidoCents) * 1000) / 10 : null,
    margemPrevistaPct: vendidoCents > 0 && custoPrevistoCents !== null ? Math.round(((vendidoCents - custoPrevistoCents) / vendidoCents) * 1000) / 10 : null,
    parcelas: parcelas.map(parcelaFormatada),
    despesas: db.prepare("SELECT id, title, amount_cents, due_date, status FROM fin_entries WHERE processo_id = ? AND entry_type = 'expense' AND status != 'canceled' AND origin_type != 'restock' ORDER BY created_at DESC LIMIT 50").all(p.id).map((d) => ({ id: d.id, titulo: d.title, valorCents: d.amount_cents, vencimento: d.due_date, status: d.status })),
  };
}

// ── reações aos eventos do processo ──────────────────────────────────────
aoRegistrarEvento((ev) => {
  if (ev.entidade?.tipo !== 'processo') return;
  const tipos = ['processo.criado', 'etapa.concluida', 'etapa.pulada', 'processo.concluido', 'processo.cancelado'];
  if (!tipos.includes(ev.tipo)) return;
  const unidade = unidadeAtualId();
  const processoId = ev.entidade.id;
  const etapaId = ev.depois?.etapaId;
  setImmediate(() =>
    naUnidade(unidade, () => {
      try {
        const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(processoId);
        if (!p) return;
        if (ev.tipo === 'processo.criado') planejarMateriais(p.id);
        if (ev.tipo === 'etapa.concluida' || ev.tipo === 'etapa.pulada') {
          const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(etapaId);
          if (!e) return;
          liberarParcelas(p, e, ev.tipo === 'etapa.concluida' ? 'concluída' : 'saiu do cronograma');
          if (ev.tipo === 'etapa.concluida') usarMateriais(p, { sql: 'etapa_id = ?', args: [e.id] }, `"${e.nome}" concluída`);
          else db.prepare('UPDATE processo_materiais SET etapa_id = NULL WHERE etapa_id = ?').run(e.id); // fica para o fim do processo
        }
        if (ev.tipo === 'processo.concluido') usarMateriais(p, { sql: '1 = 1', args: [] }, 'processo concluído');
        if (ev.tipo === 'processo.cancelado') liberarMateriais(p, 'processo cancelado');
      } catch (e) {
        console.warn('[recursos]', ev.tipo, e.message);
      }
    })
  );
});

export function iniciarRodadaDeRecursos() {
  if (process.env.NODE_ENV === 'test') return;
  const rodar = () => {
    for (const id of idsDasUnidadesAtivas()) {
      try {
        naUnidade(id, () => verificarAtrasos());
      } catch (e) {
        console.warn('[recursos] unidade', id, e.message);
      }
    }
  };
  setTimeout(rodar, 90_000).unref?.();
  setInterval(rodar, 30 * 60_000).unref?.();
}

// ── catálogo: o que acontece quando é vendido ────────────────────────────
export function quandoVendido(productId) {
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(String(productId || ''));
  if (!prod) throw erro(404, 'Item não encontrado.');
  const modelo = prod.processo_modelo_id ? db.prepare('SELECT id, nome, versao FROM processo_modelos WHERE id = ?').get(prod.processo_modelo_id) : null;
  const materiais = db
    .prepare('SELECT pc.quantity, pc.unit, p.name, p.cost FROM product_components pc JOIN products p ON p.id = pc.component_product_id WHERE pc.parent_product_id = ? ORDER BY pc.created_at')
    .all(prod.id)
    .map((m) => ({ nome: m.name, quantidade: m.quantity, unidade: m.unit, custoUnitCents: centavos(m.cost) }));
  const fornecedores = db
    .prepare('SELECT s.name, ps.purchase_price, ps.lead_time_days, ps.is_preferred FROM product_suppliers ps JOIN suppliers s ON s.id = ps.supplier_id WHERE ps.product_id = ? ORDER BY ps.is_preferred DESC, ps.purchase_price')
    .all(prod.id)
    .map((f) => ({ nome: f.name, precoCents: centavos(f.purchase_price), prazoDias: f.lead_time_days, preferido: Boolean(f.is_preferred) }));
  return {
    productId: prod.id,
    nome: prod.name,
    modelo: modelo ? { id: modelo.id, nome: modelo.nome } : null,
    modelos: db.prepare('SELECT id, nome FROM processo_modelos WHERE arquivado = 0 ORDER BY nome').all(),
    materiais,
    fornecedores,
    controlaEstoque: Boolean(prod.track_stock && Number(prod.stock) >= 0),
    recorrente: Boolean(prod.recorrente),
    recorrenciaDias: prod.recorrencia_dias,
  };
}

export function salvarQuandoVendido(productId, { modelo_id, recorrente, recorrencia_dias } = {}, autor = {}) {
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(String(productId || ''));
  if (!prod) throw erro(404, 'Item não encontrado.');
  if (modelo_id !== undefined) {
    if (modelo_id && !db.prepare('SELECT 1 FROM processo_modelos WHERE id = ? AND arquivado = 0').get(modelo_id)) throw erro(400, 'Modelo não encontrado.');
    db.prepare('UPDATE products SET processo_modelo_id = ? WHERE id = ?').run(modelo_id || null, prod.id);
  }
  if (recorrente !== undefined) {
    const dias = recorrente ? Math.round(Number(recorrencia_dias ?? 30)) : null;
    if (recorrente && (!Number.isInteger(dias) || dias < 1 || dias > 3650)) throw erro(400, 'Recorrência: de 1 a 3650 dias.');
    db.prepare('UPDATE products SET recorrente = ?, recorrencia_dias = ? WHERE id = ?').run(recorrente ? 1 : 0, dias, prod.id);
  }
  void autor;
  return quandoVendido(prod.id);
}

// ── rotas ────────────────────────────────────────────────────────────────
export function registerRecursosRoutes(app) {
  const responder = (res, fn, status = 200) => {
    try {
      res.status(status).json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha.' });
    }
  };
  // Materiais: quem toca o processo.
  app.get('/api/processos/:id/materiais', (req, res) => responder(res, () => ({ materiais: materiaisDoProcesso(processo(req.params.id).id) })));
  app.post('/api/processos/:id/materiais', (req, res) => responder(res, () => adicionarMaterial(req.params.id, req.body || {}, autorDaRequisicao(req)), 201));
  app.post('/api/processos/:id/materiais/:mid', (req, res) => responder(res, () => ({ material: editarMaterial(req.params.id, req.params.mid, req.body || {}, autorDaRequisicao(req)) })));
  // Compras: quem compra (módulo Catálogo e estoque).
  app.get('/api/processos/:id/compras', (req, res) => responder(res, () => ({ compras: comprasDoProcesso(processo(req.params.id).id), sugestao: sugestaoDeCompra(req.params.id) })));
  app.post('/api/processos/:id/compras', (req, res) => responder(res, () => criarCompraDoProcesso(req.params.id, req.body || {}, autorDaRequisicao(req)), 201));
  app.post('/api/processos/:id/compras/:cid/previsao', (req, res) => responder(res, () => mudarPrevisaoDaCompra(req.params.id, req.params.cid, req.body || {}, autorDaRequisicao(req))));
  // Dinheiro: quem vê o financeiro.
  app.get('/api/processos/:id/dinheiro', (req, res) => responder(res, () => dinheiroDoProcesso(req.params.id)));
  app.post('/api/processos/:id/dinheiro/despesas', (req, res) => responder(res, () => lancarDespesa(req.params.id, req.body || {}, autorDaRequisicao(req)), 201));
  app.post('/api/processos/:id/dinheiro/parcelas/:fid', (req, res) => responder(res, () => ligarParcela(req.params.id, req.params.fid, req.body || {}, autorDaRequisicao(req))));
  // Catálogo: o que acontece quando o item é vendido.
  app.get('/api/catalog/quando-vendido/:pid', (req, res) => responder(res, () => quandoVendido(req.params.pid)));
  app.put('/api/catalog/quando-vendido/:pid', (req, res) => responder(res, () => salvarQuandoVendido(req.params.pid, req.body || {}, autorDaRequisicao(req))));
}
