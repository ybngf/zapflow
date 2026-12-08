/**
 * Tool Registry unificado — descoberta + execução com schema, risco e timeout.
 * Preserva executores CRM/API existentes; não duplica connectors.
 */
import { db } from '../db.mjs';
import { applyConsultAction } from '../consult-intel.mjs';
import { getAvailability, createMeeting, updateMeeting, cancelMeeting } from '../google-calendar.mjs';
import {
  analyzeCatalogMargins,
  analyzeCatalogSales,
  analyzeSupplierConditions,
  checkProductAvailability,
  computeProductionCapacity,
  computeRestockSuggestions,
  listCatalogProducts,
} from '../catalog-v3.mjs';
import {
  buildClientContext,
  buildOpsSnapshot,
  findContactsByQuery,
  formatClientDossier,
  listStaleLeads,
  topBuyers,
  topCampaigns,
} from './context.mjs';
import {
  investigateOriginFunnel,
  proposalsWithoutReply,
  objectionStats,
  responseTimeVsConversion,
  openOpportunities,
  operationDiagnosis,
  learningsAboutConversations,
  listMeetings,
  trackingStats,
  resolveEntityName,
  messagesByAgentAndContact,
  agentPerformance,
  comparePeriods,
  campaignAgentOrdersCross,
} from './crm360.mjs';
import { resolveComparePeriods } from './periods.mjs';
import {
  purchaseIntentScan,
  buildContactJourney,
  analyzeAgentIntel,
  compareAgentsIntel,
  recoveryOpportunities,
  investigateOperation,
} from './ops-intel.mjs';
import { listLearnings, recallLearnings, saveLearning } from './memory.mjs';
import { getLiveMindMap } from './graph.mjs';
import { hybridSearch } from './search.mjs';
import { hitCatalog, listCatalogTools } from './catalog-runtime.mjs';
import {
  detectAiWaste,
  getAgentProfitability,
  getAiUsageAnalytics,
  getBudgetStatuses,
  getConsultationCostAnalysis,
} from '../ai-metering.mjs';
import {
  compareFinancialPeriods,
  computeFinancialOverview,
  getCampaignProfitability,
  getClientProfitability,
  getCostOptimization,
  getFinancialForecast,
  getProjectProfitability,
  listContracts,
} from '../finance-v3.mjs';
import {
  buildCampaignFinancialMetrics,
  buildCohortAnalysis,
  buildConversionDiscrepancies,
  buildDynamicJourneys,
  buildInvestigableFunnel,
  computeAttribution,
  detectRevenueLeakage,
  getTrackingHealth,
  simulateBudgetReallocation,
} from '../tracking-v3.mjs';

function clip(s, n = 400) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Descritores ricos para o Reasoner (LLM ou rank local). */
export const TOOL_DEFS = [
  {
    id: 'search_contacts',
    name: 'search_contacts',
    description: 'Busca leads/clientes no CRM por nome, telefone, e-mail, campanha ou nota.',
    category: 'crm',
    module: 'crm',
    params: { q: 'string', limit: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } }, required: ['q'] },
    outputSchema: { contacts: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'get_client_context',
    name: 'get_client_context',
    description: 'Ficha completa de um contato: mensagens, pedidos, propostas, origem UTM, agentes.',
    category: 'crm',
    module: 'crm',
    params: { contactId: 'string', name: 'string?' },
    inputSchema: {
      type: 'object',
      properties: { contactId: { type: 'string' }, name: { type: 'string' } },
    },
    outputSchema: { dossierText: 'string', client: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 5000,
    available: true,
  },
  {
    id: 'ops_snapshot',
    name: 'ops_snapshot',
    description: 'Visão geral do funil: contagens por estágio, pedidos, leads parados, campanhas.',
    category: 'crm',
    module: 'crm',
    params: {},
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { totalContacts: 'number', byStage: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'stale_leads',
    name: 'stale_leads',
    description: 'Leads sem resposta/movimento há N dias.',
    category: 'crm',
    module: 'crm',
    params: { days: 'number?', limit: 'number?' },
    inputSchema: { type: 'object', properties: { days: { type: 'number' }, limit: { type: 'number' } } },
    outputSchema: { leads: 'array', days: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'campaign_stats',
    name: 'campaign_stats',
    description: 'Estatísticas por campanha/origem (leads, fechados, receita de pedidos).',
    category: 'crm',
    module: 'crm',
    params: { limit: 'number?' },
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    outputSchema: { campaigns: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'top_buyers',
    name: 'top_buyers',
    description: 'Quem mais comprou (pedidos ou deals fechados).',
    category: 'crm',
    module: 'crm',
    params: { limit: 'number?' },
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    outputSchema: { buyers: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'search_messages',
    name: 'search_messages',
    description: 'Busca trechos de conversas do WhatsApp/Inbox por texto.',
    category: 'crm',
    module: 'crm',
    params: { q: 'string', limit: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } }, required: ['q'] },
    outputSchema: { messages: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 5000,
    available: true,
  },
  {
    id: 'crm_origin_funnel',
    name: 'crm_origin_funnel',
    description:
      'Cruza origem (Instagram/UTM), agente, estágio e se comprou — investigação 360 de aquisição.',
    category: 'crm360',
    module: 'crm',
    params: {
      source: 'string?',
      campaign: 'string?',
      agent: 'string?',
      withoutPurchase: 'boolean?',
      stages: 'string[]?',
      limit: 'number?',
    },
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string' },
        campaign: { type: 'string' },
        agent: { type: 'string' },
        withoutPurchase: { type: 'boolean' },
        stages: { type: 'array', items: { type: 'string' } },
        limit: { type: 'number' },
      },
    },
    outputSchema: { leads: 'array', count: 'number', filters: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 8000,
    available: true,
  },
  {
    id: 'proposals_no_reply',
    name: 'proposals_no_reply',
    description: 'Propostas enviadas sem resposta posterior do cliente.',
    category: 'crm360',
    module: 'crm',
    params: { days: 'number?', limit: 'number?' },
    inputSchema: { type: 'object', properties: { days: { type: 'number' }, limit: { type: 'number' } } },
    outputSchema: { items: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'objection_stats',
    name: 'objection_stats',
    description: 'Frequência de objeções nas mensagens reais do cliente (preço, depois, concorrente).',
    category: 'crm360',
    module: 'crm',
    params: { limitMsgs: 'number?' },
    inputSchema: { type: 'object', properties: { limitMsgs: { type: 'number' } } },
    outputSchema: { ranked: 'array', totalTagged: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'response_vs_conversion',
    name: 'response_vs_conversion',
    description: 'Compara tempo médio de 1ª resposta do agente entre fechados e abertos (amostra real).',
    category: 'crm360',
    module: 'crm',
    params: { sample: 'number?' },
    inputSchema: { type: 'object', properties: { sample: { type: 'number' } } },
    outputSchema: { sampleSize: 'number', avgResponseMinutesWon: 'number?' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 10000,
    available: true,
  },
  {
    id: 'open_opportunities',
    name: 'open_opportunities',
    description: 'Oportunidades abertas com valor, leads parados e propostas sem resposta.',
    category: 'crm360',
    module: 'crm',
    params: { limit: 'number?' },
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    outputSchema: { valuedOpen: 'array', stale5d: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'operation_diagnosis',
    name: 'operation_diagnosis',
    description: 'Análise completa da operação: funil, campanhas, objeções, stale, resposta×conversão.',
    category: 'crm360',
    module: 'crm',
    params: {},
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { snapshot: 'object', missing: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 12000,
    available: true,
  },
  {
    id: 'list_meetings',
    name: 'list_meetings',
    description: 'Agenda/compromissos CRM (tabela meetings). Não usa feriados nem clima.',
    category: 'crm360',
    module: 'crm',
    params: { contactId: 'string?', contactName: 'string?', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { contactId: { type: 'string' }, contactName: { type: 'string' }, limit: { type: 'number' } },
    },
    outputSchema: { meetings: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'check_calendar_availability',
    name: 'check_calendar_availability',
    description: 'Consulta disponibilidade de horários na Agenda e no Google Calendar conectado (respeitando permissões de agentes).',
    category: 'crm360',
    module: 'agenda',
    params: { date: 'string', durationMinutes: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { date: { type: 'string' }, durationMinutes: { type: 'number' } },
      required: ['date'],
    },
    outputSchema: { slots: 'array', availableCount: 'number', busyCount: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 8000,
    available: true,
  },
  {
    id: 'schedule_meeting',
    name: 'schedule_meeting',
    description: 'Agenda reunião com cliente na Agenda + Google Calendar/Meet dentro das permissões configuradas para agentes.',
    category: 'crm360',
    module: 'agenda',
    params: { contactId: 'string', title: 'string', scheduledAt: 'string', durationMinutes: 'number?', notes: 'string?', attendees: 'array?' },
    inputSchema: {
      type: 'object',
      properties: {
        contactId: { type: 'string' },
        title: { type: 'string' },
        scheduledAt: { type: 'string' },
        durationMinutes: { type: 'number' },
        notes: { type: 'string' },
        attendees: { type: 'array', items: { type: 'string' } },
      },
      required: ['contactId', 'title', 'scheduledAt'],
    },
    outputSchema: { meeting: 'object', googleSynced: 'boolean' },
    permissions: ['write'],
    risk: 'medium',
    timeoutMs: 12000,
    available: true,
  },
  {
    id: 'reschedule_meeting',
    name: 'reschedule_meeting',
    description: 'Reagenda reunião existente preservando o link Google Meet (se permitido para agentes).',
    category: 'crm360',
    module: 'agenda',
    params: { meetingId: 'string', scheduledAt: 'string', durationMinutes: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { meetingId: { type: 'string' }, scheduledAt: { type: 'string' }, durationMinutes: { type: 'number' } },
      required: ['meetingId', 'scheduledAt'],
    },
    outputSchema: { meeting: 'object', linkChanged: 'boolean' },
    permissions: ['write'],
    risk: 'medium',
    timeoutMs: 12000,
    available: true,
  },
  {
    id: 'cancel_meeting',
    name: 'cancel_meeting',
    description: 'Cancela reunião existente na Agenda e no Google Calendar (se permitido para agentes).',
    category: 'crm360',
    module: 'agenda',
    params: { meetingId: 'string', reason: 'string?' },
    inputSchema: {
      type: 'object',
      properties: { meetingId: { type: 'string' }, reason: { type: 'string' } },
      required: ['meetingId'],
    },
    outputSchema: { meeting: 'object' },
    permissions: ['write'],
    risk: 'medium',
    timeoutMs: 12000,
    available: true,
  },
  {
    id: 'catalog_search',
    name: 'catalog_search',
    description: 'Busca produtos, serviços, insumos, variações, preços e disponibilidade real no Catálogo.',
    category: 'catalog',
    module: 'catalog',
    params: { q: 'string?', type: 'string?', category: 'string?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, type: { type: 'string' }, category: { type: 'string' } } },
    outputSchema: { products: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'catalog_check_availability',
    name: 'catalog_check_availability',
    description: 'Verifica estoque disponível ou capacidade de produção real para atender um produto/quantidade.',
    category: 'catalog',
    module: 'catalog',
    params: { productId: 'string?', query: 'string?', quantity: 'number?' },
    inputSchema: { type: 'object', properties: { productId: { type: 'string' }, query: { type: 'string' }, quantity: { type: 'number' } } },
    outputSchema: { available: 'boolean', price: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'catalog_top_sellers',
    name: 'catalog_top_sellers',
    description: 'Produtos mais vendidos e custo real dos pedidos no período (hoje ou últimos N dias).',
    category: 'catalog',
    module: 'catalog',
    params: { days: 'number?' },
    inputSchema: { type: 'object', properties: { days: { type: 'number' } } },
    outputSchema: { items: 'array', totalRevenueBrl: 'number', totalCostBrl: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'catalog_margin_analysis',
    name: 'catalog_margin_analysis',
    description: 'Ranking de maior margem e produtos de alto volume com baixa rentabilidade.',
    category: 'catalog',
    module: 'catalog',
    params: { days: 'number?' },
    inputSchema: { type: 'object', properties: { days: { type: 'number' } } },
    outputSchema: { highestMargin: 'array', highVolumeLowMargin: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'catalog_restock_forecast',
    name: 'catalog_restock_forecast',
    description: 'Sugestão inteligente de compras e insumos com risco de ruptura (não inventa previsão sem histórico).',
    category: 'catalog',
    module: 'catalog',
    params: { lookbackDays: 'number?' },
    inputSchema: { type: 'object', properties: { lookbackDays: { type: 'number' } } },
    outputSchema: { suggestions: 'array', bySupplier: 'array', totalEstimatedBrl: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'catalog_production_capacity',
    name: 'catalog_production_capacity',
    description: 'Calcula quantas unidades de produtos compostos/kits podem ser produzidas com o estoque atual de insumos.',
    category: 'catalog',
    module: 'catalog',
    params: { productId: 'string?' },
    inputSchema: { type: 'object', properties: { productId: { type: 'string' } } },
    outputSchema: { capacities: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'catalog_supplier_comparison',
    name: 'catalog_supplier_comparison',
    description: 'Compara fornecedores cadastrados por preço de compra, prazo de entrega e quantidade mínima.',
    category: 'catalog',
    module: 'catalog',
    params: { productId: 'string?' },
    inputSchema: { type: 'object', properties: { productId: { type: 'string' } } },
    outputSchema: { offers: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'tracking_stats',
    name: 'tracking_stats',
    description: 'Cliques e UTMs da tabela tracking_clicks (rastreamento).',
    category: 'crm360',
    module: 'crm',
    params: { contactId: 'string?', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { contactId: { type: 'string' }, limit: { type: 'number' } },
    },
    outputSchema: { clicks: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'resolve_entity',
    name: 'resolve_entity',
    description: 'Desambigua se um nome é agente de atendimento ou contato/lead.',
    category: 'crm360',
    module: 'crm',
    params: { name: 'string' },
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    outputSchema: { kind: 'string', agents: 'array', contacts: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 3000,
    available: true,
  },
  {
    id: 'agent_contact_messages',
    name: 'agent_contact_messages',
    description: 'Mensagens filtradas por agente (ex.: Lia) e/ou contato (ex.: Mariana).',
    category: 'crm360',
    module: 'crm',
    params: { agent: 'string?', contactName: 'string?', contactId: 'string?', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: {
        agent: { type: 'string' },
        contactName: { type: 'string' },
        contactId: { type: 'string' },
        limit: { type: 'number' },
      },
    },
    outputSchema: { messages: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 5000,
    available: true,
  },
  {
    id: 'agent_performance',
    name: 'agent_performance',
    description: 'Desempenho de um agente: contatos tocados, estágios, receita de pedidos ligada.',
    category: 'crm360',
    module: 'crm',
    params: { agent: 'string', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { agent: { type: 'string' }, limit: { type: 'number' } },
      required: ['agent'],
    },
    outputSchema: { contacts: 'array', orderRevenue: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'compare_periods',
    name: 'compare_periods',
    description: 'Compara contatos/pedidos/msgs entre dois períodos relativos (ex.: 7d vs 7d anteriores).',
    category: 'crm360',
    module: 'crm',
    params: { question: 'string?' },
    inputSchema: { type: 'object', properties: { question: { type: 'string' } } },
    outputSchema: { current: 'object', previous: 'object', delta: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'campaign_agent_orders',
    name: 'campaign_agent_orders',
    description: 'Cruza campanhas, desempenho de agente e pedidos reais.',
    category: 'crm360',
    module: 'crm',
    params: { agent: 'string?', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { agent: { type: 'string' }, limit: { type: 'number' } },
    },
    outputSchema: { campaigns: 'array', orders: 'array', agent: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 8000,
    available: true,
  },
  {
    id: 'purchase_intent_scan',
    name: 'purchase_intent_scan',
    description: 'Varre mensagens do cliente por intenção de compra/objeção, independente do stage.',
    category: 'ops',
    module: 'crm',
    params: { limit: 'number?' },
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    outputSchema: { items: 'array', contradictions: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 8000,
    available: true,
  },
  {
    id: 'contact_journey',
    name: 'contact_journey',
    description: 'Jornada 360° cronológica de um contato (aquisição, msgs, propostas, pedidos, agenda).',
    category: 'ops',
    module: 'crm',
    params: { contactId: 'string?', name: 'string?' },
    inputSchema: {
      type: 'object',
      properties: { contactId: { type: 'string' }, name: { type: 'string' } },
    },
    outputSchema: { events: 'array', stall: 'object', advanced: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'agent_intel',
    name: 'agent_intel',
    description: 'Audita um agente: prompt vs msgs, repetições, objeções pós-resposta, resultado comercial.',
    category: 'ops',
    module: 'crm',
    params: { agent: 'string', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { agent: { type: 'string' }, limit: { type: 'number' } },
      required: ['agent'],
    },
    outputSchema: { findings: 'array', improvements: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 10000,
    available: true,
  },
  {
    id: 'compare_agents',
    name: 'compare_agents',
    description: 'Compara dois agentes (msgs, contatos, receita, padrões) sem afirmar causalidade.',
    category: 'ops',
    module: 'crm',
    params: { agentA: 'string', agentB: 'string' },
    inputSchema: {
      type: 'object',
      properties: { agentA: { type: 'string' }, agentB: { type: 'string' } },
      required: ['agentA', 'agentB'],
    },
    outputSchema: { comparison: 'object', synthesis: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 12000,
    available: true,
  },
  {
    id: 'recovery_opportunities',
    name: 'recovery_opportunities',
    description: 'Lista oportunidades de recuperação com evidência e ações que exigem confirmação.',
    category: 'ops',
    module: 'crm',
    params: { days: 'number?', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { days: { type: 'number' }, limit: { type: 'number' } },
    },
    outputSchema: { recommendations: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 10000,
    available: true,
  },
  {
    id: 'investigate_operation',
    name: 'investigate_operation',
    description:
      'Investigação autônoma da operação comercial: diagnóstico + recomendações prescritivas com evidência.',
    category: 'ops',
    module: 'crm',
    params: { question: 'string?' },
    inputSchema: { type: 'object', properties: { question: { type: 'string' } } },
    outputSchema: { diagnosis: 'object', recommendations: 'array', hypotheses: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 15000,
    available: true,
  },
  {
    id: 'hybrid_retrieve',
    name: 'hybrid_retrieve',
    description:
      'Busca híbrida: FTS5 + embeddings locais (hash) + embeddings neurais se BYOK; dedupe por fonte.',
    category: 'search',
    module: 'search',
    params: { q: 'string', limit: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } }, required: ['q'] },
    outputSchema: { hits: 'array', fts: 'boolean', localVector: 'boolean', apiVector: 'boolean' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 8000,
    available: true,
  },
  {
    id: 'list_learnings',
    name: 'list_learnings',
    description: 'Lista ou recall de aprendizados permanentes da Consulta.',
    category: 'memory',
    module: 'memory',
    params: { q: 'string?', limit: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } } },
    outputSchema: { items: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 3000,
    available: true,
  },
  {
    id: 'conversation_learnings',
    name: 'conversation_learnings',
    description: 'O que aprendemos com conversas: recall de memória + objeções observadas.',
    category: 'memory',
    module: 'memory',
    params: { q: 'string?', limit: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } } },
    outputSchema: { learnings: 'array', objections: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 6000,
    available: true,
  },
  {
    id: 'graph_neighbors',
    name: 'graph_neighbors',
    description: 'Nós e arestas do knowledge graph (mapa de inteligência).',
    category: 'graph',
    module: 'graph',
    params: { q: 'string?', limit: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } } },
    outputSchema: { nodes: 'array', edges: 'array', stats: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 5000,
    available: true,
  },
  {
    id: 'list_public_apis',
    name: 'list_public_apis',
    description: 'Descobre APIs do catálogo público (116) por categoria ou texto.',
    category: 'apis',
    module: 'apis',
    params: { q: 'string?', category: 'string?', limit: 'number?' },
    inputSchema: {
      type: 'object',
      properties: { q: { type: 'string' }, category: { type: 'string' }, limit: { type: 'number' } },
    },
    outputSchema: { tools: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 3000,
    available: true,
  },
  {
    id: 'call_public_api',
    name: 'call_public_api',
    description: 'Executa uma API do catálogo pelo id (CNPJ, CEP, domínio, DataJud, etc.).',
    category: 'apis',
    module: 'apis',
    params: { id: 'string', input: 'string?' },
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, input: { type: 'string' } },
      required: ['id'],
    },
    outputSchema: { preview: 'string', status: 'number' },
    permissions: ['read'],
    risk: 'medium',
    timeoutMs: 15000,
    available: true,
  },
  {
    id: 'propose_crm_action',
    name: 'propose_crm_action',
    description:
      'Propõe ação CRM sensível (create_lead, pipeline, link_customer) — exige confirmação do usuário.',
    category: 'action',
    module: 'action',
    params: { action: 'string', payload: 'object' },
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'string' }, payload: { type: 'object' } },
      required: ['action'],
    },
    outputSchema: { needsConfirmation: 'boolean' },
    permissions: ['propose'],
    risk: 'high',
    timeoutMs: 3000,
    available: true,
    sensitive: true,
  },
  {
    id: 'save_learning',
    name: 'save_learning',
    description: 'Salva aprendizado permanente com evidência e confiança.',
    category: 'memory',
    module: 'memory',
    params: { title: 'string', body: 'string', confidence: 'number?', contactId: 'string?' },
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
        confidence: { type: 'number' },
        contactId: { type: 'string' },
      },
      required: ['title'],
    },
    outputSchema: { ok: 'boolean', id: 'string' },
    sensitive: true,
    permissions: ['write_learning'],
    risk: 'medium',
    timeoutMs: 3000,
    available: true,
  },
  // === RASTREAMENTO 3.0 | PAID MEDIA & REVENUE INTELLIGENCE ===
  {
    id: 'search_campaigns',
    name: 'search_campaigns',
    description: 'Busca campanhas de mídia paga e atribuição (investimento, leads, vendas, ROAS, CPA).',
    category: 'tracking',
    module: 'tracking',
    params: { q: 'string?', provider: 'string?', model: 'string?', windowDays: 'number?' },
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' }, windowDays: { type: 'number' } } },
    outputSchema: { campaigns: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'get_campaign_context',
    name: 'get_campaign_context',
    description: 'Dossiê completo de uma campanha: financeiro, dimensões (anúncios/palavras-chave), funil, vazamentos e contatos.',
    category: 'tracking',
    module: 'tracking',
    params: { campaignId: 'string?', name: 'string?', model: 'string?' },
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, name: { type: 'string' }, model: { type: 'string' }, windowDays:{type:'number'} } },
    outputSchema: { campaign: 'object', funnel: 'object', leakages: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 5000,
    available: true,
  },
  {
    id: 'campaign_funnel',
    name: 'campaign_funnel',
    description: 'Funil investigável completo (plataforma vs CRM).',
    category: 'tracking',
    module: 'tracking',
    params: { campaignId: 'string?', model: 'string?', windowDays: 'number?' },
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, model: { type: 'string' }, windowDays: { type: 'number' } } },
    outputSchema: { platformLayer: 'array', observedLayer: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'revenue_leakage',
    name: 'revenue_leakage',
    description: 'Detecta vazamentos de receita após aquisição paga (leads sem resposta, resposta lenta, propostas paradas, gasto sem venda).',
    category: 'tracking',
    module: 'tracking',
    params: { campaignId: 'string?', responseSlaMinutes: 'number?' },
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, responseSlaMinutes: { type: 'number' } } },
    outputSchema: { leakages: 'array', count: 'number' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'keyword_to_sale',
    name: 'keyword_to_sale',
    description: 'Cruza palavras-chave, termos de pesquisa e anúncios importados com investimento, cliques e vendas.',
    category: 'tracking',
    module: 'tracking',
    params: { campaignId: 'string?', dimType: 'string?' },
    inputSchema: { type: 'object', properties: { campaignId: { type: 'string' }, dimType: { type: 'string' } } },
    outputSchema: { dimensions: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'attribution_model_compare',
    name: 'attribution_model_compare',
    description: 'Compara primeira origem, última paga, última não-direta, linear e decaimento temporal.',
    category: 'tracking',
    module: 'tracking',
    params: { windowDays: 'number?' },
    inputSchema: { type: 'object', properties: { windowDays: { type: 'number' } } },
    outputSchema: { first_touch: 'object', last_paid: 'object', linear: 'object' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 5000,
    available: true,
  },
  {
    id: 'campaign_cohort_analysis',
    name: 'campaign_cohort_analysis',
    description: 'Analisa coortes de clientes por mês de aquisição (conversão, recorrência e LTV observado).',
    category: 'tracking',
    module: 'tracking',
    params: {},
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { cohorts: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'conversion_discrepancies',
    name: 'conversion_discrepancies',
    description: 'Compara conversões reportadas nas plataformas com leads e vendas reais no CRM.',
    category: 'tracking',
    module: 'tracking',
    params: { model: 'string?', windowDays: 'number?' },
    inputSchema: { type: 'object', properties: { model: { type: 'string' }, windowDays: { type: 'number' } } },
    outputSchema: { discrepancies: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  {
    id: 'imported_report_search',
    name: 'imported_report_search',
    description: 'Lista e investiga relatórios publicitários importados (CSV, XLSX, PDF).',
    category: 'tracking',
    module: 'tracking',
    params: { platform: 'string?' },
    inputSchema: { type: 'object', properties: { platform: { type: 'string' } } },
    outputSchema: { imports: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 3000,
    available: true,
  },
  {
    id: 'tracking_health',
    name: 'tracking_health',
    description: 'Diagnostica saúde do rastreamento: sites, eventos SDK, cobertura de origem e reconciliação.',
    category: 'tracking',
    module: 'tracking',
    params: {},
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { scriptDetected: 'boolean', alerts: 'array' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 3000,
    available: true,
  },
  {
    id: 'budget_simulation',
    name: 'budget_simulation',
    description: 'Simula redistribuição de orçamento baseada em ROAS histórico com hipóteses e limitações.',
    category: 'tracking',
    module: 'tracking',
    params: { totalBudget: 'number?', model: 'string?' },
    inputSchema: { type: 'object', properties: { totalBudget: { type: 'number' }, model: { type: 'string' } } },
    outputSchema: { allocations: 'array', disclaimer: 'string' },
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  },
  // === FINANCEIRO 3.0 & AI COST CONTROL ===
  ...[
    ['financial_snapshot', 'Resumo financeiro consolidado: receitas, despesas, saldo, caixa, DRE gerencial e IA.', { days: 'number?' }],
    ['cashflow_analysis', 'Fluxo de caixa realizado versus previsto, saldos por conta e obrigações futuras.', { days: 'number?' }],
    ['financial_period_compare', 'Compara receita recebida, despesas e custo de IA entre período atual e anterior.', { days: 'number?' }],
    ['accounts_receivable', 'Contas a receber em aberto, vencidas e valores negociados vs faturados.', {}],
    ['accounts_payable', 'Contas a pagar em aberto, vencidas, fornecedores e despesas recorrentes.', {}],
    ['expense_breakdown', 'Quebra de despesas por categoria, custos fixos/variáveis/diretos, IA e mídia.', { days: 'number?' }],
    ['contract_financial_status', 'Contratos ativos, vencendo em 30 dias, vencidos, valor recorrente e parcelas.', {}],
    ['project_profitability', 'Rentabilidade por projeto/centro de custo cruzando receita, despesas diretas, IA e rateio.', { days: 'number?' }],
    ['campaign_profitability', 'Rentabilidade real por campanha (mídia + IA + receita), separando ROAS de margem.', { days: 'number?' }],
    ['agent_profitability', 'Rentabilidade e custo de IA por agente cruzado com atendimentos, qualificados e vendas associadas.', { days: 'number?' }],
    ['ai_usage_summary', 'Consumo total de IA: custo, tokens de entrada/saída/cache, chamadas, estimado vs faturado.', { days: 'number?' }],
    ['ai_cost_by_model', 'Ranking de consumo e custo de IA por modelo e provedor.', { days: 'number?' }],
    ['ai_cost_by_provider', 'Consumo e custo de IA agrupado por provedor (OpenAI, Anthropic, Gemini, Ollama).', { days: 'number?' }],
    ['ai_cost_by_agent', 'Consumo de tokens e custo de IA por agente de atendimento.', { days: 'number?' }],
    ['ai_context_breakdown', 'Decomposição estimada de contexto por origem (sistema, agente, histórico, CRM, ferramentas).', { days: 'number?' }],
    ['consultation_cost_analysis', 'Análise de custos da própria Consulta (chamadas, rodadas, modelos, tokens e investigações mais caras).', { days: 'number?' }],
    ['ai_cost_anomalies', 'Detecta desperdícios e anomalias de IA: contexto grande, retries, modelo caro em tarefa simples, picos.', { days: 'number?' }],
    ['budget_status', 'Status de orçamentos e limites configurados (50%, 80%, 100%, projeção e bloqueios).', {}],
    ['cost_optimization', 'Recomendações determinísticas para reduzir custos em IA, campanhas, projetos e caixa.', { days: 'number?' }],
    ['financial_forecast', 'Previsão conservadora de caixa baseada em contas cadastradas e ritmo real de IA.', { horizonDays: 'number?' }],
  ].map(([name, description, params]) => ({
    id: name,
    name,
    description,
    category: name.startsWith('ai_') || name === 'consultation_cost_analysis' || name === 'budget_status' ? 'ai_cost' : 'finance',
    module: 'finance',
    params,
    inputSchema: { type: 'object', properties: {} },
    outputSchema: {},
    permissions: ['read'],
    risk: 'low',
    timeoutMs: 4000,
    available: true,
  })),
];

export function listToolDefs({ module = null, category = null, q = '', availableOnly = true } = {}) {
  const fold = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '');
  const fq = fold(q);
  return TOOL_DEFS.filter((t) => {
    if (availableOnly && t.available === false) return false;
    if (module && t.module !== module) return false;
    if (category && t.category !== category) return false;
    if (!fq) return true;
    return fold(t.name).includes(fq) || fold(t.description).includes(fq) || fold(t.category).includes(fq);
  });
}

export function getToolDef(name) {
  return TOOL_DEFS.find((t) => t.name === name || t.id === name) || null;
}

function withTimeout(promise, ms, label) {
  if (!ms || ms <= 0) return promise;
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout ${ms}ms: ${label}`)), ms);
    }),
  ]);
}

async function executeToolBody(name, args, { allowSensitive }) {
  switch (name) {
    case 'search_contacts': {
      const rows = findContactsByQuery(String(args.q || ''), Number(args.limit) || 8);
      return {
        ok: true,
        data: {
          count: rows.length,
          contacts: rows.map((r) => ({
            id: r.id,
            name: r.name,
            phone: r.phone,
            stage: r.stage,
            dealValue: r.deal_value,
            campaign: r.origin_campaign,
            lastMessageAt: r.last_message_at,
          })),
        },
      };
    }
    case 'get_client_context': {
      let id = args.contactId;
      if (!id && args.name) {
        const hits = findContactsByQuery(String(args.name), 1);
        id = hits[0]?.id;
      }
      if (!id) return { ok: false, error: 'Informe contactId ou name.' };
      const ctx = buildClientContext(id);
      if (!ctx) return { ok: false, error: 'Contato não encontrado.' };
      return { ok: true, data: { dossierText: formatClientDossier(ctx), client: ctx } };
    }
    case 'ops_snapshot':
      return { ok: true, data: buildOpsSnapshot() };
    case 'stale_leads':
      return {
        ok: true,
        data: {
          days: Number(args.days) || 7,
          leads: listStaleLeads(Number(args.days) || 7, Number(args.limit) || 20),
        },
      };
    case 'campaign_stats':
      return { ok: true, data: { campaigns: topCampaigns(Number(args.limit) || 15) } };
    case 'top_buyers':
      return { ok: true, data: { buyers: topBuyers(Number(args.limit) || 12) } };
    case 'search_messages': {
      const q = String(args.q || '').trim();
      if (q.length < 2) return { ok: false, error: 'q curto.' };
      const like = `%${q}%`;
      const rows = db
        .prepare(
          `SELECT m.id, m.contact_id, m.sender, m.agent_name, m.body, m.created_at, c.name AS contact_name
           FROM messages m JOIN contacts c ON c.id = m.contact_id
           WHERE m.body LIKE ? COLLATE NOCASE
           ORDER BY m.created_at DESC LIMIT ?`
        )
        .all(like, Number(args.limit) || 15);
      return {
        ok: true,
        data: {
          count: rows.length,
          messages: rows.map((r) => ({
            id: r.id,
            contactId: r.contact_id,
            contactName: r.contact_name,
            sender: r.sender,
            agent: r.agent_name,
            body: clip(r.body, 220),
            at: r.created_at,
          })),
        },
      };
    }
    case 'crm_origin_funnel':
      return {
        ok: true,
        data: investigateOriginFunnel({
          source: args.source || '',
          campaign: args.campaign || '',
          agent: args.agent || '',
          withoutPurchase: Boolean(args.withoutPurchase),
          stages: args.stages || null,
          limit: Number(args.limit) || 40,
        }),
      };
    case 'proposals_no_reply':
      return {
        ok: true,
        data: proposalsWithoutReply({
          days: Number(args.days) || 3,
          limit: Number(args.limit) || 25,
        }),
      };
    case 'objection_stats':
      return { ok: true, data: objectionStats({ limitMsgs: Number(args.limitMsgs) || 120 }) };
    case 'response_vs_conversion':
      return {
        ok: true,
        data: responseTimeVsConversion({ sample: Number(args.sample) || 80 }),
      };
    case 'open_opportunities':
      return { ok: true, data: openOpportunities({ limit: Number(args.limit) || 20 }) };
    case 'operation_diagnosis':
      return { ok: true, data: operationDiagnosis() };
    case 'list_meetings':
      return {
        ok: true,
        data: listMeetings({
          contactId: args.contactId || null,
          contactName: args.contactName || '',
          limit: Number(args.limit) || 30,
        }),
      };
    case 'check_calendar_availability':
      return {
        ok: true,
        data: await getAvailability({
          date: args.date,
          durationMinutes: Number(args.durationMinutes || args.duration_minutes) || 30,
          actor: 'agent',
        }),
      };
    case 'schedule_meeting':
      return {
        ok: true,
        data: await createMeeting(
          {
            contact_id: args.contactId || args.contact_id,
            title: args.title,
            scheduled_at: args.scheduledAt || args.scheduled_at,
            duration_minutes: Number(args.durationMinutes || args.duration_minutes) || 30,
            notes: args.notes || '',
            attendees: args.attendees || [],
          },
          { actor: 'agent' }
        ),
      };
    case 'reschedule_meeting':
      return {
        ok: true,
        data: await updateMeeting(
          String(args.meetingId || args.meeting_id || ''),
          {
            scheduled_at: args.scheduledAt || args.scheduled_at,
            duration_minutes: args.durationMinutes || args.duration_minutes,
          },
          { actor: 'agent' }
        ),
      };
    case 'cancel_meeting':
      return {
        ok: true,
        data: await cancelMeeting(String(args.meetingId || args.meeting_id || ''), {
          reason: String(args.reason || ''),
          actor: 'agent',
        }),
      };
    case 'catalog_search': {
      const products = listCatalogProducts({
        search: args.q || args.query || '',
        type: args.type || null,
        category: args.category || null,
      });
      return { ok: true, data: { count: products.length, products } };
    }
    case 'catalog_check_availability':
      return {
        ok: true,
        data: checkProductAvailability({
          productId: args.productId || args.product_id || null,
          query: args.query || args.q || '',
          quantity: Number(args.quantity) || 1,
        }),
      };
    case 'catalog_top_sellers':
      return { ok: true, data: analyzeCatalogSales({ days: Number(args.days) || 1 }) };
    case 'catalog_margin_analysis':
      return { ok: true, data: analyzeCatalogMargins({ days: Number(args.days) || 30 }) };
    case 'catalog_restock_forecast':
      return { ok: true, data: computeRestockSuggestions({ lookbackDays: Number(args.lookbackDays || args.days) || 14 }) };
    case 'catalog_production_capacity': {
      if (args.productId || args.product_id) {
        const cap = computeProductionCapacity(String(args.productId || args.product_id));
        return { ok: true, data: { capacities: cap ? [cap] : [] } };
      }
      const composites = listCatalogProducts().filter((p) => ['composite', 'kit'].includes(p.item_type) && p.components.length > 0);
      return {
        ok: true,
        data: { capacities: composites.map((p) => computeProductionCapacity(p.id)).filter(Boolean) },
      };
    }
    case 'catalog_supplier_comparison':
      return { ok: true, data: analyzeSupplierConditions({ productId: args.productId || args.product_id || null }) };
    case 'tracking_stats':
      return {
        ok: true,
        data: trackingStats({
          contactId: args.contactId || null,
          limit: Number(args.limit) || 30,
        }),
      };
    case 'resolve_entity':
      return { ok: true, data: resolveEntityName(String(args.name || '')) };
    case 'agent_contact_messages':
      return {
        ok: true,
        data: messagesByAgentAndContact({
          agent: args.agent || '',
          contactName: args.contactName || '',
          contactId: args.contactId || '',
          limit: Number(args.limit) || 20,
        }),
      };
    case 'agent_performance':
      return {
        ok: true,
        data: agentPerformance({
          agent: String(args.agent || ''),
          limit: Number(args.limit) || 20,
        }),
      };
    case 'compare_periods': {
      const windows =
        args.current && args.previous
          ? { current: args.current, previous: args.previous }
          : resolveComparePeriods(String(args.question || args.q || ''));
      if (!windows) {
        return {
          ok: false,
          error: 'Não entendi o período. Ex.: últimos 7 dias vs anteriores, este mês vs passado.',
        };
      }
      const data = comparePeriods({
        current: windows.current,
        previous: windows.previous,
      });
      return { ok: true, data: { ...data, label: windows.label || args.label || null } };
    }
    case 'campaign_agent_orders':
      return {
        ok: true,
        data: campaignAgentOrdersCross({
          agent: args.agent || '',
          limit: Number(args.limit) || 20,
        }),
      };
    case 'purchase_intent_scan':
      return { ok: true, data: purchaseIntentScan({ limit: Number(args.limit) || 80,mode:args.mode,window:args.window }) };
    case 'contact_journey': {
      let id = args.contactId;
      if (!id && args.name) {
        const hits = findContactsByQuery(String(args.name), 1);
        id = hits[0]?.id;
      }
      if (!id) return { ok: false, error: 'Informe contactId ou name.' };
      const journey = buildContactJourney(id);
      return { ok: Boolean(journey.ok), data: journey, error: journey.error };
    }
    case 'agent_intel': {
      const data = await analyzeAgentIntel(args.agent,{window:args.window,priorWindow:args.priorWindow});
      return {ok:data.ok,data,error:data.error};
    }
    case 'compare_agents': {
      const names = [...new Set(args.agents || [args.agentA,args.agentB])].filter(Boolean);
      const data = await compareAgentsIntel(names,{window:args.window,priorWindow:args.priorWindow});
      return {ok:data.ok,data,error:data.ok ? undefined : 'Nenhum agente identificado.'};
    }
    case 'recovery_opportunities':
      return {
        ok: true,
        data: recoveryOpportunities({
          days: Number(args.days) || 5,
          limit: Number(args.limit) || 20,
        }),
      };
    case 'investigate_operation':
      return {
        ok: true,
        data: investigateOperation({ question: String(args.question || args.q || ''), periods: args.periods }),
      };
    case 'hybrid_retrieve': {
      const out = await hybridSearch(String(args.q || ''), { limit: Number(args.limit) || 12 });
      return { ok: true, data: out };
    }
    case 'list_learnings': {
      const items = args.q
        ? recallLearnings(String(args.q), Number(args.limit) || 8)
        : listLearnings({ limit: Number(args.limit) || 20 });
      return { ok: true, data: { items } };
    }
    case 'conversation_learnings':
      return {
        ok: true,
        data: learningsAboutConversations(String(args.q || ''), Number(args.limit) || 8),
      };
    case 'graph_neighbors':
      return {
        ok: true,
        data: getLiveMindMap({ q: args.q || '', limit: Number(args.limit) || 40 }),
      };
    case 'list_public_apis':
      return {
        ok: true,
        data: {
          tools: listCatalogTools({
            q: args.q || '',
            category: args.category || '',
            limit: Number(args.limit) || 30,
          }),
        },
      };
    case 'call_public_api': {
      if (!args.id) return { ok: false, error: 'id da API obrigatório.' };
      const hit = await hitCatalog(String(args.id), args.input ?? '');
      return {
        ok: Boolean(hit.ok),
        data: {
          toolId: hit.toolId,
          toolName: hit.toolName,
          status: hit.status,
          ms: hit.ms,
          preview: hit.json ? clip(JSON.stringify(hit.json), 800) : clip(hit.text, 800),
          error: hit.error,
          needInput: hit.needInput,
          sampleInput: hit.sampleInput,
        },
        error: hit.ok ? undefined : hit.error,
      };
    }
      case 'propose_crm_action': {
        if (!allowSensitive) {
          return {
            ok: true,
            data: {
              needsConfirmation: true,
              action: args.action,
              payload: args.payload || {},
              message: 'Confirme no UI antes de aplicar.',
            },
          };
        }
        const out = applyConsultAction({
          action: args.action,
          payload: args.payload || {},
        });
        return { ok: Boolean(out.ok), data: out, error: out.error };
      }
    case 'save_learning': {
      const out = saveLearning({
        title: args.title,
        body: args.body || args.title,
        confidence: args.confidence,
        contactId: args.contactId,
        origin: 'reasoner',
        sourceRefs: args.sourceRefs || [{ type: 'tool', name: 'save_learning' }],
      });
      return { ok: Boolean(out.ok), data: out, error: out.error };
    }
    case 'search_campaigns': {
      const q = String(args.q || '').trim().toLowerCase();
      let list = buildCampaignFinancialMetrics({
        model: args.model || 'last_non_direct',
        windowDays: Number(args.windowDays) || 30,
        provider: args.provider || null,
      });
      if (q) {
        list = list.filter((c) => `${c.name} ${c.provider} ${c.utm_source} ${c.utm_campaign}`.toLowerCase().includes(q));
      }
      return { ok: true, data: { campaigns: list.slice(0, 20), count: list.length } };
    }
    case 'get_campaign_context': {
      const options = {model:args.model || 'last_non_direct', windowDays:Math.min(180,Math.max(1,Number(args.windowDays) || 30))};
      const all = buildCampaignFinancialMetrics(options);
      const camp = args.campaignId
        ? all.find((c) => c.id === args.campaignId)
        : all.find((c) => c.name.toLowerCase().includes(String(args.name || '').toLowerCase()));
      if (!camp) return { ok: false, error: 'Campanha não encontrada.' };
      const dimensions = db.prepare('SELECT * FROM campaign_dimensions WHERE campaign_id = ? ORDER BY spend DESC LIMIT 20').all(camp.id);
      const funnel = buildInvestigableFunnel({ ...options, campaignId: camp.id });
      const leakages = detectRevenueLeakage({ campaignId: camp.id });
      const journeys = buildDynamicJourneys({ campaignId: camp.id, limit: 15 });
      return { ok: true, data: { campaign: camp, dimensions, funnel, leakages, journeys } };
    }
    case 'campaign_funnel':
      return {
        ok: true,
        data: buildInvestigableFunnel({
          campaignId: args.campaignId || null,
          model: args.model || 'last_non_direct',
          windowDays: Number(args.windowDays) || 30,
        }),
      };
    case 'revenue_leakage': {
      const leakages = detectRevenueLeakage({
        campaignId: args.campaignId || null,
        responseSlaMinutes: Number(args.responseSlaMinutes) || 30,
      });
      return { ok: true, data: { leakages, count: leakages.length } };
    }
    case 'keyword_to_sale': {
      const rows = args.campaignId
        ? db.prepare('SELECT * FROM campaign_dimensions WHERE campaign_id = ? ORDER BY spend DESC LIMIT 40').all(args.campaignId)
        : db.prepare('SELECT d.*, c.name as campaign_name FROM campaign_dimensions d LEFT JOIN campaigns c ON c.id = d.campaign_id ORDER BY d.spend DESC LIMIT 40').all();
      const filtered = args.dimType ? rows.filter((r) => r.dim_type === args.dimType) : rows;
      return { ok: true, data: { dimensions: filtered, count: filtered.length } };
    }
    case 'attribution_model_compare': {
      const w = Number(args.windowDays) || 30;
      return {
        ok: true,
        data: {
          windowDays: w,
          first_touch: computeAttribution({ model: 'first_touch', windowDays: w }),
          last_paid: computeAttribution({ model: 'last_paid', windowDays: w }),
          last_non_direct: computeAttribution({ model: 'last_non_direct', windowDays: w }),
          linear: computeAttribution({ model: 'linear', windowDays: w }),
          time_decay: computeAttribution({ model: 'time_decay', windowDays: w }),
        },
      };
    }
    case 'campaign_cohort_analysis':
      return { ok: true, data: { cohorts: buildCohortAnalysis() } };
    case 'conversion_discrepancies':
      return {
        ok: true,
        data: {
          discrepancies: buildConversionDiscrepancies({
            model: args.model || 'last_non_direct',
            windowDays: Number(args.windowDays) || 30,
          }),
        },
      };
    case 'imported_report_search': {
      const rows = args.reportId ? db.prepare('SELECT * FROM report_imports WHERE id=?').all(args.reportId) : args.platform
        ? db.prepare('SELECT * FROM report_imports WHERE platform = ? ORDER BY created_at DESC LIMIT 20').all(args.platform)
        : db.prepare('SELECT * FROM report_imports ORDER BY created_at DESC LIMIT 20').all();
      const imports = rows.map(r=>({...r,campaigns:JSON.parse(r.affected_campaigns_json).map(id=>buildCampaignFinancialMetrics({campaignId:id})[0]).filter(Boolean)}));
      return { ok: true, data: { imports, count: rows.length } };
    }
    case 'tracking_health':
      return { ok: true, data: getTrackingHealth() };
    case 'budget_simulation':
      return {
        ok: true,
        data: simulateBudgetReallocation({
          totalBudget: args.totalBudget !== undefined ? Number(args.totalBudget) : null,
          model: args.model || 'last_non_direct',
        }),
      };
    case 'financial_snapshot': {
      const ov = computeFinancialOverview({ days: Number(args.days) || 30 });
      return { ok: true, data: { summary: ov.summary, dre: ov.dre, accounts: ov.accounts, windowDays: ov.windowDays } };
    }
    case 'cashflow_analysis': {
      const ov = computeFinancialOverview({ days: Number(args.days) || 30 });
      return { ok: true, data: { summary: ov.summary, cashflowSeries: ov.cashflowSeries, accounts: ov.accounts } };
    }
    case 'financial_period_compare':
      return { ok: true, data: compareFinancialPeriods({ days: Number(args.days) || 30 }) };
    case 'accounts_receivable': {
      const ov = computeFinancialOverview({ days: 90 });
      const items = ov.entries.filter((e) => e.entry_type === 'income' && !['paid', 'refunded', 'canceled'].includes(e.status));
      return { ok: true, data: { totalOpenBrl: ov.summary.arOpenBrl, overdueBrl: ov.summary.arOverdueBrl, count: items.length, items: items.slice(0, 25) } };
    }
    case 'accounts_payable': {
      const ov = computeFinancialOverview({ days: 90 });
      const items = ov.entries.filter((e) => e.entry_type === 'expense' && !['paid', 'refunded', 'canceled'].includes(e.status));
      return { ok: true, data: { totalOpenBrl: ov.summary.apOpenBrl, overdueBrl: ov.summary.apOverdueBrl, count: items.length, items: items.slice(0, 25) } };
    }
    case 'expense_breakdown': {
      const ov = computeFinancialOverview({ days: Number(args.days) || 30 });
      return { ok: true, data: { totalBrl: ov.summary.competenceExpensesBrl, breakdown: ov.expenseBreakdown } };
    }
    case 'contract_financial_status': {
      const list = listContracts();
      return {
        ok: true,
        data: {
          total: list.length,
          active: list.filter((c) => c.status === 'active').length,
          expiringSoon: list.filter((c) => c.expiringSoon),
          expired: list.filter((c) => c.expired),
          contracts: list.slice(0, 25),
        },
      };
    }
    case 'project_profitability':
      return { ok: true, data: { projects: getProjectProfitability({ days: Number(args.days) || 90 }) } };
    case 'campaign_profitability':
      return { ok: true, data: { campaigns: getCampaignProfitability({ days: Number(args.days) || 30 }), clients: getClientProfitability({ days: Number(args.days) || 90 }).slice(0, 15) } };
    case 'agent_profitability':
      return { ok: true, data: { agents: getAgentProfitability({ days: Number(args.days) || 30 }) } };
    case 'ai_usage_summary': {
      const ai = getAiUsageAnalytics({ days: Number(args.days) || 30 });
      return { ok: true, data: { summary: ai.summary, byModule: ai.byModule, byModel: ai.byModel, byAgent: ai.byAgent } };
    }
    case 'ai_cost_by_model':
      return { ok: true, data: { models: getAiUsageAnalytics({ days: Number(args.days) || 30 }).byModel } };
    case 'ai_cost_by_provider':
      return { ok: true, data: { providers: getAiUsageAnalytics({ days: Number(args.days) || 30 }).byProvider } };
    case 'ai_cost_by_agent':
      return { ok: true, data: { agents: getAiUsageAnalytics({ days: Number(args.days) || 30 }).byAgent, profitability: getAgentProfitability({ days: Number(args.days) || 30 }) } };
    case 'ai_context_breakdown':
      return { ok: true, data: getAiUsageAnalytics({ days: Number(args.days) || 30 }).contextBreakdown };
    case 'consultation_cost_analysis':
      return { ok: true, data: getConsultationCostAnalysis({ days: Number(args.days) || 30 }) };
    case 'ai_cost_anomalies':
      return { ok: true, data: { anomalies: detectAiWaste({ days: Number(args.days) || 30 }) } };
    case 'budget_status':
      return { ok: true, data: { budgets: getBudgetStatuses() } };
    case 'cost_optimization':
      return { ok: true, data: getCostOptimization({ days: Number(args.days) || 30 }) };
    case 'financial_forecast':
      return { ok: true, data: getFinancialForecast({ horizonDays: Number(args.horizonDays) || 30 }) };
    default:
      return { ok: false, error: `Tool desconhecida: ${name}` };
  }
}

export async function runTool(name, args = {}, { allowSensitive = false } = {}) {
  const started = Date.now();
  const def = getToolDef(name);
  const timeoutMs = def?.timeoutMs || 10000;
  const pack = (ok, data, error) => ({
    ok,
    tool: name,
    ms: Date.now() - started,
    data: data ?? null,
    error: error || undefined,
    risk: def?.risk || 'low',
    category: def?.category || 'unknown',
  });

  if (def?.sensitive && !allowSensitive && name !== 'propose_crm_action') {
    return pack(false, null, 'Tool sensível bloqueada sem aprovação.');
  }
  // Ferramenta que grava só roda com aprovação explícita de quem pediu (nunca do plano do modelo).
  // (propose_crm_action só prepara a proposta: quem confirma é a pessoa, em /api/consult/action.)
  if ((def?.permissions || []).some((p) => p !== 'read') && !allowSensitive && name !== 'propose_crm_action') {
    return pack(false, null, 'Ação que grava precisa da confirmação de quem pediu.');
  }

  try {
    const result = await withTimeout(
      Promise.resolve().then(() => executeToolBody(name, args, { allowSensitive })),
      timeoutMs,
      name
    );
    return pack(Boolean(result.ok), result.data, result.error);
  } catch (err) {
    return pack(false, null, err.message || String(err));
  }
}
