/**
 * ZapFlow Financeiro 3.0 — Núcleo Financeiro Unificado, Contratos, Projetos,
 * Fluxo de Caixa, DRE Gerencial, Pix Evoluído, Rentabilidade (Campanhas/Projetos/Agentes/Clientes)
 * e Importador/Conciliador CSV / XLSX / OFX.
 *
 * Precisão monetária: todos os valores armazenados e agregados em centavos inteiros.
 */
import crypto from 'node:crypto';
import { gradeDoXlsx } from './tracking-importer.mjs';
import path from 'node:path';
import { db, localDate, localDay, uid, aoAbrirUnidade, naRequisicao } from './db.mjs';
import {
  fromCents,
  getAgentProfitability,
  getAiUsageAnalytics,
  getBudgetStatuses,
  getConsultationCostAnalysis,
  getFxRate,
  microToBrl,
  toCents,
} from './ai-metering.mjs';
import { buildCampaignFinancialMetrics, computeAttribution } from './tracking-v3.mjs';

export function initFinanceV3Schema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fin_accounts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'checking', -- 'checking' | 'cash' | 'card' | 'wallet' | 'pix'
      currency TEXT NOT NULL DEFAULT 'BRL',
      initial_balance_cents INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fin_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'expense', -- 'income' | 'expense'
      cost_type TEXT NOT NULL DEFAULT 'operational', -- 'revenue' | 'deduction' | 'direct' | 'fixed' | 'variable' | 'operational' | 'tax'
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS fin_cost_centers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'project', -- 'project' | 'cost_center' | 'department'
      contact_id TEXT,
      contract_id TEXT,
      budget_cents INTEGER NOT NULL DEFAULT 0,
      allocation_rule TEXT NOT NULL DEFAULT 'direct', -- 'direct' | 'equal' | 'revenue_share'
      shared_expense_share_pct REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'paused' | 'completed' | 'canceled'
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fin_contracts (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'client', -- 'client' | 'supplier'
      title TEXT NOT NULL,
      object TEXT NOT NULL DEFAULT '',
      contact_id TEXT,
      supplier_id TEXT,
      project_id TEXT,
      total_cents INTEGER NOT NULL DEFAULT 0,
      recurring_cents INTEGER NOT NULL DEFAULT 0,
      periodicity TEXT NOT NULL DEFAULT 'monthly', -- 'once' | 'monthly' | 'quarterly' | 'yearly'
      installments INTEGER NOT NULL DEFAULT 1,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL DEFAULT '',
      due_day INTEGER NOT NULL DEFAULT 10,
      auto_renew INTEGER NOT NULL DEFAULT 0,
      readjustment_index TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active', -- 'draft' | 'active' | 'expiring' | 'expired' | 'canceled'
      owner_name TEXT NOT NULL DEFAULT '',
      generate_entries INTEGER NOT NULL DEFAULT 1,
      linked_order_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      attachment_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fin_entries (
      id TEXT PRIMARY KEY,
      entry_type TEXT NOT NULL, -- 'income' | 'expense' | 'transfer_out' | 'transfer_in'
      status TEXT NOT NULL DEFAULT 'pending', -- 'planned' | 'pending' | 'partial' | 'paid' | 'overdue' | 'canceled' | 'refunded'
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category_id TEXT,
      category_name TEXT NOT NULL DEFAULT 'Geral',
      cost_type TEXT NOT NULL DEFAULT 'operational', -- 'revenue' | 'deduction' | 'direct' | 'fixed' | 'variable' | 'operational' | 'tax' | 'transfer'
      account_id TEXT,
      transfer_group_id TEXT,
      cost_center_id TEXT,
      project_id TEXT,
      contact_id TEXT,
      supplier_id TEXT,
      order_id TEXT,
      contract_id TEXT,
      campaign_id TEXT,
      agent_id TEXT,
      origin_type TEXT NOT NULL DEFAULT 'manual', -- 'order'|'contract'|'campaign'|'agent'|'ai_usage'|'supplier'|'api'|'project'|'manual'|'import'|'pix'|'restock'|'transfer'
      origin_ref_id TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      paid_cents INTEGER NOT NULL DEFAULT 0,
      discount_cents INTEGER NOT NULL DEFAULT 0,
      fee_cents INTEGER NOT NULL DEFAULT 0,
      tax_cents INTEGER NOT NULL DEFAULT 0,
      refunded_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'BRL',
      fx_rate REAL NOT NULL DEFAULT 1,
      competence_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      paid_at TEXT,
      installment_no INTEGER NOT NULL DEFAULT 1,
      installment_total INTEGER NOT NULL DEFAULT 1,
      recurrence_rule TEXT NOT NULL DEFAULT 'none', -- 'none'|'weekly'|'monthly'|'quarterly'|'yearly'
      recurrence_group_id TEXT,
      is_shared INTEGER NOT NULL DEFAULT 0,
      attachment_name TEXT NOT NULL DEFAULT '',
      attachment_mime TEXT NOT NULL DEFAULT '',
      dedupe_hash TEXT,
      import_id TEXT,
      reconciled INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_fin_entries_dates ON fin_entries(due_date, competence_date);
    CREATE INDEX IF NOT EXISTS idx_fin_entries_origin ON fin_entries(origin_type, origin_ref_id);
    CREATE INDEX IF NOT EXISTS idx_fin_entries_dedupe ON fin_entries(dedupe_hash);
    CREATE INDEX IF NOT EXISTS idx_fin_entries_type_status ON fin_entries(entry_type, status);

    CREATE TABLE IF NOT EXISTS fin_entry_payments (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'payment', -- 'payment' | 'refund'
      amount_cents INTEGER NOT NULL DEFAULT 0,
      account_id TEXT,
      method TEXT NOT NULL DEFAULT 'pix',
      paid_at TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL,
      FOREIGN KEY (entry_id) REFERENCES fin_entries(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS fin_pix_charges (
      id TEXT PRIMARY KEY,
      entry_id TEXT,
      order_id TEXT,
      contact_id TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      paid_cents INTEGER NOT NULL DEFAULT 0,
      pix_key TEXT NOT NULL,
      br_code TEXT NOT NULL DEFAULT '',
      txid TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'qr_generated', -- 'created'|'qr_generated'|'pending'|'partial'|'confirmed'|'overdue'|'refunded'
      due_date TEXT,
      confirmed_at TEXT,
      confirmation_source TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fin_imports (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'csv',
      file_hash TEXT NOT NULL,
      account_id TEXT,
      total_rows INTEGER NOT NULL DEFAULT 0,
      valid_rows INTEGER NOT NULL DEFAULT 0,
      duplicate_rows INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'committed', -- 'committed' | 'reverted'
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fin_audit_log (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'owner',
      before_json TEXT NOT NULL DEFAULT '{}',
      after_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);

  seedFinanceDefaults();
  migrateLegacyFinanceToV3();
}

export function logFinanceAudit(entityType, entityId, action, { actor = 'owner', before = {}, after = {} } = {}) {
  try {
    db.prepare(
      `INSERT INTO fin_audit_log (id, entity_type, entity_id, action, actor, before_json, after_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(uid('faud'), entityType, entityId, action, actor, JSON.stringify(before || {}), JSON.stringify(after || {}), new Date().toISOString());
  } catch {}
}

function seedFinanceDefaults() {
  const now = new Date().toISOString();
  if ((db.prepare('SELECT COUNT(*) as n FROM fin_accounts').get()?.n || 0) === 0) {
    db.prepare('INSERT INTO fin_accounts (id, name, kind, currency, initial_balance_cents, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').run(
      'acc_main',
      'Conta Principal',
      'checking',
      'BRL',
      0,
      now
    );
    db.prepare('INSERT INTO fin_accounts (id, name, kind, currency, initial_balance_cents, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').run(
      'acc_cash',
      'Caixa Operacional',
      'cash',
      'BRL',
      0,
      now
    );
  }
  if ((db.prepare('SELECT COUNT(*) as n FROM fin_categories').get()?.n || 0) === 0) {
    const cats = [
      ['cat_sales', 'Vendas & Pedidos', 'income', 'revenue'],
      ['cat_contracts', 'Contratos & Recorrências', 'income', 'revenue'],
      ['cat_services', 'Serviços & Projetos', 'income', 'revenue'],
      ['cat_ai', 'Inteligência Artificial & Tokens', 'expense', 'direct'],
      ['cat_ads', 'Tráfego Pago & Mídia', 'expense', 'variable'],
      ['cat_apis', 'APIs Externas & Dados', 'expense', 'variable'],
      ['cat_infra', 'Hospedagem & Infraestrutura', 'expense', 'fixed'],
      ['cat_suppliers', 'Fornecedores & Reposição', 'expense', 'direct'],
      ['cat_subs', 'Assinaturas & Ferramentas', 'expense', 'fixed'],
      ['cat_comm', 'Comissões', 'expense', 'variable'],
      ['cat_tax', 'Impostos & Taxas', 'expense', 'tax'],
      ['cat_admin', 'Administrativo & Operacional', 'expense', 'fixed'],
    ];
    const ins = db.prepare('INSERT INTO fin_categories (id, name, kind, cost_type, active) VALUES (?, ?, ?, ?, 1)');
    for (const c of cats) ins.run(...c);
  }
}

export function migrateLegacyFinanceToV3() {
  const now = new Date().toISOString();
  // 1. Sincronizar pedidos legados sem duplicar — preservando distinção pedido criado vs pagamento confirmado!
  const orders = db.prepare('SELECT * FROM orders').all();
  for (const o of orders) {
    const exists = db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'order' AND origin_ref_id = ?").get(o.id);
    if (exists) continue;
    const amountCents = toCents(o.total_amount || 0);
    const refundedCents = toCents(o.refunded_amount || 0);
    const isPaid = o.payment_status === 'paid' || Boolean(o.paid_at);
    const paidCents = isPaid ? Math.max(0, amountCents - refundedCents) : 0;
    const status = refundedCents >= amountCents && amountCents > 0 ? 'refunded' : isPaid ? 'paid' : 'pending';
    const dt = diaDaOperacao(o.created_at || now);
    db.prepare(
      `INSERT INTO fin_entries
       (id, entry_type, status, title, description, category_id, category_name, cost_type, account_id, contact_id, order_id, origin_type, origin_ref_id,
        amount_cents, paid_cents, refunded_cents, currency, fx_rate, competence_date, due_date, paid_at, created_by, created_at, updated_at)
       VALUES (?, 'income', ?, ?, ?, 'cat_sales', 'Vendas & Pedidos', 'revenue', 'acc_main', ?, ?, 'order', ?, ?, ?, ?, 'BRL', 1, ?, ?, ?, 'migration', ?, ?)`
    ).run(
      uid('fent'),
      status,
      `Pedido: ${o.item_name || 'Venda'} (${o.customer_name || 'Cliente'})`,
      String(o.notes || ''),
      o.contact_id || null,
      o.id,
      o.id,
      amountCents,
      paidCents,
      refundedCents,
      dt,
      dt,
      isPaid ? o.paid_at || o.created_at : null,
      o.created_at || now,
      now
    );
  }

  // 2. Sincronizar despesas legadas (tabela expenses) sem duplicar
  const expenses = db.prepare('SELECT * FROM expenses').all();
  for (const e of expenses) {
    const exists = db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'legacy_expense' AND origin_ref_id = ?").get(e.id);
    if (exists) continue;
    const amountCents = toCents(e.amount || 0);
    const dt = diaDaOperacao(e.created_at || now);
    db.prepare(
      `INSERT INTO fin_entries
       (id, entry_type, status, title, description, category_name, cost_type, account_id, origin_type, origin_ref_id,
        amount_cents, paid_cents, currency, fx_rate, competence_date, due_date, paid_at, created_by, created_at, updated_at)
       VALUES (?, 'expense', 'paid', ?, '', ?, 'operational', 'acc_main', 'legacy_expense', ?, ?, ?, 'BRL', 1, ?, ?, ?, 'migration', ?, ?)`
    ).run(uid('fent'), e.title, e.category || 'Operacional', e.id, amountCents, amountCents, dt, dt, e.created_at || now, e.created_at || now, now);
  }
}

export function syncOrderToFinance(order) {
  if (!order?.id) return null;
  const now = new Date().toISOString();
  const existing = db.prepare("SELECT * FROM fin_entries WHERE origin_type = 'order' AND origin_ref_id = ?").get(order.id);
  const amountCents = toCents(order.total_amount || 0);
  const refundedCents = toCents(order.refunded_amount || 0);
  const isPaid = order.payment_status === 'paid' || Boolean(order.paid_at);
  if (existing) {
    // Não sobrescrever pagamentos parciais já feitos no Financeiro, mas atualizar valor total/estorno
    const nextPaid = isPaid ? Math.max(existing.paid_cents, Math.max(0, amountCents - refundedCents)) : existing.paid_cents;
    const nextStatus =
      refundedCents >= amountCents && amountCents > 0
        ? 'refunded'
        : nextPaid >= amountCents && amountCents > 0
          ? 'paid'
          : nextPaid > 0
            ? 'partial'
            : existing.status;
    db.prepare('UPDATE fin_entries SET amount_cents=?, paid_cents=?, refunded_cents=?, status=?, paid_at=COALESCE(paid_at, ?), updated_at=? WHERE id=?').run(
      amountCents,
      nextPaid,
      refundedCents,
      nextStatus,
      isPaid ? order.paid_at || now : null,
      now,
      existing.id
    );
    return existing.id;
  }
  const dt = diaDaOperacao(order.created_at || now);
  const id = uid('fent');
  db.prepare(
    `INSERT INTO fin_entries
     (id, entry_type, status, title, description, category_id, category_name, cost_type, account_id, contact_id, order_id, origin_type, origin_ref_id,
      amount_cents, paid_cents, refunded_cents, currency, fx_rate, competence_date, due_date, paid_at, created_by, created_at, updated_at)
     VALUES (?, 'income', ?, ?, ?, 'cat_sales', 'Vendas & Pedidos', 'revenue', 'acc_main', ?, ?, 'order', ?, ?, ?, ?, 'BRL', 1, ?, ?, ?, 'order_sync', ?, ?)`
  ).run(
    id,
    isPaid ? 'paid' : 'pending',
    `Pedido: ${order.item_name || 'Venda'} (${order.customer_name || 'Cliente'})`,
    String(order.notes || ''),
    order.contact_id || null,
    order.id,
    order.id,
    amountCents,
    isPaid ? amountCents : 0,
    refundedCents,
    dt,
    dt,
    isPaid ? order.paid_at || now : null,
    order.created_at || now,
    now
  );
  return id;
}

export function syncLegacyExpenseToFinance(exp) {
  if (!exp?.id) return null;
  const exists = db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'legacy_expense' AND origin_ref_id = ?").get(exp.id);
  if (exists) return exists.id;
  const now = new Date().toISOString();
  const dt = diaDaOperacao(exp.created_at || now);
  const amountCents = toCents(exp.amount || 0);
  const id = uid('fent');
  db.prepare(
    `INSERT INTO fin_entries
     (id, entry_type, status, title, description, category_name, cost_type, account_id, origin_type, origin_ref_id,
      amount_cents, paid_cents, currency, fx_rate, competence_date, due_date, paid_at, created_by, created_at, updated_at)
     VALUES (?, 'expense', 'paid', ?, '', ?, 'operational', 'acc_main', 'legacy_expense', ?, ?, ?, 'BRL', 1, ?, ?, ?, 'expense_sync', ?, ?)`
  ).run(id, exp.title, exp.category || 'Operacional', exp.id, amountCents, amountCents, dt, dt, exp.created_at || now, exp.created_at || now, now);
  return id;
}

// Dia (YYYY-MM-DD) de um momento, no fuso da operação. Datas e horas ficam
// gravadas em UTC; cortar o texto com slice(0, 10) jogava tudo que acontece
// depois das 21h de Brasília para o dia seguinte, e a venda sumia do painel
// até a meia-noite. Data pura ("2026-12-06") já é o dia e passa direto.
function diaDaOperacao(valor) {
  const s = String(valor || '').trim();
  if (!s) return localDate();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // "2026-12-06 23:10:00" do SQLite, sem fuso, é UTC.
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) && !/(Z|[+-]\d{2}:?\d{2})$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : localDate(d);
}

function addMonths(dateStr, months, fixedDay = null) {
  const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + months, 1));
  const lastDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  const targetDay = Math.min(fixedDay || d || 1, lastDay);
  dt.setUTCDate(targetDay);
  return dt.toISOString().slice(0, 10);
}

export function createFinancialEntry(payload = {}, { actor = 'owner' } = {}) {
  const entryType = ['income', 'expense'].includes(payload.entry_type || payload.entryType) ? payload.entry_type || payload.entryType : 'expense';
  const title = String(payload.title || '').trim();
  if (!title) throw new Error('Informe a descrição do lançamento.');

  const currency = String(payload.currency || 'BRL').toUpperCase();
  const fx = payload.fx_rate ? Number(payload.fx_rate) : getFxRate(currency)?.rate || 1;
  const origCents = payload.amount_cents !== undefined ? Math.round(Number(payload.amount_cents)) : toCents(payload.amount || 0);
  if (!(origCents > 0)) throw new Error('O valor do lançamento deve ser maior que zero.');
  const amountCents = currency === 'BRL' ? origCents : Math.round(origCents * fx);

  const discountCents = payload.discount_cents !== undefined ? Math.round(Number(payload.discount_cents)) : toCents(payload.discount || 0);
  const feeCents = payload.fee_cents !== undefined ? Math.round(Number(payload.fee_cents)) : toCents(payload.fee || 0);
  const taxCents = payload.tax_cents !== undefined ? Math.round(Number(payload.tax_cents)) : toCents(payload.tax || 0);
  for (const [label, cents] of [['Desconto', discountCents], ['Taxa', feeCents], ['Imposto', taxCents]]) {
    if (!(cents >= 0)) throw new Error(`${label} não pode ter valor negativo.`);
  }
  if (discountCents > amountCents) throw new Error('O desconto não pode ser maior que o valor do lançamento.');

  const installments = Math.max(1, Math.min(60, Math.round(Number(payload.installments || 1))));
  const recurrenceRule = ['none', 'weekly', 'monthly', 'quarterly', 'yearly'].includes(payload.recurrence_rule) ? payload.recurrence_rule : 'none';
  const recurrenceOccurrences =
    recurrenceRule !== 'none' && installments === 1 ? Math.max(1, Math.min(24, Math.round(Number(payload.recurrence_count || 3)))) : installments;

  const now = new Date().toISOString();
  const today = localDate();
  const baseCompetence = String(payload.competence_date || today).slice(0, 10);
  const baseDue = String(payload.due_date || baseCompetence).slice(0, 10);
  const accountId = payload.account_id || 'acc_main';

  // Deduplicação por origem explícita (ex.: campanha/contrato já lançado)
  if (payload.origin_type && payload.origin_ref_id && payload.dedupeByOrigin) {
    const dup = db
      .prepare('SELECT id FROM fin_entries WHERE origin_type = ? AND origin_ref_id = ? AND status != ?')
      .get(payload.origin_type, payload.origin_ref_id, 'canceled');
    if (dup) return { ok: true, deduplicated: true, entries: [db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(dup.id)] };
  }

  const groupId = recurrenceOccurrences > 1 ? uid('fgrp') : null;
  const created = [];

  // Distribuição em centavos exatos nas parcelas (o resto de centavos vai na 1ª parcela)
  const isInstallmentSplit = installments > 1 && recurrenceRule === 'none';
  const baseParcelCents = isInstallmentSplit ? Math.floor(amountCents / installments) : amountCents;
  const remainderCents = isInstallmentSplit ? amountCents - baseParcelCents * installments : 0;

  for (let i = 0; i < recurrenceOccurrences; i++) {
    const parcelCents = isInstallmentSplit ? baseParcelCents + (i === 0 ? remainderCents : 0) : amountCents;
    let dueDate = baseDue;
    let compDate = baseCompetence;
    if (i > 0) {
      if (recurrenceRule === 'weekly') {
        const d1 = new Date(`${baseDue}T12:00:00Z`);
        d1.setUTCDate(d1.getUTCDate() + i * 7);
        dueDate = d1.toISOString().slice(0, 10);
        compDate = dueDate;
      } else if (recurrenceRule === 'quarterly') {
        dueDate = addMonths(baseDue, i * 3);
        compDate = addMonths(baseCompetence, i * 3);
      } else if (recurrenceRule === 'yearly') {
        dueDate = addMonths(baseDue, i * 12);
        compDate = addMonths(baseCompetence, i * 12);
      } else {
        dueDate = addMonths(baseDue, i);
        compDate = addMonths(baseCompetence, i);
      }
    }

    const markPaid = i === 0 && (payload.status === 'paid' || payload.paid === true);
    const netDueCents = Math.max(0, parcelCents - (i === 0 ? discountCents : 0));
    const paidCents = markPaid ? netDueCents : 0;
    const status = markPaid ? 'paid' : payload.status === 'planned' ? 'planned' : dueDate < today ? 'overdue' : 'pending';
    const itemTitle = recurrenceOccurrences > 1 ? `${title} (${i + 1}/${recurrenceOccurrences})` : title;
    const id = uid('fent');

    db.prepare(
      `INSERT INTO fin_entries
       (id, entry_type, status, title, description, category_id, category_name, cost_type, account_id, cost_center_id, project_id, contact_id, supplier_id, order_id, contract_id, campaign_id, agent_id,
        origin_type, origin_ref_id, amount_cents, paid_cents, discount_cents, fee_cents, tax_cents, refunded_cents, currency, fx_rate, competence_date, due_date, paid_at,
        installment_no, installment_total, recurrence_rule, recurrence_group_id, is_shared, attachment_name, attachment_mime, dedupe_hash, import_id, reconciled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      entryType,
      status,
      itemTitle,
      String(payload.description || ''),
      payload.category_id || null,
      String(payload.category_name || (entryType === 'income' ? 'Receita' : 'Operacional')),
      String(payload.cost_type || (entryType === 'income' ? 'revenue' : 'operational')),
      accountId,
      payload.cost_center_id || payload.project_id || null,
      payload.project_id || null,
      payload.contact_id || null,
      payload.supplier_id || null,
      payload.order_id || null,
      payload.contract_id || null,
      payload.campaign_id || null,
      payload.agent_id || null,
      String(payload.origin_type || 'manual'),
      payload.origin_ref_id || null,
      parcelCents,
      paidCents,
      i === 0 ? discountCents : 0,
      i === 0 ? feeCents : 0,
      i === 0 ? taxCents : 0,
      currency,
      fx,
      compDate,
      dueDate,
      markPaid ? payload.paid_at || now : null,
      i + 1,
      recurrenceOccurrences,
      recurrenceRule,
      groupId,
      payload.is_shared ? 1 : 0,
      String(payload.attachment_name || ''),
      String(payload.attachment_mime || ''),
      payload.dedupe_hash || null,
      payload.import_id || null,
      payload.reconciled ? 1 : 0,
      actor,
      now,
      now
    );

    if (markPaid && paidCents > 0) {
      db.prepare(
        `INSERT INTO fin_entry_payments (id, entry_id, kind, amount_cents, account_id, method, paid_at, note, created_by, created_at)
         VALUES (?, ?, 'payment', ?, ?, ?, ?, 'Liquidação inicial', ?, ?)`
      ).run(uid('fpay'), id, paidCents, accountId, String(payload.method || 'pix'), payload.paid_at || now, actor, now);
    }

    const saved = { ...db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(id) };
    logFinanceAudit('entry', id, 'create', { actor, after: saved });
    created.push(saved);
  }

  return { ok: true, deduplicated: false, entries: created };
}

export function registerEntryPayment(entryId, { amount, amount_cents, account_id, method = 'pix', paid_at = null, note = '', actor = 'owner' } = {}) {
  const cur = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(entryId);
  if (!cur) throw new Error('Lançamento não encontrado.');
  if (['canceled', 'refunded'].includes(cur.status)) throw new Error('Não é possível liquidar lançamento cancelado ou estornado.');

  const netTarget = Math.max(0, Number(cur.amount_cents) - Number(cur.discount_cents));
  const remaining = Math.max(0, netTarget - Number(cur.paid_cents));
  const payCents = amount_cents !== undefined ? Math.round(Number(amount_cents)) : amount !== undefined && amount !== '' ? toCents(amount) : remaining;
  if (remaining === 0) throw new Error('Este lançamento já está quitado.');
  if (!(payCents > 0)) throw new Error('Informe um valor de pagamento maior que zero.');
  if (payCents > remaining) {
    throw new Error(`Valor (R$ ${(payCents / 100).toFixed(2)}) excede o saldo em aberto (R$ ${(remaining / 100).toFixed(2)}).`);
  }

  const now = new Date().toISOString();
  const paidAt = paid_at || now;
  const nextPaid = Number(cur.paid_cents) + payCents;
  const nextStatus = nextPaid >= netTarget ? 'paid' : 'partial';

  db.prepare(
    `INSERT INTO fin_entry_payments (id, entry_id, kind, amount_cents, account_id, method, paid_at, note, created_by, created_at)
     VALUES (?, ?, 'payment', ?, ?, ?, ?, ?, ?, ?)`
  ).run(uid('fpay'), cur.id, payCents, account_id || cur.account_id || 'acc_main', method, paidAt, String(note || ''), actor, now);

  db.prepare('UPDATE fin_entries SET paid_cents = ?, status = ?, paid_at = ?, account_id = ?, updated_at = ? WHERE id = ?').run(
    nextPaid,
    nextStatus,
    nextStatus === 'paid' ? paidAt : cur.paid_at,
    account_id || cur.account_id || 'acc_main',
    now,
    cur.id
  );

  // Sincroniza pedido vinculado (se pago integralmente)
  if (cur.order_id && nextStatus === 'paid') {
    try {
      db.prepare("UPDATE orders SET payment_status = 'paid', paid_at = COALESCE(paid_at, ?) WHERE id = ?").run(paidAt, cur.order_id);
    } catch {}
  }

  const after = { ...db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(cur.id) };
  logFinanceAudit('entry', cur.id, nextStatus === 'paid' ? 'pay_full' : 'pay_partial', { actor, before: cur, after });
  return { ok: true, entry: after };
}

export function registerEntryRefund(entryId, { amount, amount_cents, note = '', actor = 'owner' } = {}) {
  const cur = db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(entryId);
  if (!cur) throw new Error('Lançamento não encontrado.');
  const maxRefundable = Math.max(0, Number(cur.paid_cents) - Number(cur.refunded_cents));
  const refCents = amount_cents !== undefined ? Math.round(Number(amount_cents)) : amount !== undefined && amount !== '' ? toCents(amount) : maxRefundable;
  if (refCents <= 0) throw new Error('Não há valor pago disponível para estorno.');
  if (refCents > maxRefundable) throw new Error('Estorno excede o valor efetivamente recebido/pago.');

  const now = new Date().toISOString();
  const nextRefunded = Number(cur.refunded_cents) + refCents;
  const nextStatus = nextRefunded >= Number(cur.paid_cents) ? 'refunded' : cur.status;

  db.prepare(
    `INSERT INTO fin_entry_payments (id, entry_id, kind, amount_cents, account_id, method, paid_at, note, created_by, created_at)
     VALUES (?, ?, 'refund', ?, ?, 'estorno', ?, ?, ?, ?)`
  ).run(uid('fref'), cur.id, refCents, cur.account_id || 'acc_main', now, String(note || 'Estorno auditável'), actor, now);

  db.prepare('UPDATE fin_entries SET refunded_cents = ?, status = ?, updated_at = ? WHERE id = ?').run(nextRefunded, nextStatus, now, cur.id);

  if (cur.order_id) {
    try {
      db.prepare('UPDATE orders SET refunded_amount = COALESCE(refunded_amount, 0) + ?, refunded_at = ? WHERE id = ?').run(
        fromCents(refCents),
        now,
        cur.order_id
      );
    } catch {}
  }

  const after = { ...db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(cur.id) };
  logFinanceAudit('entry', cur.id, 'refund', { actor, before: cur, after });
  return { ok: true, entry: after };
}

export function createAccountTransfer({ fromAccountId, toAccountId, amount, amount_cents, date, note = '', actor = 'owner' } = {}) {
  if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) {
    throw new Error('Selecione duas contas financeiras diferentes para transferir.');
  }
  const fromAcc = db.prepare('SELECT * FROM fin_accounts WHERE id = ?').get(fromAccountId);
  const toAcc = db.prepare('SELECT * FROM fin_accounts WHERE id = ?').get(toAccountId);
  if (!fromAcc || !toAcc) throw new Error('Conta financeira não encontrada.');

  const cents = amount_cents !== undefined ? Math.round(Number(amount_cents)) : toCents(amount || 0);
  if (cents <= 0) throw new Error('Valor da transferência deve ser maior que zero.');

  const now = new Date().toISOString();
  const dt = diaDaOperacao(date || now);
  const groupId = uid('trf');
  const outId = uid('fent');
  const inId = uid('fent');

  const ins = db.prepare(
    `INSERT INTO fin_entries
     (id, entry_type, status, title, description, category_name, cost_type, account_id, transfer_group_id, origin_type, origin_ref_id,
      amount_cents, paid_cents, currency, fx_rate, competence_date, due_date, paid_at, created_by, created_at, updated_at)
     VALUES (?, ?, 'paid', ?, ?, 'Transferência entre contas', 'transfer', ?, ?, 'transfer', ?, ?, ?, 'BRL', 1, ?, ?, ?, ?, ?, ?)`
  );
  ins.run(outId, 'transfer_out', `Transferência para ${toAcc.name}`, note, fromAcc.id, groupId, groupId, cents, cents, dt, dt, now, actor, now, now);
  ins.run(inId, 'transfer_in', `Transferência de ${fromAcc.name}`, note, toAcc.id, groupId, groupId, cents, cents, dt, dt, now, actor, now, now);

  logFinanceAudit('transfer', groupId, 'create', { actor, after: { fromAccountId, toAccountId, amountCents: cents } });
  return { ok: true, transferGroupId: groupId, outId, inId, amountBrl: fromCents(cents) };
}

export function getAccountBalances() {
  const accounts = db.prepare('SELECT * FROM fin_accounts WHERE active = 1 ORDER BY created_at ASC').all();
  return accounts.map((acc) => {
    const rows = db
      .prepare("SELECT entry_type, paid_cents, refunded_cents FROM fin_entries WHERE account_id = ? AND status NOT IN ('canceled','planned')")
      .all(acc.id);
    let balanceCents = Number(acc.initial_balance_cents || 0);
    for (const r of rows) {
      const netCash = Math.max(0, Number(r.paid_cents || 0) - Number(r.refunded_cents || 0));
      if (r.entry_type === 'income' || r.entry_type === 'transfer_in') balanceCents += netCash;
      else if (r.entry_type === 'expense' || r.entry_type === 'transfer_out') balanceCents -= netCash;
    }
    return {
      ...acc,
      initialBalanceBrl: fromCents(acc.initial_balance_cents),
      balanceCents,
      balanceBrl: fromCents(balanceCents),
    };
  });
}

// ============================================================================
// CONTRATOS (COMERCIAIS E FORNECEDORES)
// ============================================================================
export function createContract(payload = {}, { actor = 'owner' } = {}) {
  const title = String(payload.title || '').trim();
  if (!title) throw new Error('Informe o título do contrato.');
  const kind = payload.kind === 'supplier' ? 'supplier' : 'client';
  const periodicity = ['once', 'monthly', 'quarterly', 'yearly'].includes(payload.periodicity) ? payload.periodicity : 'monthly';
  const installments = Math.max(1, Math.min(60, Math.round(Number(payload.installments || 1))));
  const totalCents = payload.total_cents !== undefined ? Math.round(Number(payload.total_cents)) : toCents(payload.total || 0);
  const recurringCents =
    payload.recurring_cents !== undefined
      ? Math.round(Number(payload.recurring_cents))
      : payload.recurring !== undefined && payload.recurring !== ''
        ? toCents(payload.recurring)
        : installments > 0
          ? Math.round(totalCents / installments)
          : totalCents;
  const finalTotalCents = totalCents > 0 ? totalCents : recurringCents * installments;
  const now = new Date().toISOString();
  const startDate = String(payload.start_date || localDate()).slice(0, 10);
  const dueDay = Math.max(1, Math.min(28, Math.round(Number(payload.due_day || Number(startDate.slice(8, 10)) || 10))));
  const endDate =
    payload.end_date ||
    (periodicity === 'yearly'
      ? addMonths(startDate, installments * 12)
      : periodicity === 'quarterly'
        ? addMonths(startDate, installments * 3)
        : addMonths(startDate, installments));

  const id = uid('ctr');
  const generateEntries = payload.generate_entries === false ? 0 : 1;

  db.prepare(
    `INSERT INTO fin_contracts
     (id, kind, title, object, contact_id, supplier_id, project_id, total_cents, recurring_cents, periodicity, installments, start_date, end_date, due_day,
      auto_renew, readjustment_index, status, owner_name, generate_entries, linked_order_id, notes, attachment_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    kind,
    title,
    String(payload.object || ''),
    payload.contact_id || null,
    payload.supplier_id || null,
    payload.project_id || null,
    finalTotalCents,
    recurringCents,
    periodicity,
    installments,
    startDate,
    String(endDate).slice(0, 10),
    dueDay,
    payload.auto_renew ? 1 : 0,
    String(payload.readjustment_index || ''),
    String(payload.status || 'active'),
    String(payload.owner_name || ''),
    generateEntries,
    payload.linked_order_id || null,
    String(payload.notes || ''),
    String(payload.attachment_name || ''),
    now,
    now
  );

  let generatedEntries = [];
  // Evita gerar receitas duplicadas se o contrato já está vinculado a um pedido existente!
  const hasLinkedOrderEntry =
    payload.linked_order_id &&
    Boolean(db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'order' AND origin_ref_id = ?").get(payload.linked_order_id));

  if (generateEntries && !hasLinkedOrderEntry && finalTotalCents > 0) {
    generatedEntries = generateContractEntries(id, { actor }).entries;
  }

  const saved = { ...db.prepare('SELECT * FROM fin_contracts WHERE id = ?').get(id) };
  logFinanceAudit('contract', id, 'create', { actor, after: saved });
  return { ok: true, contract: saved, generatedEntries, skippedDueToLinkedOrder: Boolean(hasLinkedOrderEntry) };
}

export function generateContractEntries(contractId, { actor = 'owner' } = {}) {
  const ctr = db.prepare('SELECT * FROM fin_contracts WHERE id = ?').get(contractId);
  if (!ctr) throw new Error('Contrato não encontrado.');
  if (ctr.linked_order_id) {
    const ordEntry = db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'order' AND origin_ref_id = ?").get(ctr.linked_order_id);
    if (ordEntry) return { ok: true, entries: [], skippedReason: 'Receita já contabilizada no pedido vinculado.' };
  }
  const existing = db.prepare("SELECT id FROM fin_entries WHERE origin_type = 'contract' AND origin_ref_id = ? AND status != 'canceled'").all(ctr.id);
  if (existing.length > 0) {
    return { ok: true, entries: [], skippedReason: 'Parcelas deste contrato já foram geradas.' };
  }

  const entryType = ctr.kind === 'supplier' ? 'expense' : 'income';
  const n = Math.max(1, Number(ctr.installments || 1));
  const useRecurring = ctr.periodicity !== 'once' && ctr.recurring_cents > 0 && ctr.recurring_cents * n === ctr.total_cents;
  const baseCents = useRecurring ? ctr.recurring_cents : Math.floor(ctr.total_cents / n);
  const remCents = useRecurring ? 0 : ctr.total_cents - baseCents * n;
  const now = new Date().toISOString();
  const today = localDate();
  const groupId = n > 1 ? uid('cgrp') : null;
  const created = [];

  for (let i = 0; i < n; i++) {
    const monthsOffset = ctr.periodicity === 'yearly' ? i * 12 : ctr.periodicity === 'quarterly' ? i * 3 : i;
    const dueDate = addMonths(ctr.start_date, monthsOffset, ctr.due_day);
    const parcelCents = baseCents + (i === 0 ? remCents : 0);
    const id = uid('fent');
    const status = dueDate < today ? 'overdue' : 'pending';
    db.prepare(
      `INSERT INTO fin_entries
       (id, entry_type, status, title, description, category_id, category_name, cost_type, account_id, cost_center_id, project_id, contact_id, supplier_id, contract_id,
        origin_type, origin_ref_id, amount_cents, paid_cents, currency, fx_rate, competence_date, due_date, installment_no, installment_total, recurrence_rule, recurrence_group_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'acc_main', ?, ?, ?, ?, ?, 'contract', ?, ?, 0, 'BRL', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      entryType,
      status,
      n > 1 ? `${ctr.title} (${i + 1}/${n})` : ctr.title,
      ctr.object || '',
      entryType === 'income' ? 'cat_contracts' : 'cat_suppliers',
      entryType === 'income' ? 'Contratos & Recorrências' : 'Fornecedores & Reposição',
      entryType === 'income' ? 'revenue' : 'fixed',
      ctr.project_id || null,
      ctr.project_id || null,
      ctr.contact_id || null,
      ctr.supplier_id || null,
      ctr.id,
      ctr.id,
      parcelCents,
      dueDate,
      dueDate,
      i + 1,
      n,
      ctr.periodicity === 'once' ? 'none' : ctr.periodicity,
      groupId,
      actor,
      now,
      now
    );
    created.push({ ...db.prepare('SELECT * FROM fin_entries WHERE id = ?').get(id) });
  }
  return { ok: true, entries: created };
}

export function listContracts() {
  const contracts = db.prepare('SELECT * FROM fin_contracts ORDER BY created_at DESC').all();
  const contacts = new Map(db.prepare('SELECT id, name FROM contacts').all().map((c) => [c.id, c.name]));
  const suppliers = new Map(db.prepare('SELECT id, name FROM suppliers').all().map((s) => [s.id, s.name]));
  const projects = new Map(db.prepare('SELECT id, name FROM fin_cost_centers').all().map((p) => [p.id, p.name]));
  const today = new Date();
  const in30Days = localDate(today.getTime() + 30 * 86400_000);
  const todayStr = localDate(today);

  return contracts.map((c) => {
    const entries = db.prepare("SELECT status, amount_cents, paid_cents, due_date FROM fin_entries WHERE contract_id = ? AND status != 'canceled'").all(c.id);
    const paidCents = entries.reduce((s, e) => s + Number(e.paid_cents || 0), 0);
    const openCents = entries.reduce((s, e) => s + Math.max(0, Number(e.amount_cents || 0) - Number(e.paid_cents || 0)), 0);
    const expiringSoon = Boolean(c.status === 'active' && c.end_date && c.end_date >= todayStr && c.end_date <= in30Days);
    const expired = Boolean(c.status === 'active' && c.end_date && c.end_date < todayStr);
    const nextDue = entries.filter((e) => e.status !== 'paid').sort((a, b) => a.due_date.localeCompare(b.due_date))[0]?.due_date || null;

    return {
      ...c,
      counterpartyName: c.kind === 'supplier' ? suppliers.get(c.supplier_id) || 'Fornecedor' : contacts.get(c.contact_id) || 'Cliente',
      projectName: c.project_id ? projects.get(c.project_id) || null : null,
      totalBrl: fromCents(c.total_cents),
      recurringBrl: fromCents(c.recurring_cents),
      paidBrl: fromCents(paidCents),
      openBrl: fromCents(openCents),
      entriesCount: entries.length,
      nextDueDate: nextDue,
      expiringSoon,
      expired,
    };
  });
}

// ============================================================================
// PROJETOS & CENTROS DE CUSTO (RENTABILIDADE REAL SEM INVENTAR RATEIOS)
// ============================================================================
export function createProjectOrCostCenter(payload = {}, { actor = 'owner' } = {}) {
  const name = String(payload.name || '').trim();
  if (!name) throw new Error('Informe o nome do projeto ou centro de custo.');
  const id = uid('prj');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO fin_cost_centers (id, name, kind, contact_id, contract_id, budget_cents, allocation_rule, shared_expense_share_pct, status, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name,
    ['project', 'cost_center', 'department'].includes(payload.kind) ? payload.kind : 'project',
    payload.contact_id || null,
    payload.contract_id || null,
    payload.budget_cents !== undefined ? Math.round(Number(payload.budget_cents)) : toCents(payload.budget || 0),
    ['direct', 'equal', 'revenue_share'].includes(payload.allocation_rule) ? payload.allocation_rule : 'direct',
    Math.max(0, Math.min(100, Number(payload.shared_expense_share_pct || 0))),
    String(payload.status || 'active'),
    String(payload.notes || ''),
    now
  );
  const saved = { ...db.prepare('SELECT * FROM fin_cost_centers WHERE id = ?').get(id) };
  logFinanceAudit('project', id, 'create', { actor, after: saved });
  return { ok: true, project: saved };
}

export function getProjectProfitability({ days = 90 } = {}) {
  const projects = db.prepare('SELECT * FROM fin_cost_centers ORDER BY created_at DESC').all();
  const contacts = new Map(db.prepare('SELECT id, name FROM contacts').all().map((c) => [c.id, c.name]));
  const since = localDate(Date.now() - Math.max(1, Number(days) || 90) * 86400_000);

  // Despesas compartilhadas explícitas (is_shared = 1) — só rateadas para projetos com regra != 'direct'
  const sharedExpensesCents =
    db
      .prepare(
        "SELECT COALESCE(SUM(amount_cents - discount_cents - refunded_cents), 0) as s FROM fin_entries WHERE entry_type = 'expense' AND is_shared = 1 AND status != 'canceled' AND competence_date >= ?"
      )
      .get(since)?.s || 0;

  const equalProjects = projects.filter((p) => p.allocation_rule === 'equal' && p.status === 'active');

  return projects.map((p) => {
    const entries = db
      .prepare("SELECT * FROM fin_entries WHERE (project_id = ? OR cost_center_id = ?) AND status != 'canceled' AND competence_date >= ?")
      .all(p.id, p.id, since);

    const grossIncomeCents = entries
      .filter((e) => e.entry_type === 'income')
      .reduce((s, e) => s + Math.max(0, Number(e.amount_cents) - Number(e.discount_cents) - Number(e.refunded_cents)), 0);
    const receivedIncomeCents = entries
      .filter((e) => e.entry_type === 'income')
      .reduce((s, e) => s + Math.max(0, Number(e.paid_cents) - Number(e.refunded_cents)), 0);
    const directExpenseCents = entries
      .filter((e) => e.entry_type === 'expense' && !e.is_shared)
      .reduce((s, e) => s + Math.max(0, Number(e.amount_cents) - Number(e.discount_cents) - Number(e.refunded_cents)), 0);

    // Custos de IA vinculados ao projeto (ou ao cliente do projeto, se exclusivo)
    const aiRow = db
      .prepare(
        `SELECT COUNT(*) as calls, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens,
                COALESCE(SUM(COALESCE(confirmed_cost_brl_micro, estimated_cost_brl_micro, 0)), 0) as cost_micro
         FROM ai_usage_events WHERE project_id = ? AND created_at >= ?`
      )
      .get(p.id, `${since}T00:00:00.000Z`);

    const aiCostCents = Math.round(Number(aiRow?.cost_micro || 0) / 10_000);

    // Rateio explícito (somente se configurado pelo usuário)
    let sharedAllocatedCents = 0;
    if (sharedExpensesCents > 0) {
      if (p.shared_expense_share_pct > 0) {
        sharedAllocatedCents = Math.round((sharedExpensesCents * Number(p.shared_expense_share_pct)) / 100);
      } else if (p.allocation_rule === 'equal' && equalProjects.length > 0) {
        sharedAllocatedCents = Math.round(sharedExpensesCents / equalProjects.length);
      }
    }

    const totalCostCents = directExpenseCents + aiCostCents + sharedAllocatedCents;
    const resultCents = grossIncomeCents - totalCostCents;
    const marginPct = grossIncomeCents > 0 ? Number(((resultCents / grossIncomeCents) * 100).toFixed(1)) : null;

    return {
      ...p,
      contactName: p.contact_id ? contacts.get(p.contact_id) || null : null,
      budgetBrl: fromCents(p.budget_cents),
      revenueBrl: fromCents(grossIncomeCents),
      receivedBrl: fromCents(receivedIncomeCents),
      directExpensesBrl: fromCents(directExpenseCents),
      aiCostBrl: Number((microToBrl(aiRow?.cost_micro || 0) || 0).toFixed(4)),
      aiCalls: Number(aiRow?.calls || 0),
      aiTokens: Number(aiRow?.tokens || 0),
      sharedAllocatedBrl: fromCents(sharedAllocatedCents),
      totalCostBrl: fromCents(totalCostCents),
      profitBrl: fromCents(resultCents),
      marginPct,
    };
  });
}

// ============================================================================
// INTEGRAÇÃO COM RASTREAMENTO (CAMPANHA × GASTO × IA × RECEITA — SEM DUPLA CONTAGEM!)
// ============================================================================
export function getCampaignProfitability({ days = 30, model = 'last_non_direct' } = {}) {
  const campaigns = buildCampaignFinancialMetrics({ model, windowDays: days });
  const since = new Date(Date.now() - Math.max(1, Number(days) || 30) * 86400_000).toISOString();

  return campaigns.map((c) => {
    // Verifica se já existe despesa no financeiro vinculada a esta campanha (para conciliação e evitar dupla contagem)
    const finCampExpCents =
      db
        .prepare("SELECT COALESCE(SUM(amount_cents - discount_cents - refunded_cents), 0) as s FROM fin_entries WHERE entry_type = 'expense' AND campaign_id = ? AND status != 'canceled'")
        .get(c.id)?.s || 0;

    // Custo de IA nos leads atribuídos a esta campanha
    let aiCostMicro = 0;
    let aiCalls = 0;
    if (c.contactIds?.length) {
      const ph = c.contactIds.map(() => '?').join(',');
      const row = db
        .prepare(
          `SELECT COUNT(*) as calls, COALESCE(SUM(COALESCE(confirmed_cost_brl_micro, estimated_cost_brl_micro, 0)), 0) as m
           FROM ai_usage_events WHERE contact_id IN (${ph}) AND created_at >= ?`
        )
        .get(...c.contactIds, since);
      aiCalls = Number(row?.calls || 0);
      aiCostMicro = Number(row?.m || 0);
    }

    const trackingSpendBrl = Number(c.financial.spend || 0);
    const financeSpendBrl = fromCents(finCampExpCents) || 0;
    // Se já houver lançamento financeiro conciliado da campanha, usa o maior / conciliado sem somar os dois!
    const effectiveMediaSpendBrl = financeSpendBrl > 0 ? financeSpendBrl : trackingSpendBrl;
    const spendSource = financeSpendBrl > 0 ? 'finance_reconciled' : trackingSpendBrl > 0 ? 'tracking_import' : 'none';
    const doubleCountPrevented = financeSpendBrl > 0 && trackingSpendBrl > 0;

    const aiCostBrl = Number((microToBrl(aiCostMicro) || 0).toFixed(4));
    const totalAcquisitionAndAiBrl = Number((effectiveMediaSpendBrl + aiCostBrl).toFixed(2));
    const attributedRevenueBrl = Number(c.observedMetrics.netRevenue || 0);
    const receivedRevenueBrl = Number(c.observedMetrics.receivedRevenue || 0);
    const contributionMarginBrl = Number((attributedRevenueBrl - totalAcquisitionAndAiBrl).toFixed(2));
    const cashProfitBrl = Number((receivedRevenueBrl - totalAcquisitionAndAiBrl).toFixed(2));
    const roas = effectiveMediaSpendBrl > 0 ? Number((attributedRevenueBrl / effectiveMediaSpendBrl).toFixed(2)) : null;
    const marginPct = attributedRevenueBrl > 0 ? Number(((contributionMarginBrl / attributedRevenueBrl) * 100).toFixed(1)) : null;

    return {
      campaignId: c.id,
      name: c.name,
      provider: c.provider,
      status: c.status,
      leads: c.observedMetrics.leads,
      sales: c.observedMetrics.sales,
      mediaSpendBrl: effectiveMediaSpendBrl,
      trackingSpendBrl,
      financeSpendBrl,
      spendSource,
      doubleCountPrevented,
      aiCalls,
      aiCostBrl,
      totalCostBrl: totalAcquisitionAndAiBrl,
      attributedRevenueBrl,
      receivedRevenueBrl,
      roas,
      contributionMarginBrl,
      cashProfitBrl,
      marginPct,
      note: 'ROAS mede apenas receita/mídia; Margem de Contribuição desconta mídia + custo de IA no atendimento.',
    };
  });
}

export function getClientProfitability({ days = 90 } = {}) {
  const since = new Date(Date.now() - Math.max(1, Number(days) || 90) * 86400_000).toISOString();
  const contacts = db.prepare('SELECT id, name, stage, origin_source FROM contacts').all();
  const rows = [];

  // Duas consultas agrupadas em vez de quatro por cliente (com 10 mil clientes eram 40 mil consultas).
  const fin = new Map(
    db
      .prepare(
        `SELECT contact_id,
                COALESCE(SUM(CASE WHEN entry_type = 'income' THEN amount_cents - discount_cents - refunded_cents END), 0) AS inc,
                COALESCE(SUM(CASE WHEN entry_type = 'income' THEN paid_cents - refunded_cents END), 0) AS rec,
                COALESCE(SUM(CASE WHEN entry_type = 'expense' THEN amount_cents - discount_cents - refunded_cents END), 0) AS exp
         FROM fin_entries WHERE contact_id IS NOT NULL AND status != 'canceled' GROUP BY contact_id`
      )
      .all()
      .map((r) => [r.contact_id, r])
  );
  const ias = new Map(
    db
      .prepare(
        `SELECT contact_id, COUNT(*) as calls, COALESCE(SUM(input_tokens + output_tokens), 0) as tokens,
                COALESCE(SUM(COALESCE(confirmed_cost_brl_micro, estimated_cost_brl_micro, 0)), 0) as m
         FROM ai_usage_events WHERE contact_id IS NOT NULL AND created_at >= ? GROUP BY contact_id`
      )
      .all(since)
      .map((r) => [r.contact_id, r])
  );

  for (const c of contacts) {
    const f = fin.get(c.id);
    const ai = ias.get(c.id);
    if (!f && !ai) continue;
    const incCents = f?.inc || 0;
    const recCents = f?.rec || 0;
    const expCents = f?.exp || 0;

    const revBrl = fromCents(incCents) || 0;
    const recBrl = fromCents(recCents) || 0;
    const dirExpBrl = fromCents(expCents) || 0;
    const aiCostBrl = Number((microToBrl(ai?.m || 0) || 0).toFixed(4));
    const totalCostBrl = Number((dirExpBrl + aiCostBrl).toFixed(2));
    if (revBrl === 0 && totalCostBrl === 0 && Number(ai?.calls || 0) === 0) continue;

    rows.push({
      contactId: c.id,
      name: c.name,
      stage: c.stage,
      originSource: c.origin_source || '',
      revenueBrl: revBrl,
      receivedBrl: recBrl,
      directExpensesBrl: dirExpBrl,
      aiCalls: Number(ai?.calls || 0),
      aiTokens: Number(ai?.tokens || 0),
      aiCostBrl,
      totalCostBrl,
      netContributionBrl: Number((revBrl - totalCostBrl).toFixed(2)),
      marginPct: revBrl > 0 ? Number((((revBrl - totalCostBrl) / revBrl) * 100).toFixed(1)) : null,
    });
  }

  return rows.sort((a, b) => b.revenueBrl - a.revenueBrl || b.totalCostBrl - a.totalCostBrl);
}

// ============================================================================
// VISÃO GERAL FINANCEIRA, FLUXO DE CAIXA REALIZADO×PREVISTO & DRE GERENCIAL
// ============================================================================
export function computeFinancialOverview({ days = 30, period = 'monthly' } = {}) {
  return naRequisicao(`fin-overview:${days}:${period}`, () => computeFinancialOverviewAgora({ days, period }));
}

function computeFinancialOverviewAgora({ days = 30, period = 'monthly' } = {}) {
  const win = Math.max(1, Math.min(365, Number(days) || 30));
  const now = new Date();
  const todayStr = localDate(now);
  const sinceDate = localDate(now.getTime() - win * 86400_000);
  const futureDate = localDate(now.getTime() + win * 86400_000);

  // Atualiza status vencidos automaticamente (pending/partial com due_date < hoje)
  db.prepare("UPDATE fin_entries SET status = 'overdue' WHERE status IN ('pending','partial') AND due_date < ?").run(todayStr);

  // Sem copiar linha a linha ({ ...r }): com 20 mil lançamentos a cópia sozinha levava 0,7 s.
  const entries = db.prepare("SELECT * FROM fin_entries WHERE status != 'canceled' ORDER BY due_date DESC, created_at DESC").all();
  const periodEntries = entries.filter((e) => e.competence_date >= sinceDate && e.competence_date <= todayStr);

  // 1. Separação rigorosa: Negociado (propostas) ≠ Vendas/Faturado (competência) ≠ Receita Recebida (caixa)
  const negotiatedBrl =
    db.prepare("SELECT COALESCE(SUM(amount), 0) as s FROM proposals WHERE status IN ('draft','sent','accepted')").get()?.s || 0;

  let billedCents = 0; // Competência (receitas emitidas no período)
  let discountsCents = 0;
  let refundsCents = 0;
  let receivedCents = 0; // Caixa realizado (recebido no período)
  let paidExpensesCents = 0; // Caixa realizado (pago no período)
  let competenceExpensesCents = 0;
  let directCostCents = 0;
  let fixedCostCents = 0;
  let variableCostCents = 0;
  let taxCostCents = 0;
  let feeCostCents = 0;

  for (const e of periodEntries) {
    if (e.entry_type === 'income') {
      billedCents += Number(e.amount_cents || 0);
      discountsCents += Number(e.discount_cents || 0);
      refundsCents += Number(e.refunded_cents || 0);
      feeCostCents += Number(e.fee_cents || 0);
      taxCostCents += Number(e.tax_cents || 0);
      receivedCents += Math.max(0, Number(e.paid_cents || 0) - Number(e.refunded_cents || 0));
    } else if (e.entry_type === 'expense') {
      const netExp = Math.max(0, Number(e.amount_cents || 0) - Number(e.discount_cents || 0) - Number(e.refunded_cents || 0));
      competenceExpensesCents += netExp;
      paidExpensesCents += Math.max(0, Number(e.paid_cents || 0) - Number(e.refunded_cents || 0));
      if (e.cost_type === 'direct') directCostCents += netExp;
      else if (e.cost_type === 'fixed') fixedCostCents += netExp;
      else if (e.cost_type === 'variable') variableCostCents += netExp;
      else if (e.cost_type === 'tax') taxCostCents += netExp;
      else fixedCostCents += netExp;
    }
  }

  // Contas a Receber e a Pagar em aberto (todas as datas, para posição real de caixa)
  let arOpenCents = 0;
  let arOverdueCents = 0;
  let apOpenCents = 0;
  let apOverdueCents = 0;
  let arOpenCount = 0;
  let apOpenCount = 0;

  for (const e of entries) {
    const netTarget = Math.max(0, Number(e.amount_cents || 0) - Number(e.discount_cents || 0));
    const open = Math.max(0, netTarget - Number(e.paid_cents || 0));
    if (open <= 0 || ['paid', 'refunded', 'canceled'].includes(e.status)) continue;
    if (e.entry_type === 'income') {
      arOpenCents += open;
      arOpenCount += 1;
      if (e.due_date < todayStr) arOverdueCents += open;
    } else if (e.entry_type === 'expense') {
      apOpenCents += open;
      apOpenCount += 1;
      if (e.due_date < todayStr) apOverdueCents += open;
    }
  }

  // Custo de IA no período (evitando dupla contagem se o usuário já lançou despesa origin_type='ai_usage')
  const aiAnalytics = getAiUsageAnalytics({ days: win });
  const aiCostInLedgerCents = periodEntries
    .filter((e) => e.entry_type === 'expense' && e.origin_type === 'ai_usage')
    .reduce((s, e) => s + Number(e.amount_cents || 0), 0);
  const aiCostMeasuredBrl = aiAnalytics.summary.totalCostBrl || 0;
  const extraAiCents = Math.max(0, toCents(aiCostMeasuredBrl) - aiCostInLedgerCents);

  // Investimento de campanhas importadas ainda não lançado no financeiro (sem dupla contagem!)
  const campaignProf = getCampaignProfitability({ days: win });
  const unbookedMediaCents = campaignProf
    .filter((c) => c.spendSource === 'tracking_import' && c.mediaSpendBrl > 0)
    .reduce((s, c) => s + toCents(c.mediaSpendBrl), 0);

  // DRE Gerencial (Competência)
  const netRevenueCents = Math.max(0, billedCents - discountsCents - refundsCents - taxCostCents);
  const totalDirectCents = directCostCents + extraAiCents;
  const grossMarginCents = netRevenueCents - totalDirectCents;
  const opExCents = fixedCostCents + variableCostCents + feeCostCents + unbookedMediaCents;
  const operatingResultCents = grossMarginCents - opExCents;
  const cashFlowNetCents = receivedCents - paidExpensesCents;

  // Correção rigorosa: NUNCA devolver margem 100% ou saúde 100% sem base suficiente!
  const grossMarginPct = netRevenueCents > 0 ? Number(((grossMarginCents / netRevenueCents) * 100).toFixed(1)) : null;
  const operatingMarginPct = netRevenueCents > 0 ? Number(((operatingResultCents / netRevenueCents) * 100).toFixed(1)) : null;
  const cashMarginPct = receivedCents > 0 ? Number(((cashFlowNetCents / receivedCents) * 100).toFixed(1)) : null;
  const hasHealthData = receivedCents > 0 || paidExpensesCents > 0 || billedCents > 0;
  const healthScore =
    !hasHealthData
      ? null
      : receivedCents === 0 && paidExpensesCents > 0
        ? 15
        : Math.max(0, Math.min(100, Math.round(50 + (cashMarginPct != null ? cashMarginPct * 0.45 : 0) - (apOverdueCents > 0 ? 15 : 0))));

  // Série Realizado vs Previsto (últimos 14 dias + próximos 14 dias, ou agrupado)
  const seriesMap = new Map();
  const bucketKey = (d) => (period === 'monthly' && win > 45 ? d.slice(0, 7) : d);
  for (const e of entries) {
    if (!['income', 'expense'].includes(e.entry_type)) continue;
    const d = e.paid_at ? diaDaOperacao(e.paid_at) : e.due_date;
    if (d < sinceDate || d > futureDate) continue;
    const k = bucketKey(d);
    const cur = seriesMap.get(k) || { date: k, realizedIn: 0, realizedOut: 0, forecastIn: 0, forecastOut: 0 };
    const paidNet = Math.max(0, Number(e.paid_cents || 0) - Number(e.refunded_cents || 0));
    const openNet = Math.max(0, Number(e.amount_cents || 0) - Number(e.discount_cents || 0) - Number(e.paid_cents || 0));
    if (e.entry_type === 'income') {
      cur.realizedIn += paidNet;
      cur.forecastIn += openNet;
    } else {
      cur.realizedOut += paidNet;
      cur.forecastOut += openNet;
    }
    seriesMap.set(k, cur);
  }
  const cashflowSeries = [...seriesMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => ({
      date: x.date,
      realizedInBrl: fromCents(x.realizedIn),
      realizedOutBrl: fromCents(x.realizedOut),
      forecastInBrl: fromCents(x.forecastIn),
      forecastOutBrl: fromCents(x.forecastOut),
      netRealizedBrl: fromCents(x.realizedIn - x.realizedOut),
    }));

  // Breakdown de despesas por categoria
  const expByCat = new Map();
  for (const e of periodEntries.filter((x) => x.entry_type === 'expense')) {
    const k = e.category_name || 'Operacional';
    const v = Math.max(0, Number(e.amount_cents || 0) - Number(e.discount_cents || 0) - Number(e.refunded_cents || 0));
    expByCat.set(k, (expByCat.get(k) || 0) + v);
  }
  if (extraAiCents > 0) expByCat.set('Inteligência Artificial (telemetria)', (expByCat.get('Inteligência Artificial (telemetria)') || 0) + extraAiCents);
  if (unbookedMediaCents > 0) expByCat.set('Tráfego Pago (importado)', (expByCat.get('Tráfego Pago (importado)') || 0) + unbookedMediaCents);

  const accounts = getAccountBalances();
  const totalAccountsBalanceCents = accounts.reduce((s, a) => s + a.balanceCents, 0);
  const contracts = listContracts();
  const pixCharges = db.prepare('SELECT * FROM fin_pix_charges ORDER BY created_at DESC LIMIT 50').all().map((p) => ({
    ...p,
    amountBrl: fromCents(p.amount_cents),
    paidBrl: fromCents(p.paid_cents),
  }));

  return {
    windowDays: win,
    period,
    asOf: now.toISOString(),
    summary: {
      negotiatedBrl: Number(negotiatedBrl.toFixed(2)),
      billedBrl: fromCents(billedCents),
      netRevenueBrl: fromCents(netRevenueCents),
      receivedBrl: fromCents(receivedCents),
      paidExpensesBrl: fromCents(paidExpensesCents),
      competenceExpensesBrl: fromCents(competenceExpensesCents + extraAiCents + unbookedMediaCents),
      cashFlowNetBrl: fromCents(cashFlowNetCents),
      operatingResultBrl: fromCents(operatingResultCents),
      grossMarginPct,
      operatingMarginPct,
      cashMarginPct,
      healthScore,
      accountsBalanceBrl: fromCents(totalAccountsBalanceCents),
      arOpenBrl: fromCents(arOpenCents),
      arOverdueBrl: fromCents(arOverdueCents),
      arOpenCount,
      apOpenBrl: fromCents(apOpenCents),
      apOverdueBrl: fromCents(apOverdueCents),
      apOpenCount,
      aiCostBrl: aiAnalytics.summary.totalCostBrl,
      aiCalls: aiAnalytics.summary.totalCalls,
      aiTokens: aiAnalytics.summary.totalTokens,
      unbookedMediaBrl: fromCents(unbookedMediaCents),
    },
    dre: {
      disclaimer: 'Demonstrativo gerencial interno baseado nos registros do CRM — não substitui contabilidade fiscal oficial.',
      grossRevenueBrl: fromCents(billedCents),
      deductionsBrl: fromCents(discountsCents + refundsCents + taxCostCents),
      netRevenueBrl: fromCents(netRevenueCents),
      directCostsBrl: fromCents(totalDirectCents),
      grossMarginBrl: fromCents(grossMarginCents),
      grossMarginPct,
      operatingExpensesBrl: fromCents(opExCents),
      operatingResultBrl: fromCents(operatingResultCents),
      operatingMarginPct,
      netResultBrl: fromCents(operatingResultCents),
    },
    cashflowSeries,
    expenseBreakdown: [...expByCat.entries()]
      .map(([category, cents]) => ({ category, amountBrl: fromCents(cents) }))
      .sort((a, b) => (b.amountBrl || 0) - (a.amountBrl || 0)),
    accounts,
    categories: db.prepare('SELECT * FROM fin_categories WHERE active = 1 ORDER BY kind, name').all(),
    entries: entries.slice(0, 150).map((e) => ({
      ...e,
      amountBrl: fromCents(e.amount_cents),
      paidBrl: fromCents(e.paid_cents),
      discountBrl: fromCents(e.discount_cents),
      refundedBrl: fromCents(e.refunded_cents),
      openBrl: fromCents(Math.max(0, Number(e.amount_cents) - Number(e.discount_cents) - Number(e.paid_cents))),
    })),
    contracts,
    pixCharges,
    ai: aiAnalytics,
    budgets: getBudgetStatuses(),
    imports: db.prepare('SELECT * FROM fin_imports ORDER BY created_at DESC LIMIT 20').all(),
  };
}

// ============================================================================
// IMPORTADOR FINANCEIRO (CSV / XLSX / OFX) + CONCILIAÇÃO SEM AUTO-ASSUMIR AMBÍGUOS
// ============================================================================
function parseBrMoney(raw) {
  const s = String(raw || '').trim().replace(/[R$\s]/g, '');
  if (!s) return null;
  const neg = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));
  const clean = s.replace(/[()+-]/g, '');
  const normalized = clean.includes(',') && clean.includes('.')
    ? clean.lastIndexOf(',') > clean.lastIndexOf('.')
      ? clean.replace(/\./g, '').replace(',', '.')
      : clean.replace(/,/g, '')
    : clean.includes(',')
      ? clean.replace(',', '.')
      : clean;
  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  return neg ? -Math.abs(num) : num;
}

function parseDateIso(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const ofx = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofx) return `${ofx[1]}-${ofx[2]}-${ofx[3]}`;
  return localDate();
}

function parseOfxTransactions(text) {
  const blocks = String(text || '').split(/<STMTTRN>/i).slice(1);
  const rows = [];
  for (const b of blocks) {
    const pick = (tag) => {
      const m = b.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'));
      return m ? m[1].trim() : '';
    };
    const amt = parseBrMoney(pick('TRNAMT'));
    if (amt === null || amt === 0) continue;
    rows.push({
      date: parseDateIso(pick('DTPOSTED')),
      title: pick('MEMO') || pick('NAME') || 'Lançamento OFX',
      amount: Math.abs(amt),
      entry_type: amt >= 0 ? 'income' : 'expense',
      external_id: pick('FITID') || '',
      category_name: amt >= 0 ? 'Receita (OFX)' : 'Despesa (OFX)',
    });
  }
  return rows;
}

function parseCsvRows(text) {
  const lines = String(text || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return { headers: [], records: [] };
  const sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ';' : ',';
  const splitLine = (l) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') inQ = !inQ;
      else if (ch === sep && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]);
  const records = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]);
    const rec = {};
    headers.forEach((h, idx) => (rec[h] = cols[idx] ?? ''));
    records.push(rec);
  }
  return { headers, records };
}

// Lido em JS (com limite de tamanho), sem abrir um Python síncrono a cada extrato.
function extractXlsxToCsvText(buf) {
  return gradeDoXlsx(buf)
    .map((linha) => Array.from(linha, (v) => String(v ?? '').replace(/;/g, ',')).join(';'))
    .join('\n');
}

export function previewFinanceImport({ filename = 'extrato.csv', contentBase64 = '', rawText = '', mapping = null } = {}) {
  const buf = contentBase64 ? Buffer.from(contentBase64, 'base64') : Buffer.from(String(rawText || ''), 'utf8');
  const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
  const ext = path.extname(filename).toLowerCase().replace('.', '') || 'csv';
  const existingFile = db.prepare("SELECT id, created_at FROM fin_imports WHERE file_hash = ? AND status = 'committed'").get(fileHash);

  let normalizedRows = [];
  let headers = [];
  let detectedMapping = mapping || {};

  if (ext === 'ofx' || buf.toString('utf8', 0, 200).includes('<OFX>')) {
    normalizedRows = parseOfxTransactions(buf.toString('utf8'));
  } else {
    const csvText = ext === 'xlsx' ? extractXlsxToCsvText(buf) : buf.toString('utf8');
    const parsed = parseCsvRows(csvText);
    headers = parsed.headers;
    const findCol = (rx) => headers.find((h) => rx.test(h.toLowerCase())) || '';
    detectedMapping = {
      date: mapping?.date || findCol(/data|date|venc|dt/),
      title: mapping?.title || findCol(/desc|hist|t[ií]tulo|memo|nome|lanc/),
      amount: mapping?.amount || findCol(/valor|amount|total|quantia/),
      type: mapping?.type || findCol(/tipo|type|natureza|d\/c/),
      category: mapping?.category || findCol(/categ|grupo/),
    };

    for (const r of parsed.records) {
      const amt = parseBrMoney(r[detectedMapping.amount]);
      const title = String(r[detectedMapping.title] || '').trim();
      if (!title || amt === null || amt === 0) continue;
      const typeRaw = String(r[detectedMapping.type] || '').toLowerCase();
      const isIncome = typeRaw ? /rec|cred|entr|in|c\b/.test(typeRaw) : amt > 0;
      normalizedRows.push({
        date: parseDateIso(r[detectedMapping.date]),
        title,
        amount: Math.abs(amt),
        entry_type: isIncome ? 'income' : 'expense',
        category_name: String(r[detectedMapping.category] || (isIncome ? 'Receita importada' : 'Despesa importada')).trim(),
        external_id: '',
      });
    }
  }

  // Deduplicação por hash + sugestão de conciliação (marcando ambiguidade sem confirmar automaticamente)
  const existingEntries = db.prepare("SELECT id, title, entry_type, amount_cents, due_date, status, dedupe_hash FROM fin_entries WHERE status != 'canceled'").all();
  const hashSet = new Set(existingEntries.map((e) => e.dedupe_hash).filter(Boolean));

  let validCount = 0;
  let duplicateCount = 0;
  const rows = normalizedRows.map((row) => {
    const cents = toCents(row.amount);
    const dedupeHash = crypto
      .createHash('sha1')
      .update(`${row.date}|${row.entry_type}|${cents}|${row.title.toLowerCase()}|${row.external_id}`)
      .digest('hex');
    const isDuplicate = hashSet.has(dedupeHash);
    if (isDuplicate) duplicateCount += 1;
    else validCount += 1;

    // Candidatos de conciliação (mesmo tipo e valor exato dentro de +-3 dias)
    const candidates = existingEntries.filter((e) => {
      if (e.entry_type !== row.entry_type || Number(e.amount_cents) !== cents) return false;
      const diffDays = Math.abs((new Date(`${e.due_date}T12:00:00Z`).getTime() - new Date(`${row.date}T12:00:00Z`).getTime()) / 86400_000);
      return diffDays <= 3;
    });

    return {
      ...row,
      amountCents: cents,
      dedupeHash,
      isDuplicate,
      reconciliationSuggestion:
        candidates.length === 1
          ? { status: 'suggested_match', entryId: candidates[0].id, title: candidates[0].title }
          : candidates.length > 1
            ? { status: 'ambiguous', count: candidates.length, note: 'Múltiplos lançamentos compatíveis — requer confirmação manual.' }
            : { status: 'new' },
    };
  });

  return {
    ok: true,
    filename,
    format: ext,
    fileHash,
    alreadyImportedFile: Boolean(existingFile),
    headers,
    mapping: detectedMapping,
    stats: {
      totalRows: rows.length,
      validRows: validCount,
      duplicateRows: duplicateCount,
      totalIncomeBrl: fromCents(rows.filter((r) => !r.isDuplicate && r.entry_type === 'income').reduce((s, r) => s + r.amountCents, 0)),
      totalExpenseBrl: fromCents(rows.filter((r) => !r.isDuplicate && r.entry_type === 'expense').reduce((s, r) => s + r.amountCents, 0)),
    },
    previewRows: rows.slice(0, 50),
    allRows: rows,
  };
}

export function commitFinanceImport({ filename = 'extrato.csv', contentBase64 = '', rawText = '', mapping = null, accountId = 'acc_main', allowDuplicateFile = false, actor = 'owner' } = {}) {
  const prev = previewFinanceImport({ filename, contentBase64, rawText, mapping });
  if (prev.alreadyImportedFile && !allowDuplicateFile) {
    throw new Error('Este arquivo financeiro já foi importado anteriormente (bloqueado para evitar duplicação).');
  }
  const importId = uid('fimp');
  const now = new Date().toISOString();
  const toInsert = prev.allRows.filter((r) => !r.isDuplicate);

  let inserted = 0;
  for (const r of toInsert) {
    createFinancialEntry(
      {
        entry_type: r.entry_type,
        title: r.title,
        category_name: r.category_name,
        amount_cents: r.amountCents,
        account_id: accountId,
        competence_date: r.date,
        due_date: r.date,
        status: 'paid',
        paid_at: `${r.date}T12:00:00.000Z`,
        origin_type: 'import',
        origin_ref_id: importId,
        dedupe_hash: r.dedupeHash,
        import_id: importId,
      },
      { actor }
    );
    inserted += 1;
  }

  db.prepare(
    `INSERT INTO fin_imports (id, filename, format, file_hash, account_id, total_rows, valid_rows, duplicate_rows, status, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'committed', ?, ?)`
  ).run(importId, prev.filename, prev.format, prev.fileHash, accountId, prev.stats.totalRows, inserted, prev.stats.duplicateRows, JSON.stringify(prev.stats), now);

  logFinanceAudit('import', importId, 'commit', { actor, after: { filename: prev.filename, inserted, duplicates: prev.stats.duplicateRows } });
  return { ok: true, importId, inserted, duplicatesSkipped: prev.stats.duplicateRows };
}

export function revertFinanceImport(importId, { actor = 'owner' } = {}) {
  const imp = db.prepare('SELECT * FROM fin_imports WHERE id = ?').get(importId);
  if (!imp) throw new Error('Importação não encontrada.');
  const deleted = db.prepare('DELETE FROM fin_entries WHERE import_id = ?').run(importId).changes;
  db.prepare("UPDATE fin_imports SET status = 'reverted' WHERE id = ?").run(importId);
  logFinanceAudit('import', importId, 'revert', { actor, after: { deletedEntries: deleted } });
  return { ok: true, deletedEntries: deleted };
}

// ============================================================================
// PREVISÃO CONSERVADORA & OTIMIZAÇÃO DE CUSTOS (SEM INVENTAR NÚMEROS!)
// ============================================================================
export function getFinancialForecast({ horizonDays = 30 } = {}) {
  const now = new Date();
  const todayStr = localDate(now);
  const horizonStr = localDate(now.getTime() + Math.max(7, Number(horizonDays) || 30) * 86400_000);

  const scheduledInCents =
    db
      .prepare("SELECT COALESCE(SUM(amount_cents - discount_cents - paid_cents), 0) as s FROM fin_entries WHERE entry_type = 'income' AND status IN ('pending','partial','planned','overdue') AND due_date <= ?")
      .get(horizonStr)?.s || 0;
  const scheduledOutCents =
    db
      .prepare("SELECT COALESCE(SUM(amount_cents - discount_cents - paid_cents), 0) as s FROM fin_entries WHERE entry_type = 'expense' AND status IN ('pending','partial','planned','overdue') AND due_date <= ?")
      .get(horizonStr)?.s || 0;

  // Projeção conservadora do ritmo de IA baseado nos últimos 14 dias observados
  const ai14 = getAiUsageAnalytics({ days: 14 });
  const dailyAiBrl = ai14.summary.totalCostBrl ? ai14.summary.totalCostBrl / 14 : 0;
  const projectedAiBrl = Number((dailyAiBrl * Math.max(7, Number(horizonDays) || 30)).toFixed(2));

  const accounts = getAccountBalances();
  const currentBalanceCents = accounts.reduce((s, a) => s + a.balanceCents, 0);
  const projectedEndBalanceCents = currentBalanceCents + Number(scheduledInCents) - Number(scheduledOutCents) - toCents(projectedAiBrl);

  return {
    horizonDays: Math.max(7, Number(horizonDays) || 30),
    asOf: todayStr,
    until: horizonStr,
    currentBalanceBrl: fromCents(currentBalanceCents),
    scheduledReceivablesBrl: fromCents(scheduledInCents),
    scheduledPayablesBrl: fromCents(scheduledOutCents),
    projectedAiCostBrl: projectedAiBrl,
    projectedEndBalanceBrl: fromCents(projectedEndBalanceCents),
    basis: 'Baseado apenas em contas a receber/pagar já cadastradas e no ritmo real de consumo de IA dos últimos 14 dias. Não inclui vendas futuras não contratadas.',
  };
}

export function getCostOptimization({ days = 30 } = {}) {
  const overview = computeFinancialOverview({ days });
  const ai = overview.ai;
  const campaigns = getCampaignProfitability({ days });
  const projects = getProjectProfitability({ days });
  const recommendations = [];

  for (const w of ai.wasteFindings || []) {
    recommendations.push({
      area: 'ia',
      severity: w.severity,
      title: w.title,
      evidence: w.evidence,
      action: w.recommendation,
    });
  }

  for (const c of campaigns) {
    if (c.mediaSpendBrl > 0 && c.attributedRevenueBrl === 0) {
      recommendations.push({
        area: 'campanhas',
        severity: 'high',
        title: `Campanha "${c.name}" gastou R$ ${c.mediaSpendBrl.toFixed(2)} sem receita atribuída`,
        evidence: `Leads: ${c.leads} · Vendas: ${c.sales} · Custo de IA nos leads: R$ ${c.aiCostBrl.toFixed(2)}.`,
        action: 'Revisar segmentação, criativos ou gargalo de atendimento antes de manter a verba.',
      });
    } else if (c.contributionMarginBrl < 0 && c.totalCostBrl > 0) {
      recommendations.push({
        area: 'campanhas',
        severity: 'medium',
        title: `Margem negativa em "${c.name}" (R$ ${c.contributionMarginBrl.toFixed(2)})`,
        evidence: `Receita R$ ${c.attributedRevenueBrl.toFixed(2)} vs Mídia+IA R$ ${c.totalCostBrl.toFixed(2)}.`,
        action: 'Comparar ROAS aparente contra margem líquida considerando custo de atendimento.',
      });
    }
  }

  for (const p of projects) {
    if (p.marginPct !== null && p.marginPct < 15) {
      recommendations.push({
        area: 'projetos',
        severity: 'medium',
        title: `Projeto "${p.name}" com margem baixa (${p.marginPct}%)`,
        evidence: `Receita R$ ${p.revenueBrl.toFixed(2)} · Custos diretos + IA R$ ${p.totalCostBrl.toFixed(2)}.`,
        action: 'Revisar escopo, horas/fornecedores e consumo de IA alocado ao projeto.',
      });
    }
  }

  if (overview.summary.apOverdueBrl > 0) {
    recommendations.push({
      area: 'caixa',
      severity: 'high',
      title: `R$ ${overview.summary.apOverdueBrl.toFixed(2)} em contas a pagar vencidas`,
      evidence: `Total a pagar em aberto: R$ ${overview.summary.apOpenBrl.toFixed(2)}.`,
      action: 'Regularizar títulos vencidos para evitar juros e multas.',
    });
  }

  return {
    windowDays: days,
    recommendationsCount: recommendations.length,
    recommendations,
    expenseTopCategories: overview.expenseBreakdown.slice(0, 6),
  };
}

export function compareFinancialPeriods({ days = 30 } = {}) {
  const win = Math.max(7, Math.min(180, Number(days) || 30));
  const now = Date.now();
  const curStart = localDate(now - win * 86400_000);
  const prevStart = localDate(now - win * 2 * 86400_000);
  const today = localDate(now);

  const sumWindow = (from, to) => {
    const inc =
      db
        .prepare("SELECT COALESCE(SUM(paid_cents - refunded_cents), 0) as s FROM fin_entries WHERE entry_type = 'income' AND status != 'canceled' AND competence_date >= ? AND competence_date < ?")
        .get(from, to)?.s || 0;
    const exp =
      db
        .prepare("SELECT COALESCE(SUM(amount_cents - discount_cents - refunded_cents), 0) as s FROM fin_entries WHERE entry_type = 'expense' AND status != 'canceled' AND competence_date >= ? AND competence_date < ?")
        .get(from, to)?.s || 0;
    const aiMicro =
      db
        .prepare('SELECT COALESCE(SUM(COALESCE(confirmed_cost_brl_micro, estimated_cost_brl_micro, 0)), 0) as m FROM ai_usage_events WHERE created_at >= ? AND created_at < ?')
        .get(`${from}T00:00:00.000Z`, `${to}T00:00:00.000Z`)?.m || 0;
    return {
      receivedBrl: fromCents(inc),
      expensesBrl: fromCents(exp),
      aiCostBrl: Number((microToBrl(aiMicro) || 0).toFixed(4)),
    };
  };

  const current = sumWindow(curStart, `${today}z`);
  const previous = sumWindow(prevStart, curStart);
  const deltaPct = (cur, prev) => (prev > 0 ? Number((((cur - prev) / prev) * 100).toFixed(1)) : null);

  return {
    windowDays: win,
    currentPeriod: { from: curStart, to: today, ...current },
    previousPeriod: { from: prevStart, to: curStart, ...previous },
    deltasPct: {
      received: deltaPct(current.receivedBrl, previous.receivedBrl),
      expenses: deltaPct(current.expensesBrl, previous.expensesBrl),
      aiCost: deltaPct(current.aiCostBrl, previous.aiCostBrl),
    },
  };
}

aoAbrirUnidade(initFinanceV3Schema);
