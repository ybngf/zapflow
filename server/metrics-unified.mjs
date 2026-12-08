// ============================================================================
// ZapFlow OS — Single Source of Truth de Indicadores Operacionais & Financeiros
// Garante consistência entre Dashboard, Sidebar, Funil, Propostas, Clientes,
// Conversas, Agenda, Rastreamento, Catálogo e Financeiro 3.0.
// ============================================================================

import { db, getSetting, localDate } from './db.mjs';
import { computeFinancialOverview } from './finance-v3.mjs';
import { getTrackingHealth, detectRevenueLeakage } from './tracking-v3.mjs';

const CLOSED_STAGE_IDS = new Set(['fechado', 'ganho', 'won', 'concluido']);
const LOST_STAGE_IDS = new Set(['perdido', 'lost', 'cancelado', 'descartado']);

function isoDateDaysAgo(daysAgo) {
  return localDate(Date.now() - daysAgo * 86400_000);
}

function safeTableCount(sql, ...params) {
  try {
    return Number(db.prepare(sql).get(...params)?.c || 0);
  } catch {
    return 0;
  }
}

export function isClosedCommercialStage(stage) {
  return CLOSED_STAGE_IDS.has(String(stage || '').toLowerCase());
}

export function isLostCommercialStage(stage) {
  return LOST_STAGE_IDS.has(String(stage || '').toLowerCase());
}

export function computeUnifiedMetrics({
  days = 30,
  whatsappStatus = null,
  voiceStatus = null,
  publicApisCount = 0,
  googleCalendarStatus = null,
  // Cargos 2.0: quando o cargo vê só parte da unidade, os números são só desses clientes.
  filtroCliente = null,
} = {}) {
  const doAlcance = (id) => !filtroCliente || filtroCliente(id);
  const windowDays = Math.max(1, Math.min(365, Number(days) || 30));
  const today = localDate();
  const sinceIso = `${isoDateDaysAgo(windowDays)}T00:00:00.000Z`;

  // 1. Financeiro 3.0 (fonte oficial financeira)
  const finOverview = computeFinancialOverview({ days: windowDays });
  const fs = finOverview.summary || {};

  // Série real dos últimos 7 dias (caixa recebido + faturado + saídas) — ZERO valores hardcoded
  const last7Dates = Array.from({ length: 7 }, (_, i) => isoDateDaysAgo(6 - i));
  const finByDate = new Map();
  for (const row of finOverview.cashflowSeries || []) {
    if (row.date) finByDate.set(row.date, row);
  }
  const activitySeries7d = last7Dates.map((date) => {
    const f = finByDate.get(date);
    const received = Number(f?.inflowRealizedBrl || 0);
    const billed = Number(f?.inflowForecastBrl || 0) + received;
    const paidOut = Number(f?.outflowRealizedBrl || 0);
    return {
      date,
      label: `${date.slice(8, 10)}/${date.slice(5, 7)}`,
      receivedBrl: Number(received.toFixed(2)),
      billedBrl: Number(billed.toFixed(2)),
      expensesBrl: Number(paidOut.toFixed(2)),
    };
  });

  // 2. Contatos & Pipeline Comercial (separa negociação ativa de fechados/perdidos)
  const contacts = db.prepare('SELECT id, name, stage, deal_value, last_message_at, created_at FROM contacts').all().filter((c) => doAlcance(c.id));
  const activeNegotiations = contacts.filter((c) => !isClosedCommercialStage(c.stage) && !isLostCommercialStage(c.stage));
  const closedDeals = contacts.filter((c) => isClosedCommercialStage(c.stage));
  const lostDeals = contacts.filter((c) => isLostCommercialStage(c.stage));

  const negotiationValueBrl = Number(
    activeNegotiations.reduce((sum, c) => sum + (Number(c.deal_value) || 0), 0).toFixed(2)
  );
  const closedDealsValueBrl = Number(
    closedDeals.reduce((sum, c) => sum + (Number(c.deal_value) || 0), 0).toFixed(2)
  );
  const conversionRatePct = contacts.length > 0 ? Math.round((closedDeals.length / contacts.length) * 100) : null;

  // 3. Pedidos (Operacional)
  const orders = db.prepare('SELECT id, contact_id, total_amount, op_stage, created_at FROM orders').all().filter((o) => doAlcance(o.contact_id));
  const activeOrders = orders.filter((o) => o.op_stage !== 'concluido' && o.op_stage !== 'cancelado');
  const completedOrders = orders.filter((o) => o.op_stage === 'concluido');
  const canceledOrders = orders.filter((o) => o.op_stage === 'cancelado');
  const validOrders = orders.filter((o) => o.op_stage !== 'cancelado');
  const ordersTotalBrl = Number(
    validOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0).toFixed(2)
  );
  const ordersToday = validOrders.filter((o) => o.created_at && localDate(o.created_at) === today);
  const ordersTodayBrl = Number(
    ordersToday.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0).toFixed(2)
  );
  const completionRatePct = validOrders.length > 0 ? Math.round((completedOrders.length / validOrders.length) * 100) : null;

  // 4. Mapa financeiro real por contato (evita misturar deal_value com receita recebida!)
  const byContactFinancial = {};
  try {
    const finEntries = db
      .prepare(
        `SELECT contact_id, entry_type, status, amount_cents, paid_cents, refunded_cents, origin_type
         FROM fin_entries
         WHERE contact_id IS NOT NULL AND status != 'canceled'`
      )
      .all();
    for (const e of finEntries) {
      if (!byContactFinancial[e.contact_id]) {
        byContactFinancial[e.contact_id] = {
          billedBrl: 0,
          receivedBrl: 0,
          openBrl: 0,
          overdueCount: 0,
          ordersCount: 0,
          paymentStatus: 'none', // 'paid' | 'partial' | 'pending' | 'overdue' | 'none'
        };
      }
      if (e.entry_type === 'income') {
        const netPaid = Math.max(0, Number(e.paid_cents || 0) - Number(e.refunded_cents || 0));
        const open = Math.max(0, Number(e.amount_cents || 0) - netPaid);
        byContactFinancial[e.contact_id].billedBrl += Number(e.amount_cents || 0) / 100;
        byContactFinancial[e.contact_id].receivedBrl += netPaid / 100;
        byContactFinancial[e.contact_id].openBrl += open / 100;
        if (e.status === 'overdue') byContactFinancial[e.contact_id].overdueCount += 1;
        if (e.origin_type === 'order') byContactFinancial[e.contact_id].ordersCount += 1;
      }
    }
    for (const cid of Object.keys(byContactFinancial)) {
      const m = byContactFinancial[cid];
      m.billedBrl = Number(m.billedBrl.toFixed(2));
      m.receivedBrl = Number(m.receivedBrl.toFixed(2));
      m.openBrl = Number(m.openBrl.toFixed(2));
      if (m.billedBrl <= 0) m.paymentStatus = 'none';
      else if (m.openBrl <= 0 && m.receivedBrl > 0) m.paymentStatus = 'paid';
      else if (m.overdueCount > 0) m.paymentStatus = 'overdue';
      else if (m.receivedBrl > 0) m.paymentStatus = 'partial';
      else m.paymentStatus = 'pending';
    }
  } catch {}

  // Mapa financeiro real por pedido (order_id -> status financeiro real)
  const byOrderFinancial = {};
  try {
    const orderEntries = db
      .prepare(
        `SELECT COALESCE(order_id, origin_ref_id) AS order_ref, status, amount_cents, paid_cents, refunded_cents
         FROM fin_entries
         WHERE origin_type = 'order' AND COALESCE(order_id, origin_ref_id) IS NOT NULL`
      )
      .all();
    for (const e of orderEntries) {
      const netPaid = Math.max(0, Number(e.paid_cents || 0) - Number(e.refunded_cents || 0));
      const open = Math.max(0, Number(e.amount_cents || 0) - netPaid);
      byOrderFinancial[e.order_ref] = {
        status: e.status,
        billedBrl: Number((Number(e.amount_cents || 0) / 100).toFixed(2)),
        receivedBrl: Number((netPaid / 100).toFixed(2)),
        openBrl: Number((open / 100).toFixed(2)),
      };
    }
  } catch {}

  // 5. Propostas
  const proposals = db.prepare('SELECT id, contact_id, amount, status, created_at FROM proposals').all().filter((p) => doAlcance(p.contact_id));
  const propDraft = proposals.filter((p) => p.status === 'draft');
  const propSent = proposals.filter((p) => p.status === 'sent');
  const propAccepted = proposals.filter((p) => p.status === 'accepted');
  const propRejected = proposals.filter((p) => p.status === 'rejected');
  const decidedProposals = propAccepted.length + propRejected.length;
  const propWinRatePct = decidedProposals > 0 ? Math.round((propAccepted.length / decidedProposals) * 100) : null;
  const propOpenValueBrl = Number(
    [...propDraft, ...propSent].reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)
  );
  const propAcceptedValueBrl = Number(
    propAccepted.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)
  );
  const propDailySeries7d = last7Dates.map((date) => ({
    date,
    count: proposals.filter((p) => String(p.created_at || '').startsWith(date)).length,
  }));

  // 6. Conversas (distingue total de contatos x aguardando resposta humana/IA)
  let awaitingReplyCount = 0;
  let totalConversations = 0;
  try {
    const lastMsgs = db
      .prepare(
        `SELECT m.contact_id, m.sender
         FROM messages m
         INNER JOIN (
           SELECT contact_id, MAX(created_at) AS max_at FROM messages GROUP BY contact_id
         ) latest ON latest.contact_id = m.contact_id AND latest.max_at = m.created_at`
      )
      .all();
    const seen = new Set();
    for (const row of lastMsgs) {
      if (seen.has(row.contact_id)) continue;
      seen.add(row.contact_id);
      totalConversations += 1;
      if (row.sender === 'client') awaitingReplyCount += 1;
    }
  } catch {}
  const messagesToday = safeTableCount('SELECT COUNT(*) as c FROM messages WHERE created_at >= ?', `${today}T00:00:00.000Z`);
  const messagesPeriod = safeTableCount('SELECT COUNT(*) as c FROM messages WHERE created_at >= ?', sinceIso);

  // 7. Agenda
  const meetings = db.prepare('SELECT id, contact_id, scheduled_at, status, meet_url, google_event_id FROM meetings').all().filter((m) => !m.contact_id || doAlcance(m.contact_id));
  const nowIso = new Date().toISOString();
  const scheduledMeetings = meetings.filter((m) => m.status === 'scheduled');
  const upcomingMeetings = scheduledMeetings.filter((m) => String(m.scheduled_at || '') >= today);
  const todayMeetings = scheduledMeetings.filter((m) => String(m.scheduled_at || '').startsWith(today));
  const doneMeetings = meetings.filter((m) => m.status === 'done');
  const canceledMeetings = meetings.filter((m) => m.status === 'canceled');

  // 8. Catálogo & Estoque
  const products = db.prepare('SELECT id, name, stock, min_stock, active, supplier_id FROM products').all();
  const activeProducts = products.filter((p) => Number(p.active) === 1);
  const lowStockProducts = activeProducts.filter((p) => Number(p.stock) >= 0 && Number(p.stock) <= Number(p.min_stock ?? 5));

  // 9. Rastreamento
  let trackingHealth = { contactsWithOrigin: 0, totalContacts: contacts.length, sdkActive: false, coveragePct: 0 };
  let leakagesCount = 0;
  try {
    const h = getTrackingHealth();
    trackingHealth = {
      contactsWithOrigin: Number(h?.contactsWithOrigin || 0),
      totalContacts: Number(h?.totalContacts ?? contacts.length),
      sdkActive: Boolean(h?.sdkActive),
      coveragePct: Number(h?.coveragePct || 0),
    };
    const lk = detectRevenueLeakage();
    leakagesCount = Array.isArray(lk?.leakages) ? lk.leakages.length : 0;
  } catch {}

  // 10. Agentes & Sistema
  const agents = db.prepare('SELECT id, active FROM agents').all();
  const activeAgentsCount = agents.filter((a) => Number(a.active) === 1).length;
  const customToolsCount = safeTableCount('SELECT COUNT(*) as c FROM custom_tools WHERE active = 1');
  const aiCfg = getSetting('ai_config', {});
  const aiConfigured = Boolean(aiCfg?.apiKey || aiCfg?.provider === 'ollama');
  const waConnected = whatsappStatus?.status === 'connected';
  const voiceReady = Boolean(voiceStatus?.builtinReady || voiceStatus?.ready || voiceStatus?.online);
  const gcalConnected = Boolean(googleCalendarStatus?.connected);

  // Saúde do sistema baseada em componentes reais verificados (DB + Servidor + WhatsApp + IA + Voz)
  const checks = [
    true, // Servidor + SQLite ativos
    waConnected,
    aiConfigured,
    voiceReady,
  ];
  const systemHealthPct = Math.round((checks.filter(Boolean).length / checks.length) * 100);

  const overdueArCount = safeTableCount(
    "SELECT COUNT(*) as c FROM fin_entries WHERE entry_type = 'income' AND status IN ('overdue','pending','partial') AND due_date < ? AND (amount_cents - paid_cents + refunded_cents) > 0",
    today
  );
  const overdueApCount = safeTableCount(
    "SELECT COUNT(*) as c FROM fin_entries WHERE entry_type = 'expense' AND status IN ('overdue','pending','partial') AND due_date < ? AND (amount_cents - paid_cents + refunded_cents) > 0",
    today
  );

  // Contadores oficiais da Sidebar (zero números enganosos)
  const financeAlertsCount = overdueArCount + overdueApCount + lowStockProducts.length;

  return {
    asOf: nowIso,
    windowDays,
    finance: {
      accountsBalanceBrl: Number(fs.accountsBalanceBrl ?? 0),
      receivedBrl: Number(fs.receivedBrl ?? 0),
      billedBrl: Number(fs.billedBrl ?? 0),
      paidExpensesBrl: Number(fs.paidExpensesBrl ?? 0),
      expensesBrl: Number(fs.expensesBrl ?? 0),
      arOpenBrl: Number(fs.arOpenBrl ?? 0),
      arOpenCount: Number(fs.arOpenCount ?? 0),
      arOverdueBrl: Number(fs.arOverdueBrl ?? 0),
      arOverdueCount: overdueArCount,
      apOpenBrl: Number(fs.apOpenBrl ?? 0),
      apOpenCount: Number(fs.apOpenCount ?? 0),
      apOverdueBrl: Number(fs.apOverdueBrl ?? 0),
      apOverdueCount: overdueApCount,
      operatingResultBrl: Number(fs.operatingResultBrl ?? 0),
      operatingMarginPct: fs.operatingMarginPct ?? null,
      cashFlowNetBrl: Number(fs.cashFlowNetBrl ?? 0),
      healthScore: fs.healthScore ?? null,
      aiCostBrl: fs.aiCostBrl ?? null,
      negotiatedBrl: Number(fs.negotiatedBrl ?? propOpenValueBrl),
      activitySeries7d,
    },
    commercial: {
      totalContacts: contacts.length,
      negotiationCount: activeNegotiations.length,
      negotiationValueBrl,
      closedDealsCount: closedDeals.length,
      closedDealsValueBrl,
      lostDealsCount: lostDeals.length,
      conversionRatePct,
    },
    orders: {
      total: orders.length,
      validCount: validOrders.length,
      activeCount: activeOrders.length,
      completedCount: completedOrders.length,
      canceledCount: canceledOrders.length,
      totalBrl: ordersTotalBrl,
      todayCount: ordersToday.length,
      todayBrl: ordersTodayBrl,
      completionRatePct,
    },
    proposals: {
      total: proposals.length,
      draft: propDraft.length,
      sent: propSent.length,
      accepted: propAccepted.length,
      rejected: propRejected.length,
      openValueBrl: propOpenValueBrl,
      acceptedValueBrl: propAcceptedValueBrl,
      winRatePct: propWinRatePct,
      dailySeries7d: propDailySeries7d,
    },
    conversations: {
      totalContacts: contacts.length,
      totalConversations,
      awaitingReplyCount,
      messagesToday,
      messagesPeriod,
    },
    agenda: {
      total: meetings.length,
      scheduledCount: scheduledMeetings.length,
      upcomingCount: upcomingMeetings.length,
      todayCount: todayMeetings.length,
      doneCount: doneMeetings.length,
      canceledCount: canceledMeetings.length,
      googleConnected: gcalConnected,
      googleEmail: googleCalendarStatus?.email || null,
      googleCalendarName: googleCalendarStatus?.selectedCalendarSummary || null,
    },
    catalog: {
      totalProducts: products.length,
      activeProducts: activeProducts.length,
      lowStockCount: lowStockProducts.length,
    },
    tracking: {
      ...trackingHealth,
      leakagesCount,
    },
    system: {
      whatsappConnected: waConnected,
      aiConfigured,
      voiceReady,
      googleCalendarConnected: gcalConnected,
      activeAgentsCount,
      totalAgentsCount: agents.length,
      customToolsCount,
      publicApisCount,
      systemHealthPct,
    },
    byContactFinancial,
    byOrderFinancial,
    sidebar: {
      inboxAwaiting: awaitingReplyCount,
      inboxTotal: contacts.length,
      kanbanActive: activeNegotiations.length + activeOrders.length,
      proposals: proposals.length,
      customers: contacts.length,
      meetingsUpcoming: upcomingMeetings.length,
      financeAlerts: financeAlertsCount,
      catalog: products.length,
    },
  };
}
