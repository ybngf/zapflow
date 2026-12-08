// ============================================================================
// ZapFlow OS — Motor de Kanban Comercial & Operacional
// Persistência transacional de etapas e ordenação (sort_order), histórico
// auditável (kanban_history), validações reais e sincronização coerente
// com Clientes, Propostas, Pedidos e Financeiro 3.0 (sem forjar pagamento).
// ============================================================================

import { db, getSetting, setSetting, uid, aoAbrirUnidade } from './db.mjs';
import { logFinanceAudit, syncOrderToFinance } from './finance-v3.mjs';
import { applyOrderStockLifecycle } from './catalog-v3.mjs';
import { todasAsEtapas, funilDaEtapa, PRINCIPAL } from './funis.mjs';

export function initKanbanSchema() {
  try { db.exec('ALTER TABLE contacts ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0'); } catch {}
  try { db.exec('ALTER TABLE contacts ADD COLUMN updated_at TEXT'); } catch {}
  try { db.exec('ALTER TABLE orders ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0'); } catch {}
  try { db.exec('ALTER TABLE orders ADD COLUMN updated_at TEXT'); } catch {}

  db.exec(`
    CREATE TABLE IF NOT EXISTS kanban_history (
      id TEXT PRIMARY KEY,
      board TEXT NOT NULL, -- 'commercial' | 'operational'
      entity_id TEXT NOT NULL,
      entity_name TEXT NOT NULL,
      from_stage TEXT,
      to_stage TEXT NOT NULL,
      from_position INTEGER,
      to_position INTEGER,
      actor TEXT NOT NULL DEFAULT 'owner',
      note TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_kanban_hist_board_at ON kanban_history(board, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_kanban_hist_entity ON kanban_history(entity_id, created_at DESC);
  `);
}

aoAbrirUnidade(initKanbanSchema);

export function getValidStages(board) {
  if (board === 'commercial') {
    const stages = getSetting('commercial_stages', []);
    if (Array.isArray(stages) && stages.length > 0) return stages;
    return [
      { id: 'novo', label: 'Novo' },
      { id: 'qualificacao', label: 'Em análise' },
      { id: 'proposta', label: 'Proposta' },
      { id: 'reuniao', label: 'Reunião' },
      { id: 'fechado', label: 'Fechado' },
    ];
  }
  const stages = getSetting('operational_stages', []);
  if (Array.isArray(stages) && stages.length > 0) return stages;
  return [
    { id: 'recebido', label: 'Recebido' },
    { id: 'preparo', label: 'Em andamento' },
    { id: 'entrega', label: 'Pronto / Envio' },
    { id: 'concluido', label: 'Concluído' },
  ];
}

export function recordKanbanHistory({
  board,
  entityId,
  entityName,
  fromStage,
  toStage,
  fromPosition = null,
  toPosition = null,
  actor = 'owner',
  note = '',
  meta = {},
}) {
  const id = uid('kbh');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO kanban_history (id, board, entity_id, entity_name, from_stage, to_stage, from_position, to_position, actor, note, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    board,
    entityId,
    entityName,
    fromStage ?? null,
    toStage,
    fromPosition,
    toPosition,
    actor,
    note,
    JSON.stringify(meta || {}),
    now
  );
  return { id, board, entity_id: entityId, entity_name: entityName, from_stage: fromStage ?? null, to_stage: toStage, from_position: fromPosition, to_position: toPosition, actor, note, meta, created_at: now };
}

export function listKanbanHistory({ board = null, entityId = null, limit = 60 } = {}) {
  const clauses = [];
  const params = [];
  if (board) {
    clauses.push('board = ?');
    params.push(board);
  }
  if (entityId) {
    clauses.push('entity_id = ?');
    params.push(entityId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const maxRows = Math.max(1, Math.min(200, Number(limit) || 60));
  const rows = db
    .prepare(`SELECT * FROM kanban_history ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, maxRows);
  return rows.map((r) => ({ ...r, meta: JSON.parse(r.meta_json || '{}') }));
}

function getContactFinancialSnapshot(contactId) {
  try {
    const entries = db
      .prepare(
        `SELECT status, amount_cents, paid_cents, refunded_cents
         FROM fin_entries
         WHERE contact_id = ? AND entry_type = 'income' AND status != 'canceled'`
      )
      .all(contactId);
    const ordersCount = Number(
      db.prepare("SELECT COUNT(*) as c FROM orders WHERE contact_id = ? AND op_stage != 'cancelado'").get(contactId)?.c || 0
    );
    const proposalsCount = Number(
      db.prepare('SELECT COUNT(*) as c FROM proposals WHERE contact_id = ?').get(contactId)?.c || 0
    );
    let billedCents = 0;
    let paidCents = 0;
    for (const e of entries) {
      billedCents += Number(e.amount_cents || 0);
      paidCents += Math.max(0, Number(e.paid_cents || 0) - Number(e.refunded_cents || 0));
    }
    const openCents = Math.max(0, billedCents - paidCents);
    const status =
      billedCents === 0 ? 'no_order' : openCents === 0 ? 'paid' : paidCents > 0 ? 'partial' : 'pending';
    return {
      status,
      ordersCount,
      proposalsCount,
      billedBrl: Number((billedCents / 100).toFixed(2)),
      receivedBrl: Number((paidCents / 100).toFixed(2)),
      openBrl: Number((openCents / 100).toFixed(2)),
    };
  } catch {
    return { status: 'no_order', ordersCount: 0, proposalsCount: 0, billedBrl: 0, receivedBrl: 0, openBrl: 0 };
  }
}

/**
 * Movimenta e/ou reordena um card no Kanban Comercial (contacts) ou Operacional (orders).
 * Operação transacional: garante persistência de etapa + sort_order + histórico + sync.
 * Regra crítica: mover para 'fechado' ou 'concluido' NUNCA confirma pagamento automaticamente.
 */
export function moveKanbanCard({
  board,
  entityId,
  toStage,
  toIndex = null,
  actor = 'owner',
  note = '',
}) {
  if (!['commercial', 'operational'].includes(board)) {
    const err = new Error('Quadro inválido. Use "commercial" ou "operational".');
    err.statusCode = 400;
    throw err;
  }
  if (!entityId || !toStage) {
    const err = new Error('entityId e toStage são obrigatórios.');
    err.statusCode = 400;
    throw err;
  }

  // Comercial: vale etapa de qualquer funil (o id da etapa diz o funil; mover para outro funil leva o cliente junto).
  const validStages = board === 'commercial' ? todasAsEtapas() : getValidStages(board);
  const allowCancel = board === 'operational' && toStage === 'cancelado';
  const stageDef = validStages.find((s) => s.id === toStage);
  if (!stageDef && !allowCancel) {
    const err = new Error(`Etapa "${toStage}" não existe no funil ${board === 'commercial' ? 'comercial' : 'operacional'}.`);
    err.statusCode = 400;
    throw err;
  }

  const now = new Date().toISOString();

  if (board === 'commercial') {
    const cur = db.prepare('SELECT * FROM contacts WHERE id = ?').get(entityId);
    if (!cur) {
      const err = new Error('Lead / cliente não encontrado.');
      err.statusCode = 404;
      throw err;
    }

    const fromStage = cur.stage;
    const fromPosition = Number(cur.sort_order || 0);

    // Lista atual da coluna de destino ordenada
    const destRows = db
      .prepare('SELECT id FROM contacts WHERE stage = ? AND id != ? ORDER BY sort_order ASC, COALESCE(last_message_at, created_at) DESC')
      .all(toStage, entityId)
      .map((r) => r.id);

    const insertAt =
      toIndex === null || toIndex === undefined || Number.isNaN(Number(toIndex))
        ? destRows.length
        : Math.max(0, Math.min(destRows.length, Number(toIndex)));

    destRows.splice(insertAt, 0, entityId);

    db.exec('BEGIN');
    try {
      const funil = funilDaEtapa(toStage);
      db.prepare('UPDATE contacts SET stage = ?, sort_order = ?, updated_at = ?, funil_id = ? WHERE id = ?').run(
        toStage,
        insertAt,
        now,
        funil && funil !== PRINCIPAL ? funil : null,
        entityId
      );
      const updDest = db.prepare('UPDATE contacts SET sort_order = ? WHERE id = ?');
      destRows.forEach((id, idx) => updDest.run(idx, id));

      if (fromStage !== toStage) {
        const srcRows = db
          .prepare('SELECT id FROM contacts WHERE stage = ? ORDER BY sort_order ASC, COALESCE(last_message_at, created_at) DESC')
          .all(fromStage);
        srcRows.forEach((r, idx) => updDest.run(idx, r.id));
      }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }

    const financial = getContactFinancialSnapshot(entityId);
    const stageChanged = fromStage !== toStage;
    const posChanged = fromPosition !== insertAt;

    let historyEntry = null;
    if (stageChanged || posChanged) {
      const stageLabel = stageDef?.label || toStage;
      const autoNote =
        note ||
        (toStage === 'fechado' && financial.status !== 'paid'
          ? 'Negociação fechada no funil — aguardando pedido/confirmação real de pagamento no Financeiro.'
          : stageChanged
            ? `Movido para ${stageLabel}`
            : `Reordenado em ${stageLabel}`);

      historyEntry = recordKanbanHistory({
        board: 'commercial',
        entityId,
        entityName: cur.name,
        fromStage,
        toStage,
        fromPosition,
        toPosition: insertAt,
        actor,
        note: autoNote,
        meta: { dealValue: Number(cur.deal_value || 0), financialStatus: financial.status },
      });
    }

    const updated = db.prepare('SELECT * FROM contacts WHERE id = ?').get(entityId);
    return {
      ok: true,
      board: 'commercial',
      entity: { ...updated, dossier: JSON.parse(updated.dossier_json || '{}') },
      financial,
      paymentNotice:
        stageChanged && toStage === 'fechado' && financial.status !== 'paid'
          ? 'Negociação marcada como fechada. O pagamento continua pendente até confirmação real no Financeiro.'
          : null,
      historyEntry,
    };
  }

  // --- Board Operacional (orders) ---
  const cur = db.prepare('SELECT * FROM orders WHERE id = ?').get(entityId);
  if (!cur) {
    const err = new Error('Pedido não encontrado.');
    err.statusCode = 404;
    throw err;
  }

  const fromStage = cur.op_stage;
  const fromPosition = Number(cur.sort_order || 0);

  const destRows = db
    .prepare('SELECT id FROM orders WHERE op_stage = ? AND id != ? ORDER BY sort_order ASC, created_at DESC')
    .all(toStage, entityId)
    .map((r) => r.id);

  const insertAt =
    toIndex === null || toIndex === undefined || Number.isNaN(Number(toIndex))
      ? destRows.length
      : Math.max(0, Math.min(destRows.length, Number(toIndex)));

  destRows.splice(insertAt, 0, entityId);

  let financeSyncNote = '';
  let stockRestored = false;

  db.exec('BEGIN');
  try {
    db.prepare('UPDATE orders SET op_stage = ?, sort_order = ?, updated_at = ? WHERE id = ?').run(
      toStage,
      insertAt,
      now,
      entityId
    );
    const updDest = db.prepare('UPDATE orders SET sort_order = ? WHERE id = ?');
    destRows.forEach((id, idx) => updDest.run(idx, id));

    if (fromStage !== toStage) {
      const srcRows = db
        .prepare('SELECT id FROM orders WHERE op_stage = ? ORDER BY sort_order ASC, created_at DESC')
        .all(fromStage);
      srcRows.forEach((r, idx) => updDest.run(idx, r.id));
    }

    // Cancelamento de pedido: cancela título em aberto no Financeiro (nunca apaga recebido) e libera/devolve estoque
    if (toStage === 'cancelado' && fromStage !== 'cancelado') {
      const finEntry = db
        .prepare("SELECT * FROM fin_entries WHERE origin_type = 'order' AND (order_id = ? OR origin_ref_id = ?)")
        .get(entityId, entityId);
      if (finEntry && Number(finEntry.paid_cents || 0) === 0 && finEntry.status !== 'canceled') {
        db.prepare("UPDATE fin_entries SET status = 'canceled', updated_at = ? WHERE id = ?").run(now, finEntry.id);
        logFinanceAudit('finance_entry', finEntry.id, 'cancel_by_order', {
          actor,
          before: { status: finEntry.status },
          after: { status: 'canceled', orderId: entityId },
        });
        financeSyncNote = 'Título financeiro em aberto cancelado automaticamente.';
      } else if (finEntry && Number(finEntry.paid_cents || 0) > 0) {
        financeSyncNote = 'Pedido cancelado — há valor já recebido no Financeiro que exige estorno manual.';
      }
      if (cur.stock_state && cur.stock_state !== 'none') {
        const sr = applyOrderStockLifecycle(cur, 'canceled', { actor, skipTransaction: true });
        stockRestored = Boolean(sr?.stockRestored);
      } else if (cur.product_id && Number(cur.quantity) > 0) {
        // Fallback para pedidos legados anteriores ao stock_state
        const prod = db.prepare('SELECT id, stock FROM products WHERE id = ?').get(cur.product_id);
        if (prod && Number(prod.stock) >= 0) {
          db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(Number(cur.quantity), prod.id);
          stockRestored = true;
        }
      }
    }

    // Execução/confirmação de pedido: converte reserva em baixa definitiva (sem duplicar!)
    if (toStage !== 'cancelado' && toStage !== 'recebido' && fromStage !== toStage) {
      const latestForStock = db.prepare('SELECT * FROM orders WHERE id = ?').get(entityId);
      if (latestForStock && latestForStock.product_id && latestForStock.stock_state !== 'deducted') {
        applyOrderStockLifecycle(latestForStock, 'confirmed', { actor, skipTransaction: true });
      }
    }

    // Reativação de pedido cancelado: reabre título cancelado como 'pending' (sem confirmar pagamento!) e reaplica estoque
    if (fromStage === 'cancelado' && toStage !== 'cancelado') {
      const finEntry = db
        .prepare("SELECT * FROM fin_entries WHERE origin_type = 'order' AND (order_id = ? OR origin_ref_id = ?)")
        .get(entityId, entityId);
      if (finEntry && finEntry.status === 'canceled') {
        db.prepare("UPDATE fin_entries SET status = 'pending', updated_at = ? WHERE id = ?").run(now, finEntry.id);
        logFinanceAudit('finance_entry', finEntry.id, 'reopen_by_order', {
          actor,
          before: { status: 'canceled' },
          after: { status: 'pending', orderId: entityId },
        });
        financeSyncNote = 'Título financeiro reaberto como a receber.';
      }
      const reopened = db.prepare('SELECT * FROM orders WHERE id = ?').get(entityId);
      if (reopened && reopened.product_id) {
        applyOrderStockLifecycle(reopened, toStage === 'recebido' ? 'created' : 'confirmed', { actor, skipTransaction: true });
      }
    }

    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }

  const updated = db.prepare('SELECT * FROM orders WHERE id = ?').get(entityId);
  // Garante vínculo no Financeiro (sempre pendente até confirmação real de pagamento)
  if (toStage !== 'cancelado') {
    try { syncOrderToFinance(updated); } catch {}
  }

  const finEntry = db
    .prepare("SELECT id, status, amount_cents, paid_cents, refunded_cents FROM fin_entries WHERE origin_type = 'order' AND (order_id = ? OR origin_ref_id = ?)")
    .get(entityId, entityId);
  const isPaid = finEntry && Number(finEntry.paid_cents || 0) - Number(finEntry.refunded_cents || 0) >= Number(finEntry.amount_cents || 1);

  const stageChanged = fromStage !== toStage;
  const posChanged = fromPosition !== insertAt;
  let historyEntry = null;
  if (stageChanged || posChanged) {
    const stageLabel = stageDef?.label || (toStage === 'cancelado' ? 'Cancelado' : toStage);
    historyEntry = recordKanbanHistory({
      board: 'operational',
      entityId,
      entityName: `${updated.customer_name} · ${updated.item_name}`,
      fromStage,
      toStage,
      fromPosition,
      toPosition: insertAt,
      actor,
      note:
        note ||
        financeSyncNote ||
        (toStage === 'concluido' && !isPaid
          ? 'Pedido concluído operacionalmente — pagamento segue pendente até liquidação no Financeiro.'
          : stageChanged
            ? `Pedido movido para ${stageLabel}`
            : `Reordenado em ${stageLabel}`),
      meta: { totalAmount: Number(updated.total_amount || 0), stockRestored, financeStatus: finEntry?.status || 'none' },
    });
  }

  return {
    ok: true,
    board: 'operational',
    entity: updated,
    financeEntry: finEntry || null,
    stockRestored,
    paymentNotice:
      stageChanged && toStage === 'concluido' && !isPaid
        ? 'Pedido concluído na esteira. O recebimento permanece pendente até confirmação no Financeiro.'
        : financeSyncNote || null,
    historyEntry,
  };
}

export function updateBoardStages({ kind, stages }) {
  if (!['commercial', 'operational'].includes(kind)) {
    const err = new Error('Tipo de funil inválido.');
    err.statusCode = 400;
    throw err;
  }
  if (!Array.isArray(stages) || stages.length === 0) {
    const err = new Error('Informe pelo menos uma etapa válida.');
    err.statusCode = 400;
    throw err;
  }
  const seen = new Set();
  const clean = [];
  for (const s of stages) {
    const id = String(s?.id || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');
    const label = String(s?.label || '').trim().slice(0, 60);
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    clean.push({ id, label });
  }
  if (clean.length === 0) {
    const err = new Error('Nenhuma etapa válida encontrada.');
    err.statusCode = 400;
    throw err;
  }

  // Proteção contra remoção de etapa que ainda possui registros
  const validIds = new Set(clean.map((s) => s.id));
  if (kind === 'commercial') {
    // Só os clientes do funil Principal: os dos outros funis têm as etapas deles.
    const used = db.prepare("SELECT DISTINCT stage FROM contacts WHERE funil_id IS NULL OR funil_id = ''").all().map((r) => r.stage);
    const orphaned = used.filter((st) => st && !validIds.has(st));
    if (orphaned.length > 0) {
      const err = new Error(`Não é possível remover a etapa "${orphaned[0]}" porque ainda existem leads nela. Mova-os primeiro.`);
      err.statusCode = 409;
      throw err;
    }
    setSetting('commercial_stages', clean);
  } else {
    const used = db.prepare("SELECT DISTINCT op_stage FROM orders WHERE op_stage != 'cancelado'").all().map((r) => r.op_stage);
    const orphaned = used.filter((st) => st && !validIds.has(st));
    if (orphaned.length > 0) {
      const err = new Error(`Não é possível remover a etapa "${orphaned[0]}" porque ainda existem pedidos nela. Mova-os primeiro.`);
      err.statusCode = 409;
      throw err;
    }
    setSetting('operational_stages', clean);
  }

  return clean;
}
