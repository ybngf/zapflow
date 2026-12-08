/**
 * ZapFlow Financeiro 3.0 — AI Usage Metering, Precificação Versionada,
 * Controle de Contexto/Desperdício, Rentabilidade de Agentes e Orçamentos.
 */
import crypto from 'node:crypto';
import { db, uid, aoAbrirUnidade } from './db.mjs';

export function toCents(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function fromCents(cents) {
  if (cents == null || !Number.isFinite(Number(cents))) return null;
  return Number((Number(cents) / 100).toFixed(2));
}

// Precisão em micro-centavos (1/10000 de centavo) para acumular chamadas pequenas de IA sem perder precisão
export function toMicroCents(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1_000_000); // 1 unidade = 0.000001 moeda (1 milhão = 1.00)
}

export function fromMicro(micro) {
  if (micro == null || !Number.isFinite(Number(micro))) return null;
  return Number((Number(micro) / 1_000_000).toFixed(6));
}

export function microToBrl(micro) {
  if (micro == null || !Number.isFinite(Number(micro))) return null;
  return Number((Number(micro) / 1_000_000).toFixed(4));
}

export function initAiMeteringSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_price_table (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      model_pattern TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT 'v2026.1',
      currency TEXT NOT NULL DEFAULT 'USD',
      input_per_1m REAL,
      output_per_1m REAL,
      cache_read_per_1m REAL,
      cache_write_per_1m REAL,
      reasoning_per_1m REAL,
      embedding_per_1m REAL,
      audio_per_min REAL,
      image_per_unit REAL,
      billing_mode TEXT NOT NULL DEFAULT 'token', -- 'token' | 'subscription' | 'local_infra'
      infra_cost_per_call_brl REAL DEFAULT 0,
      effective_from TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_fx_rates (
      id TEXT PRIMARY KEY,
      from_currency TEXT NOT NULL,
      to_currency TEXT NOT NULL DEFAULT 'BRL',
      rate REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      effective_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage_events (
      id TEXT PRIMARY KEY,
      execution_id TEXT UNIQUE,
      provider TEXT NOT NULL,
      requested_model TEXT NOT NULL,
      used_model TEXT NOT NULL,
      module TEXT NOT NULL DEFAULT 'unknown',
      feature TEXT NOT NULL DEFAULT 'general',
      agent_id TEXT,
      agent_name TEXT,
      contact_id TEXT,
      conversation_id TEXT,
      project_id TEXT,
      investigation_id TEXT,
      external_call_id TEXT,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read_tokens INTEGER NOT NULL DEFAULT 0,
      cache_write_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      embedding_units INTEGER NOT NULL DEFAULT 0,
      calls_count INTEGER NOT NULL DEFAULT 1,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ok', -- 'ok' | 'error' | 'blocked_budget' | 'no_key'
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_message TEXT NOT NULL DEFAULT '',
      cost_status TEXT NOT NULL DEFAULT 'unavailable', -- 'measured' | 'estimated' | 'billed' | 'reconciled' | 'unavailable'
      billing_mode TEXT NOT NULL DEFAULT 'token',
      cost_currency TEXT NOT NULL DEFAULT 'USD',
      estimated_cost_orig REAL,
      confirmed_cost_orig REAL,
      fx_rate REAL,
      estimated_cost_brl_micro INTEGER,
      confirmed_cost_brl_micro INTEGER,
      price_version TEXT NOT NULL DEFAULT '',
      context_breakdown_json TEXT NOT NULL DEFAULT '{}',
      tools_used_json TEXT NOT NULL DEFAULT '[]',
      rounds_count INTEGER NOT NULL DEFAULT 1,
      external_api_cost_brl_micro INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_module ON ai_usage_events(module, feature);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_agent ON ai_usage_events(agent_id, agent_name);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_contact ON ai_usage_events(contact_id);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_project ON ai_usage_events(project_id);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_inv ON ai_usage_events(investigation_id);

    CREATE TABLE IF NOT EXISTS ai_budgets (
      id TEXT PRIMARY KEY,
      scope_type TEXT NOT NULL, -- 'global' | 'ai' | 'agent' | 'consult' | 'project' | 'provider' | 'model' | 'campaign' | 'api'
      scope_id TEXT NOT NULL DEFAULT '*',
      scope_label TEXT NOT NULL,
      period TEXT NOT NULL DEFAULT 'monthly', -- 'daily' | 'weekly' | 'monthly'
      limit_cents INTEGER NOT NULL DEFAULT 0,
      alert_50 INTEGER NOT NULL DEFAULT 1,
      alert_80 INTEGER NOT NULL DEFAULT 1,
      alert_100 INTEGER NOT NULL DEFAULT 1,
      enforce_block INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_budget_reservations (
      id TEXT PRIMARY KEY,
      budget_id TEXT NOT NULL,
      reserved_micro INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  seedDefaultAiPricesAndFx();
}

function seedDefaultAiPricesAndFx() {
  const now = new Date().toISOString();
  const priceCount = db.prepare('SELECT COUNT(*) as n FROM ai_price_table').get()?.n || 0;
  if (priceCount === 0) {
    const defaults = [
      // OpenAI (USD por 1M tokens)
      ['openai', 'gpt-4o-mini', 'v2026.1', 'USD', 0.15, 0.60, 0.075, null, null, null, 'token', 0, 'Tabela pública OpenAI'],
      ['openai', 'gpt-4o', 'v2026.1', 'USD', 2.50, 10.00, 1.25, null, null, null, 'token', 0, 'Tabela pública OpenAI'],
      ['openai', 'gpt-4.1-mini', 'v2026.1', 'USD', 0.40, 1.60, 0.10, null, null, null, 'token', 0, 'Tabela pública OpenAI'],
      ['openai', 'gpt-4.1', 'v2026.1', 'USD', 2.00, 8.00, 0.50, null, null, null, 'token', 0, 'Tabela pública OpenAI'],
      ['openai', 'o3-mini', 'v2026.1', 'USD', 1.10, 4.40, 0.55, null, 4.40, null, 'token', 0, 'Tabela pública OpenAI (reasoning incluído em output)'],
      ['openai', 'text-embedding-3-small', 'v2026.1', 'USD', null, null, null, null, null, 0.02, 'token', 0, 'Embeddings OpenAI'],
      // Anthropic
      ['anthropic', 'claude-3-5-sonnet', 'v2026.1', 'USD', 3.00, 15.00, 0.30, 3.75, null, null, 'token', 0, 'Tabela pública Anthropic'],
      ['anthropic', 'claude-3-5-haiku', 'v2026.1', 'USD', 0.80, 4.00, 0.08, 1.00, null, null, 'token', 0, 'Tabela pública Anthropic'],
      ['anthropic', 'claude-3-7-sonnet', 'v2026.1', 'USD', 3.00, 15.00, 0.30, 3.75, null, null, 'token', 0, 'Tabela pública Anthropic'],
      // Google Gemini
      ['gemini', 'gemini-2.0-flash', 'v2026.1', 'USD', 0.10, 0.40, 0.025, null, null, null, 'token', 0, 'Tabela pública Gemini'],
      ['gemini', 'gemini-2.5-flash', 'v2026.1', 'USD', 0.15, 0.60, 0.0375, null, 3.50, null, 'token', 0, 'Tabela pública Gemini'],
      ['gemini', 'gemini-2.5-pro', 'v2026.1', 'USD', 1.25, 10.00, 0.31, null, null, null, 'token', 0, 'Tabela pública Gemini'],
      // xAI Grok
      ['grok', 'grok-2', 'v2026.1', 'USD', 2.00, 10.00, null, null, null, null, 'token', 0, 'Tabela pública xAI'],
      ['grok', 'grok-3-mini', 'v2026.1', 'USD', 0.30, 0.50, null, null, null, null, 'token', 0, 'Tabela pública xAI'],
      // Local / Ollama — tratamento próprio: não tem cobrança por token, mas custo de infraestrutura pode ser configurado (0 = não configurado -> unavailable/local_infra)
      ['ollama', '*', 'v2026.1', 'BRL', 0, 0, 0, 0, 0, 0, 'local_infra', 0, 'Modelo local (Ollama): sem cobrança por token; configure custo de infraestrutura por chamada se aplicável.'],
      ['local', '*', 'v2026.1', 'BRL', 0, 0, 0, 0, 0, 0, 'local_infra', 0, 'Execução local: sem cobrança por token; considerar infraestrutura física/energia.'],
    ];
    const ins = db.prepare(
      `INSERT INTO ai_price_table
       (id, provider, model_pattern, version, currency, input_per_1m, output_per_1m, cache_read_per_1m, cache_write_per_1m, reasoning_per_1m, embedding_per_1m, billing_mode, infra_cost_per_call_brl, effective_from, active, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    for (const row of defaults) {
      ins.run(uid('aip'), ...row.slice(0, 12), '2026-01-01T00:00:00.000Z', row[12], now);
    }
  }

  const fxCount = db.prepare('SELECT COUNT(*) as n FROM ai_fx_rates').get()?.n || 0;
  if (fxCount === 0) {
    db.prepare('INSERT INTO ai_fx_rates (id, from_currency, to_currency, rate, source, effective_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      uid('fx'),
      'USD',
      'BRL',
      5.80,
      'default_reference',
      now
    );
    db.prepare('INSERT INTO ai_fx_rates (id, from_currency, to_currency, rate, source, effective_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      uid('fx'),
      'EUR',
      'BRL',
      6.25,
      'default_reference',
      now
    );
  }
}

export function getFxRate(currency = 'USD', at = null) {
  const cur = String(currency || 'BRL').toUpperCase();
  if (cur === 'BRL') return { rate: 1, source: 'native', effectiveAt: null };
  const row = at
    ? db
        .prepare('SELECT * FROM ai_fx_rates WHERE from_currency = ? AND to_currency = ? AND effective_at <= ? ORDER BY effective_at DESC LIMIT 1')
        .get(cur, 'BRL', at)
    : null;
  const fallback =
    row ||
    db.prepare('SELECT * FROM ai_fx_rates WHERE from_currency = ? AND to_currency = ? ORDER BY effective_at DESC LIMIT 1').get(cur, 'BRL');
  if (!fallback) return null;
  return { rate: Number(fallback.rate), source: fallback.source, effectiveAt: fallback.effective_at };
}

export function setFxRate({ fromCurrency = 'USD', rate, source = 'manual' }) {
  const cur = String(fromCurrency || 'USD').toUpperCase();
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) throw new Error('Taxa de câmbio inválida.');
  const id = uid('fx');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO ai_fx_rates (id, from_currency, to_currency, rate, source, effective_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    cur,
    'BRL',
    r,
    String(source || 'manual'),
    now
  );
  return { id, fromCurrency: cur, toCurrency: 'BRL', rate: r, source, effectiveAt: now };
}

export function estimateTokens(text) {
  if (!text) return 0;
  const s = typeof text === 'string' ? text : JSON.stringify(text);
  // Heurística conservadora PT-BR (~3.6 caracteres/token) — sempre rotulada como estimativa local
  return Math.max(0, Math.ceil(s.length / 3.6));
}

export function computeContextBreakdown(parts = {}) {
  const keys = ['system', 'agent', 'history', 'crm', 'memory', 'documents', 'tools', 'investigation', 'user', 'output'];
  const breakdown = {};
  let totalEstimatedTokens = 0;
  for (const k of keys) {
    const val = parts[k];
    if (val === undefined || val === null) continue;
    const tok = typeof val === 'number' ? Math.max(0, Math.round(val)) : estimateTokens(val);
    if (tok > 0) {
      breakdown[k] = tok;
      totalEstimatedTokens += tok;
    }
  }
  return {
    isEstimate: true,
    method: 'local_char_heuristic',
    totalEstimatedTokens,
    parts: breakdown,
  };
}

export function findActivePrice({ provider, model, at = null }) {
  const prov = String(provider || '').toLowerCase().trim();
  const mod = String(model || '').toLowerCase().trim();
  const rows = db
    .prepare('SELECT * FROM ai_price_table WHERE active = 1 AND lower(provider) = ? ORDER BY effective_from DESC, created_at DESC')
    .all(prov)
    .filter((r) => !at || String(r.effective_from) <= String(at));

  if (!rows.length) return null;
  // 1. Match exato
  const exact = rows.find((r) => r.model_pattern.toLowerCase() === mod);
  if (exact) return { ...exact };
  // 2. Match por prefixo mais específico (ex.: claude-3-5-sonnet-20241022 -> claude-3-5-sonnet)
  const prefixed = rows
    .filter((r) => r.model_pattern !== '*' && mod.startsWith(r.model_pattern.toLowerCase()))
    .sort((a, b) => b.model_pattern.length - a.model_pattern.length)[0];
  if (prefixed) return { ...prefixed };
  // 3. Wildcard apenas para billing_mode local_infra / subscription explícito (NUNCA inventar preço de modelo token desconhecido!)
  const wildcard = rows.find((r) => r.model_pattern === '*');
  if (wildcard) return { ...wildcard };
  return null;
}

export function upsertAiPrice(payload = {}) {
  const provider = String(payload.provider || '').toLowerCase().trim();
  const modelPattern = String(payload.model_pattern || payload.modelPattern || '').trim();
  if (!provider || !modelPattern) throw new Error('Informe provedor e padrão do modelo.');
  const now = new Date().toISOString();
  const version = String(payload.version || `v${now.slice(0, 10)}`).trim();
  const id = uid('aip');
  const currency = String(payload.currency || 'USD').toUpperCase();
  const billingMode = ['token', 'subscription', 'local_infra'].includes(payload.billing_mode) ? payload.billing_mode : 'token';
  db.prepare(
    `INSERT INTO ai_price_table
     (id, provider, model_pattern, version, currency, input_per_1m, output_per_1m, cache_read_per_1m, cache_write_per_1m, reasoning_per_1m, embedding_per_1m, audio_per_min, image_per_unit, billing_mode, infra_cost_per_call_brl, effective_from, active, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    provider,
    modelPattern,
    version,
    currency,
    payload.input_per_1m != null && payload.input_per_1m !== '' ? Number(payload.input_per_1m) : null,
    payload.output_per_1m != null && payload.output_per_1m !== '' ? Number(payload.output_per_1m) : null,
    payload.cache_read_per_1m != null && payload.cache_read_per_1m !== '' ? Number(payload.cache_read_per_1m) : null,
    payload.cache_write_per_1m != null && payload.cache_write_per_1m !== '' ? Number(payload.cache_write_per_1m) : null,
    payload.reasoning_per_1m != null && payload.reasoning_per_1m !== '' ? Number(payload.reasoning_per_1m) : null,
    payload.embedding_per_1m != null && payload.embedding_per_1m !== '' ? Number(payload.embedding_per_1m) : null,
    payload.audio_per_min != null && payload.audio_per_min !== '' ? Number(payload.audio_per_min) : null,
    payload.image_per_unit != null && payload.image_per_unit !== '' ? Number(payload.image_per_unit) : null,
    billingMode,
    Number(payload.infra_cost_per_call_brl || 0),
    String(payload.effective_from || now),
    String(payload.notes || ''),
    now
  );
  return { ...db.prepare('SELECT * FROM ai_price_table WHERE id = ?').get(id) };
}

/**
 * Calcula custo de uma chamada de IA sem duplicar tokens já incluídos nos totais do provedor.
 * - OpenAI/Gemini incluem cacheReadTokens dentro de inputTokens -> descontamos para não cobrar em dobro.
 * - Anthropic reporta cache_read e cache_creation separados de input_tokens -> flag cacheIncludedInInput = false.
 * - OpenAI/Gemini incluem reasoningTokens em outputTokens (ou separados conforme flag).
 * - Modelos locais (Ollama): nunca tratados como custo operacional zero; se infra_cost_per_call_brl > 0 registra custo de infra estimado, senão marca cost_status='unavailable' com billing_mode='local_infra'.
 * - Modelos desconhecidos: cost_status='unavailable', custo = null (jamais inventa preço!).
 */
export function calculateAiCost({
  provider,
  model,
  inputTokens = 0,
  outputTokens = 0,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
  reasoningTokens = 0,
  embeddingUnits = 0,
  cacheIncludedInInput = null,
  reasoningIncludedInOutput = true,
  confirmedCostOrig = null,
  confirmedCurrency = null,
  at = null,
}) {
  const prov = String(provider || '').toLowerCase();
  const isAnthropic = prov === 'anthropic';
  const cacheInInput = cacheIncludedInInput !== null ? Boolean(cacheIncludedInInput) : !isAnthropic;

  // 1. Se provedor devolveu custo confirmado (ex.: OpenRouter usage.cost)
  if (confirmedCostOrig != null && Number.isFinite(Number(confirmedCostOrig)) && Number(confirmedCostOrig) >= 0) {
    const cur = String(confirmedCurrency || 'USD').toUpperCase();
    const fx = getFxRate(cur, at);
    const fxRate = fx ? fx.rate : null;
    const brlVal = fxRate != null ? Number(confirmedCostOrig) * fxRate : null;
    return {
      costStatus: 'measured',
      billingMode: 'token',
      currency: cur,
      estimatedCostOrig: Number(confirmedCostOrig),
      confirmedCostOrig: Number(confirmedCostOrig),
      fxRate,
      estimatedCostBrlMicro: brlVal != null ? toMicroCents(brlVal) : null,
      confirmedCostBrlMicro: brlVal != null ? toMicroCents(brlVal) : null,
      priceVersion: 'provider_reported',
    };
  }

  const price = findActivePrice({ provider: prov, model, at });
  if (!price) {
    return {
      costStatus: 'unavailable',
      billingMode: prov === 'ollama' || prov === 'local' ? 'local_infra' : 'token',
      currency: 'USD',
      estimatedCostOrig: null,
      confirmedCostOrig: null,
      fxRate: null,
      estimatedCostBrlMicro: null,
      confirmedCostBrlMicro: null,
      priceVersion: 'unpriced',
    };
  }

  // Tratamento próprio para modelos locais / Ollama
  if (price.billing_mode === 'local_infra') {
    const infraBrl = Number(price.infra_cost_per_call_brl || 0);
    if (infraBrl > 0) {
      return {
        costStatus: 'estimated',
        billingMode: 'local_infra',
        currency: 'BRL',
        estimatedCostOrig: infraBrl,
        confirmedCostOrig: null,
        fxRate: 1,
        estimatedCostBrlMicro: toMicroCents(infraBrl),
        confirmedCostBrlMicro: null,
        priceVersion: price.version,
      };
    }
    return {
      costStatus: 'unavailable',
      billingMode: 'local_infra',
      currency: 'BRL',
      estimatedCostOrig: null,
      confirmedCostOrig: null,
      fxRate: 1,
      estimatedCostBrlMicro: null,
      confirmedCostBrlMicro: null,
      priceVersion: price.version,
    };
  }

  if (price.billing_mode === 'subscription') {
    return {
      costStatus: 'unavailable',
      billingMode: 'subscription',
      currency: price.currency || 'BRL',
      estimatedCostOrig: null,
      confirmedCostOrig: null,
      fxRate: getFxRate(price.currency || 'BRL', at)?.rate ?? 1,
      estimatedCostBrlMicro: null,
      confirmedCostBrlMicro: null,
      priceVersion: price.version,
    };
  }

  const inTok = Math.max(0, Number(inputTokens) || 0);
  const outTok = Math.max(0, Number(outputTokens) || 0);
  const cacheRead = Math.max(0, Number(cacheReadTokens) || 0);
  const cacheWrite = Math.max(0, Number(cacheWriteTokens) || 0);
  const reasonTok = Math.max(0, Number(reasoningTokens) || 0);
  const embTok = Math.max(0, Number(embeddingUnits) || 0);

  // Evita dupla contagem de tokens já incluídos no total de entrada/saída
  const billableRegularInput = cacheInInput ? Math.max(0, inTok - cacheRead) : inTok;
  const billableRegularOutput = reasoningIncludedInOutput && price.reasoning_per_1m != null && price.reasoning_per_1m !== price.output_per_1m
    ? Math.max(0, outTok - reasonTok)
    : outTok;

  let costOrig = 0;
  let hasAnyRate = false;
  if (billableRegularInput > 0 && price.input_per_1m != null) {
    costOrig += (billableRegularInput / 1_000_000) * Number(price.input_per_1m);
    hasAnyRate = true;
  }
  if (cacheRead > 0) {
    const rate = price.cache_read_per_1m != null ? Number(price.cache_read_per_1m) : price.input_per_1m != null ? Number(price.input_per_1m) : null;
    if (rate != null) {
      costOrig += (cacheRead / 1_000_000) * rate;
      hasAnyRate = true;
    }
  }
  if (cacheWrite > 0) {
    const rate = price.cache_write_per_1m != null ? Number(price.cache_write_per_1m) : price.input_per_1m != null ? Number(price.input_per_1m) : null;
    if (rate != null) {
      costOrig += (cacheWrite / 1_000_000) * rate;
      hasAnyRate = true;
    }
  }
  if (billableRegularOutput > 0 && price.output_per_1m != null) {
    costOrig += (billableRegularOutput / 1_000_000) * Number(price.output_per_1m);
    hasAnyRate = true;
  }
  if (reasonTok > 0 && (!reasoningIncludedInOutput || (price.reasoning_per_1m != null && price.reasoning_per_1m !== price.output_per_1m))) {
    const rate = price.reasoning_per_1m != null ? Number(price.reasoning_per_1m) : price.output_per_1m != null ? Number(price.output_per_1m) : null;
    if (rate != null) {
      costOrig += (reasonTok / 1_000_000) * rate;
      hasAnyRate = true;
    }
  }
  if (embTok > 0 && price.embedding_per_1m != null) {
    costOrig += (embTok / 1_000_000) * Number(price.embedding_per_1m);
    hasAnyRate = true;
  }

  if (!hasAnyRate && (inTok + outTok + cacheRead + cacheWrite + embTok) === 0) {
    // Sem tokens consumidos ainda
    costOrig = 0;
    hasAnyRate = true;
  }

  if (!hasAnyRate) {
    return {
      costStatus: 'unavailable',
      billingMode: 'token',
      currency: price.currency || 'USD',
      estimatedCostOrig: null,
      confirmedCostOrig: null,
      fxRate: null,
      estimatedCostBrlMicro: null,
      confirmedCostBrlMicro: null,
      priceVersion: price.version,
    };
  }

  const cur = String(price.currency || 'USD').toUpperCase();
  const fx = getFxRate(cur, at);
  const fxRate = fx ? fx.rate : null;
  const brlVal = fxRate != null ? costOrig * fxRate : null;

  return {
    costStatus: 'estimated',
    billingMode: 'token',
    currency: cur,
    estimatedCostOrig: Number(costOrig.toFixed(8)),
    confirmedCostOrig: null,
    fxRate,
    estimatedCostBrlMicro: brlVal != null ? toMicroCents(brlVal) : null,
    confirmedCostBrlMicro: null,
    priceVersion: price.version,
  };
}

function periodStartIso(period = 'monthly') {
  const now = new Date();
  if (period === 'daily') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  }
  if (period === 'weekly') {
    const d = new Date(now);
    d.setDate(d.getDate() - 7);
    return d.toISOString();
  }
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

function computeBudgetSpentMicro(budget) {
  const since = periodStartIso(budget.period);
  const nowIso = new Date().toISOString();
  // Limpa reservas expiradas
  db.prepare('DELETE FROM ai_budget_reservations WHERE expires_at < ?').run(nowIso);

  const reserved = db
    .prepare('SELECT COALESCE(SUM(reserved_micro), 0) as s FROM ai_budget_reservations WHERE budget_id = ?')
    .get(budget.id)?.s || 0;

  let where = 'created_at >= ?';
  const params = [since];
  if (budget.scope_type === 'agent' && budget.scope_id !== '*') {
    where += ' AND (agent_id = ? OR lower(agent_name) = lower(?))';
    params.push(budget.scope_id, budget.scope_id);
  } else if (budget.scope_type === 'consult') {
    where += " AND module = 'consult'";
  } else if (budget.scope_type === 'project' && budget.scope_id !== '*') {
    where += ' AND project_id = ?';
    params.push(budget.scope_id);
  } else if (budget.scope_type === 'provider' && budget.scope_id !== '*') {
    where += ' AND lower(provider) = lower(?)';
    params.push(budget.scope_id);
  } else if (budget.scope_type === 'model' && budget.scope_id !== '*') {
    where += ' AND lower(used_model) LIKE lower(?)';
    params.push(`%${budget.scope_id}%`);
  }

  const aiRow = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(confirmed_cost_brl_micro, estimated_cost_brl_micro, 0) + COALESCE(external_api_cost_brl_micro, 0)), 0) as s
       FROM ai_usage_events WHERE ${where}`
    )
    .get(...params);

  let spentMicro = Number(aiRow?.s || 0);

  // Para escopo 'global' ou 'campaign' ou 'project', soma também despesas liquidadas/pendentes do financeiro se tabela existir
  if (budget.scope_type === 'global') {
    try {
      const finRow = db
        .prepare("SELECT COALESCE(SUM(amount_cents), 0) as c FROM fin_entries WHERE entry_type = 'expense' AND status NOT IN ('canceled','refunded') AND competence_date >= ?")
        .get(since.slice(0, 10));
      spentMicro += Number(finRow?.c || 0) * 10_000; // 1 centavo = 10.000 micro (1 BRL = 1.000.000 micro)
    } catch {}
  }

  return { spentMicro, reservedMicro: Number(reserved), totalMicro: spentMicro + Number(reserved) };
}

export function getBudgetStatuses() {
  const budgets = db.prepare('SELECT * FROM ai_budgets WHERE active = 1 ORDER BY created_at DESC').all();
  const now = new Date();
  const dayOfMonth = Math.max(1, now.getDate());
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

  return budgets.map((b) => {
    const { spentMicro, reservedMicro, totalMicro } = computeBudgetSpentMicro(b);
    const limitMicro = Number(b.limit_cents || 0) * 10_000;
    const spentBrl = microToBrl(spentMicro) || 0;
    const reservedBrl = microToBrl(reservedMicro) || 0;
    const limitBrl = fromCents(b.limit_cents) || 0;
    const pct = limitMicro > 0 ? Number(((totalMicro / limitMicro) * 100).toFixed(1)) : null;

    const alerts = [];
    if (pct !== null) {
      if (b.alert_100 && pct >= 100) alerts.push({ level: 'critical', threshold: 100, message: `Limite atingido (${pct}%).` });
      else if (b.alert_80 && pct >= 80) alerts.push({ level: 'high', threshold: 80, message: `80%+ do orçamento utilizado (${pct}%).` });
      else if (b.alert_50 && pct >= 50) alerts.push({ level: 'info', threshold: 50, message: `50%+ do orçamento utilizado (${pct}%).` });
    }

    let projectedBrl = null;
    if (b.period === 'monthly' && spentBrl > 0) {
      projectedBrl = Number(((spentBrl / dayOfMonth) * daysInMonth).toFixed(2));
      if (limitBrl > 0 && projectedBrl > limitBrl && (pct === null || pct < 100)) {
        alerts.push({
          level: 'warning',
          threshold: 'forecast',
          message: `Ritmo atual projeta R$ ${projectedBrl.toFixed(2)} até o fim do mês (acima do teto de R$ ${limitBrl.toFixed(2)}).`,
        });
      }
    }

    return {
      ...b,
      limitBrl,
      spentBrl: Number(spentBrl.toFixed(2)),
      reservedBrl: Number(reservedBrl.toFixed(2)),
      pct,
      projectedBrl,
      exceeded: limitMicro > 0 && totalMicro >= limitMicro,
      enforceBlock: Boolean(b.enforce_block),
      alerts,
    };
  });
}

export function saveBudget(payload = {}) {
  const scopeType = String(payload.scope_type || payload.scopeType || 'ai');
  const scopeId = String(payload.scope_id || payload.scopeId || '*').trim() || '*';
  const scopeLabel = String(payload.scope_label || payload.scopeLabel || `${scopeType}:${scopeId}`).trim();
  const period = ['daily', 'weekly', 'monthly'].includes(payload.period) ? payload.period : 'monthly';
  const limitCents = payload.limit_cents !== undefined ? Math.max(0, Math.round(Number(payload.limit_cents))) : toCents(payload.limitBrl || 0);
  if (limitCents <= 0) throw new Error('Informe um limite de orçamento maior que zero.');
  const now = new Date().toISOString();
  const id = payload.id || uid('bud');
  const exists = db.prepare('SELECT id FROM ai_budgets WHERE id = ?').get(id);
  if (exists) {
    db.prepare(
      `UPDATE ai_budgets SET scope_type=?, scope_id=?, scope_label=?, period=?, limit_cents=?, alert_50=?, alert_80=?, alert_100=?, enforce_block=?, active=?, updated_at=? WHERE id=?`
    ).run(
      scopeType,
      scopeId,
      scopeLabel,
      period,
      limitCents,
      payload.alert_50 === false ? 0 : 1,
      payload.alert_80 === false ? 0 : 1,
      payload.alert_100 === false ? 0 : 1,
      payload.enforce_block ? 1 : 0,
      payload.active === false ? 0 : 1,
      now,
      id
    );
  } else {
    db.prepare(
      `INSERT INTO ai_budgets (id, scope_type, scope_id, scope_label, period, limit_cents, alert_50, alert_80, alert_100, enforce_block, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      id,
      scopeType,
      scopeId,
      scopeLabel,
      period,
      limitCents,
      payload.alert_50 === false ? 0 : 1,
      payload.alert_80 === false ? 0 : 1,
      payload.alert_100 === false ? 0 : 1,
      payload.enforce_block ? 1 : 0,
      now,
      now
    );
  }
  return getBudgetStatuses().find((x) => x.id === id) || null;
}

export function checkAndReserveBudget({ module = 'unknown', provider = '', model = '', agentId = null, agentName = null, projectId = null, estimatedBrlMicro = 0 } = {}) {
  const budgets = db.prepare('SELECT * FROM ai_budgets WHERE active = 1').all();
  const matched = budgets.filter((b) => {
    if (b.scope_type === 'global' || b.scope_type === 'ai') return true;
    if (b.scope_type === 'consult' && module === 'consult') return true;
    if (b.scope_type === 'agent' && (b.scope_id === '*' || b.scope_id === agentId || (agentName && b.scope_id.toLowerCase() === String(agentName).toLowerCase()))) return true;
    if (b.scope_type === 'project' && projectId && (b.scope_id === '*' || b.scope_id === projectId)) return true;
    if (b.scope_type === 'provider' && provider && (b.scope_id === '*' || b.scope_id.toLowerCase() === provider.toLowerCase())) return true;
    if (b.scope_type === 'model' && model && (b.scope_id === '*' || model.toLowerCase().includes(b.scope_id.toLowerCase()))) return true;
    return false;
  });

  const warnings = [];
  const reservationIds = [];
  for (const b of matched) {
    const { totalMicro } = computeBudgetSpentMicro(b);
    const limitMicro = Number(b.limit_cents || 0) * 10_000;
    if (limitMicro <= 0) continue;
    const projected = totalMicro + Math.max(0, Number(estimatedBrlMicro) || 0);
    const pct = Number(((projected / limitMicro) * 100).toFixed(1));
    if (projected > limitMicro && b.enforce_block) {
      // Libera reservas já criadas nesta tentativa
      for (const rid of reservationIds) releaseBudgetReservation(rid);
      return {
        allowed: false,
        blockedBy: { id: b.id, label: b.scope_label, limitBrl: fromCents(b.limit_cents), pct },
        warnings: [`Orçamento "${b.scope_label}" atingiu ${pct}% e possui bloqueio explícito ativo.`],
        reservationIds: [],
      };
    }
    if (pct >= 100) warnings.push(`Orçamento "${b.scope_label}" excedido (${pct}%).`);
    else if (pct >= 80) warnings.push(`Orçamento "${b.scope_label}" em ${pct}%.`);

    if (estimatedBrlMicro > 0) {
      const rid = uid('res');
      const now = new Date();
      const exp = new Date(now.getTime() + 60_000).toISOString();
      db.prepare('INSERT INTO ai_budget_reservations (id, budget_id, reserved_micro, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(
        rid,
        b.id,
        Math.round(estimatedBrlMicro),
        exp,
        now.toISOString()
      );
      reservationIds.push(rid);
    }
  }
  return { allowed: true, blockedBy: null, warnings, reservationIds };
}

export function releaseBudgetReservation(id) {
  if (!id) return;
  try {
    db.prepare('DELETE FROM ai_budget_reservations WHERE id = ?').run(id);
  } catch {}
}

export function recordAiUsage(ev = {}) {
  const executionId = ev.executionId || ev.execution_id || uid('aiexec');
  const existing = db.prepare('SELECT id FROM ai_usage_events WHERE execution_id = ?').get(executionId);
  if (existing) {
    return { ok: true, deduplicated: true, id: existing.id };
  }

  const now = ev.createdAt || ev.created_at || new Date().toISOString();
  const provider = String(ev.provider || 'unknown').toLowerCase();
  const requestedModel = String(ev.requestedModel || ev.requested_model || ev.model || 'unknown');
  const usedModel = String(ev.usedModel || ev.used_model || requestedModel);

  const inputTokens = Math.max(0, Math.round(Number(ev.inputTokens ?? ev.input_tokens ?? 0)));
  const outputTokens = Math.max(0, Math.round(Number(ev.outputTokens ?? ev.output_tokens ?? 0)));
  const cacheReadTokens = Math.max(0, Math.round(Number(ev.cacheReadTokens ?? ev.cache_read_tokens ?? 0)));
  const cacheWriteTokens = Math.max(0, Math.round(Number(ev.cacheWriteTokens ?? ev.cache_write_tokens ?? 0)));
  const reasoningTokens = Math.max(0, Math.round(Number(ev.reasoningTokens ?? ev.reasoning_tokens ?? 0)));
  const embeddingUnits = Math.max(0, Math.round(Number(ev.embeddingUnits ?? ev.embedding_units ?? 0)));

  const cost = calculateAiCost({
    provider,
    model: usedModel,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    embeddingUnits,
    cacheIncludedInInput: ev.cacheIncludedInInput ?? null,
    reasoningIncludedInOutput: ev.reasoningIncludedInOutput ?? true,
    confirmedCostOrig: ev.confirmedCostOrig ?? ev.confirmed_cost_orig ?? null,
    confirmedCurrency: ev.confirmedCurrency ?? ev.confirmed_currency ?? null,
    at: now,
  });

  const ctx = ev.contextBreakdown || (ev.contextParts ? computeContextBreakdown(ev.contextParts) : { isEstimate: true, parts: {} });
  const id = uid('aiu');
  db.prepare(
    `INSERT INTO ai_usage_events
     (id, execution_id, provider, requested_model, used_model, module, feature, agent_id, agent_name, contact_id, conversation_id, project_id, investigation_id, external_call_id,
      input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, embedding_units, calls_count, latency_ms, status, retry_count, error_message,
      cost_status, billing_mode, cost_currency, estimated_cost_orig, confirmed_cost_orig, fx_rate, estimated_cost_brl_micro, confirmed_cost_brl_micro, price_version,
      context_breakdown_json, tools_used_json, rounds_count, external_api_cost_brl_micro, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    executionId,
    provider,
    requestedModel,
    usedModel,
    String(ev.module || 'general'),
    String(ev.feature || 'completion'),
    ev.agentId || ev.agent_id || null,
    ev.agentName || ev.agent_name || null,
    ev.contactId || ev.contact_id || null,
    ev.conversationId || ev.conversation_id || null,
    ev.projectId || ev.project_id || null,
    ev.investigationId || ev.investigation_id || null,
    ev.externalCallId || ev.external_call_id || null,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    embeddingUnits,
    Math.max(1, Math.round(Number(ev.callsCount ?? ev.calls_count ?? 1))),
    Math.max(0, Math.round(Number(ev.latencyMs ?? ev.latency_ms ?? 0))),
    String(ev.status || 'ok'),
    Math.max(0, Math.round(Number(ev.retryCount ?? ev.retry_count ?? 0))),
    String(ev.errorMessage || ev.error_message || '').slice(0, 300),
    cost.costStatus,
    cost.billingMode,
    cost.currency,
    cost.estimatedCostOrig,
    cost.confirmedCostOrig,
    cost.fxRate,
    cost.estimatedCostBrlMicro,
    cost.confirmedCostBrlMicro,
    cost.priceVersion,
    JSON.stringify(ctx),
    JSON.stringify(Array.isArray(ev.toolsUsed) ? ev.toolsUsed.slice(0, 30) : []),
    Math.max(1, Math.round(Number(ev.roundsCount ?? ev.rounds_count ?? 1))),
    toMicroCents(Number(ev.externalApiCostBrl || 0)),
    now
  );

  return {
    ok: true,
    id,
    executionId,
    costStatus: cost.costStatus,
    billingMode: cost.billingMode,
    estimatedCostBrl: microToBrl(cost.estimatedCostBrlMicro),
    confirmedCostBrl: microToBrl(cost.confirmedCostBrlMicro),
    priceVersion: cost.priceVersion,
  };
}

export function detectAiWaste({ days = 30 } = {}) {
  const since = new Date(Date.now() - Math.max(1, Number(days) || 30) * 86400_000).toISOString();
  const rows = db.prepare('SELECT * FROM ai_usage_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1000').all(since);
  const findings = [];

  // 1. Contextos excessivamente grandes (> 8.000 tokens de entrada)
  const huge = rows.filter((r) => Number(r.input_tokens || 0) >= 8000);
  if (huge.length > 0) {
    const costMicro = huge.reduce((s, r) => s + Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0), 0);
    findings.push({
      id: 'waste_huge_context',
      type: 'large_context',
      severity: 'high',
      title: `${huge.length} chamada(s) com contexto acima de 8.000 tokens`,
      evidence: `Pico de ${Math.max(...huge.map((r) => Number(r.input_tokens || 0))).toLocaleString('pt-BR')} tokens de entrada · custo associado R$ ${(microToBrl(costMicro) || 0).toFixed(2)}.`,
      recommendation: 'Resumir histórico de conversa e limitar resultados brutos de ferramentas antes de enviar ao modelo.',
      affectedIds: huge.slice(0, 10).map((r) => r.id),
    });
  }

  // 2. Retries excessivos
  const retried = rows.filter((r) => Number(r.retry_count || 0) >= 2);
  if (retried.length > 0) {
    const totalRetries = retried.reduce((s, r) => s + Number(r.retry_count || 0), 0);
    findings.push({
      id: 'waste_retries',
      type: 'excessive_retries',
      severity: 'medium',
      title: `${totalRetries} retry(s) concentrado(s) em ${retried.length} execução(ões)`,
      evidence: `Módulos afetados: ${[...new Set(retried.map((r) => r.module))].join(', ')}.`,
      recommendation: 'Verificar timeouts, limites de taxa (429) e validação de schema antes de reexecutar chamadas.',
      affectedIds: retried.slice(0, 10).map((r) => r.id),
    });
  }

  // 3. Modelo caro em tarefa simples (ex.: gpt-4o / claude-3-5-sonnet / gemini-2.5-pro em classificação ou resposta curta < 60 tokens saída)
  const expensiveModels = /gpt-4o(?!-mini)|gpt-4\.1(?!-mini)|claude-3-[57]-sonnet|gemini-2\.5-pro|grok-2/i;
  const overkill = rows.filter(
    (r) =>
      expensiveModels.test(r.used_model || '') &&
      (['classification', 'triage', 'connection_test', 'intent'].includes(r.feature) || (Number(r.output_tokens || 0) > 0 && Number(r.output_tokens || 0) <= 60))
  );
  if (overkill.length >= 2) {
    const costMicro = overkill.reduce((s, r) => s + Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0), 0);
    findings.push({
      id: 'waste_overkill_model',
      type: 'expensive_model_simple_task',
      severity: 'medium',
      title: `Modelo de alto custo usado em ${overkill.length} tarefa(s) curta(s)/classificação`,
      evidence: `Modelos: ${[...new Set(overkill.map((r) => r.used_model))].join(', ')} · custo acumulado R$ ${(microToBrl(costMicro) || 0).toFixed(2)}.`,
      recommendation: 'Avaliar com o gestor a troca para um modelo econômico (ex.: gpt-4o-mini, gemini-2.0-flash ou haiku) nessas rotinas — sem alterar automaticamente.',
      affectedIds: overkill.slice(0, 10).map((r) => r.id),
    });
  }

  // 4. Investigações muito caras (Consulta com >= 4 rodadas ou custo > R$ 0,50)
  const invGroups = new Map();
  for (const r of rows) {
    if (!r.investigation_id) continue;
    const g = invGroups.get(r.investigation_id) || { id: r.investigation_id, calls: 0, costMicro: 0, tokens: 0 };
    g.calls += 1;
    g.costMicro += Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0);
    g.tokens += Number(r.input_tokens || 0) + Number(r.output_tokens || 0);
    invGroups.set(r.investigation_id, g);
  }
  const costlyInvs = [...invGroups.values()].filter((g) => g.calls >= 4 || g.costMicro >= 500_000);
  if (costlyInvs.length > 0) {
    findings.push({
      id: 'waste_costly_consult',
      type: 'expensive_investigation',
      severity: 'medium',
      title: `${costlyInvs.length} investigação(ões) da Consulta com alto consumo`,
      evidence: `Maior investigação: ${costlyInvs[0].calls} chamadas · ${costlyInvs[0].tokens.toLocaleString('pt-BR')} tokens · R$ ${(microToBrl(costlyInvs[0].costMicro) || 0).toFixed(2)}.`,
      recommendation: 'Priorizar consultas determinísticas do CRM/Financeiro antes de acionar síntese multi-rodada.',
      affectedIds: costlyInvs.map((g) => g.id),
    });
  }

  // 5. Modelos sem tabela de preço configurada
  const unpriced = rows.filter((r) => r.cost_status === 'unavailable' && r.billing_mode === 'token' && r.status === 'ok');
  if (unpriced.length > 0) {
    findings.push({
      id: 'waste_unpriced',
      type: 'unpriced_model',
      severity: 'info',
      title: `${unpriced.length} chamada(s) com custo indisponível (modelo fora da tabela de preços)`,
      evidence: `Modelos sem tarifa: ${[...new Set(unpriced.map((r) => `${r.provider}/${r.used_model}`))].join(', ')}.`,
      recommendation: 'Cadastrar os valores por 1M tokens na Tabela de Preços de IA para acompanhar o gasto real.',
      affectedIds: unpriced.slice(0, 10).map((r) => r.id),
    });
  }

  // 6. Crescimento anormal semana atual vs semana anterior
  const nowMs = Date.now();
  const cur7 = rows
    .filter((r) => nowMs - new Date(r.created_at).getTime() <= 7 * 86400_000)
    .reduce((s, r) => s + Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0), 0);
  const prev7 = rows
    .filter((r) => {
      const age = nowMs - new Date(r.created_at).getTime();
      return age > 7 * 86400_000 && age <= 14 * 86400_000;
    })
    .reduce((s, r) => s + Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0), 0);
  if (prev7 > 0 && cur7 > prev7 * 1.5) {
    const pct = Math.round(((cur7 - prev7) / prev7) * 100);
    findings.push({
      id: 'waste_spike',
      type: 'consumption_spike',
      severity: 'high',
      title: `Consumo de IA subiu ${pct}% nos últimos 7 dias`,
      evidence: `Últimos 7d: R$ ${(microToBrl(cur7) || 0).toFixed(2)} vs 7d anteriores: R$ ${(microToBrl(prev7) || 0).toFixed(2)}.`,
      recommendation: 'Investigar qual agente, módulo ou rotina gerou o pico na aba Consumo de IA.',
      affectedIds: [],
    });
  }

  return findings;
}

export function getAiUsageAnalytics({ days = 30, provider = null, model = null, module = null, agentId = null, projectId = null } = {}) {
  const win = Math.max(1, Math.min(365, Number(days) || 30));
  const since = new Date(Date.now() - win * 86400_000).toISOString();
  let sql = 'SELECT * FROM ai_usage_events WHERE created_at >= ?';
  const params = [since];
  if (provider) {
    sql += ' AND lower(provider) = lower(?)';
    params.push(provider);
  }
  if (model) {
    sql += ' AND lower(used_model) LIKE lower(?)';
    params.push(`%${model}%`);
  }
  if (module) {
    sql += ' AND lower(module) = lower(?)';
    params.push(module);
  }
  if (agentId) {
    sql += ' AND (agent_id = ? OR lower(agent_name) = lower(?))';
    params.push(agentId, agentId);
  }
  if (projectId) {
    sql += ' AND project_id = ?';
    params.push(projectId);
  }
  sql += ' ORDER BY created_at DESC LIMIT 2000';
  const rows = db.prepare(sql).all(...params).map((r) => ({ ...r }));

  const contactsMap = new Map(db.prepare('SELECT id, name FROM contacts').all().map((c) => [c.id, c.name]));

  let totalCostMicro = 0;
  let estimatedOnlyMicro = 0;
  let confirmedOnlyMicro = 0;
  let unavailableCount = 0;
  let localInfraCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let embeddingUnits = 0;
  let totalCalls = 0;
  let errorCalls = 0;
  let totalRetries = 0;

  const nowMs = Date.now();
  let dailyMicro = 0;
  let weeklyMicro = 0;
  let monthlyMicro = 0;

  const groupAgg = (map, key, label, r, effMicro) => {
    const k = key || 'nao_informado';
    const cur = map.get(k) || { key: k, label: label || k, calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costMicro: 0, unavailableCalls: 0, latencySum: 0 };
    cur.calls += Number(r.calls_count || 1);
    cur.inputTokens += Number(r.input_tokens || 0);
    cur.outputTokens += Number(r.output_tokens || 0);
    cur.cacheReadTokens += Number(r.cache_read_tokens || 0);
    cur.latencySum += Number(r.latency_ms || 0);
    if (effMicro != null) cur.costMicro += effMicro;
    else cur.unavailableCalls += 1;
    map.set(k, cur);
  };

  const byProvider = new Map();
  const byModel = new Map();
  const byModule = new Map();
  const byFeature = new Map();
  const byAgent = new Map();
  const byContact = new Map();
  const byProject = new Map();
  const byDay = new Map();
  const contextPartsTotals = {};
  let contextMeasuredCalls = 0;

  for (const r of rows) {
    const effMicro = r.confirmed_cost_brl_micro != null ? Number(r.confirmed_cost_brl_micro) : r.estimated_cost_brl_micro != null ? Number(r.estimated_cost_brl_micro) : null;
    if (effMicro != null) totalCostMicro += effMicro;
    else unavailableCount += 1;
    if (r.confirmed_cost_brl_micro != null) confirmedOnlyMicro += Number(r.confirmed_cost_brl_micro);
    else if (r.estimated_cost_brl_micro != null) estimatedOnlyMicro += Number(r.estimated_cost_brl_micro);
    if (r.billing_mode === 'local_infra') localInfraCalls += 1;

    inputTokens += Number(r.input_tokens || 0);
    outputTokens += Number(r.output_tokens || 0);
    cacheReadTokens += Number(r.cache_read_tokens || 0);
    cacheWriteTokens += Number(r.cache_write_tokens || 0);
    reasoningTokens += Number(r.reasoning_tokens || 0);
    embeddingUnits += Number(r.embedding_units || 0);
    totalCalls += Number(r.calls_count || 1);
    if (r.status === 'error' || r.status === 'blocked_budget') errorCalls += 1;
    totalRetries += Number(r.retry_count || 0);

    const ageMs = nowMs - new Date(r.created_at).getTime();
    if (effMicro != null) {
      if (ageMs <= 86400_000) dailyMicro += effMicro;
      if (ageMs <= 7 * 86400_000) weeklyMicro += effMicro;
      if (ageMs <= 30 * 86400_000) monthlyMicro += effMicro;
    }

    groupAgg(byProvider, r.provider, r.provider, r, effMicro);
    groupAgg(byModel, `${r.provider}/${r.used_model}`, `${r.used_model} (${r.provider})`, r, effMicro);
    groupAgg(byModule, r.module, r.module, r, effMicro);
    groupAgg(byFeature, `${r.module}:${r.feature}`, `${r.module} · ${r.feature}`, r, effMicro);
    if (r.agent_id || r.agent_name) groupAgg(byAgent, r.agent_id || r.agent_name, r.agent_name || r.agent_id, r, effMicro);
    if (r.contact_id) groupAgg(byContact, r.contact_id, contactsMap.get(r.contact_id) || r.contact_id, r, effMicro);
    if (r.project_id) groupAgg(byProject, r.project_id, r.project_id, r, effMicro);

    const dayKey = String(r.created_at || '').slice(0, 10);
    if (dayKey) groupAgg(byDay, dayKey, dayKey, r, effMicro);

    try {
      const ctx = JSON.parse(r.context_breakdown_json || '{}');
      if (ctx?.parts && Object.keys(ctx.parts).length > 0) {
        contextMeasuredCalls += 1;
        for (const [pk, pv] of Object.entries(ctx.parts)) {
          contextPartsTotals[pk] = (contextPartsTotals[pk] || 0) + Number(pv || 0);
        }
      }
    } catch {}
  }

  const finalize = (map, sortBy = 'costMicro') =>
    [...map.values()]
      .map((x) => ({
        ...x,
        costBrl: Number((microToBrl(x.costMicro) || 0).toFixed(4)),
        avgLatencyMs: x.calls > 0 ? Math.round(x.latencySum / x.calls) : 0,
      }))
      .sort((a, b) => (sortBy === 'key' ? String(a.key).localeCompare(String(b.key)) : b[sortBy] - a[sortBy] || b.calls - a.calls));

  const totalContextTokens = Object.values(contextPartsTotals).reduce((s, v) => s + v, 0);
  const contextBreakdown = {
    isEstimate: true,
    measuredCalls: contextMeasuredCalls,
    totalEstimatedTokens: totalContextTokens,
    parts: Object.entries(contextPartsTotals)
      .map(([part, tokens]) => ({
        part,
        tokens,
        sharePct: totalContextTokens > 0 ? Number(((tokens / totalContextTokens) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.tokens - a.tokens),
  };

  const pricedCalls = rows.length - unavailableCount;
  return {
    windowDays: win,
    summary: {
      totalCostBrl: pricedCalls > 0 ? Number((microToBrl(totalCostMicro) || 0).toFixed(4)) : null,
      estimatedCostBrl: Number((microToBrl(estimatedOnlyMicro) || 0).toFixed(4)),
      confirmedCostBrl: Number((microToBrl(confirmedOnlyMicro) || 0).toFixed(4)),
      dailyCostBrl: Number((microToBrl(dailyMicro) || 0).toFixed(4)),
      weeklyCostBrl: Number((microToBrl(weeklyMicro) || 0).toFixed(4)),
      monthlyCostBrl: Number((microToBrl(monthlyMicro) || 0).toFixed(4)),
      avgCostPerCallBrl: pricedCalls > 0 ? Number(((microToBrl(totalCostMicro) || 0) / pricedCalls).toFixed(5)) : null,
      totalCalls,
      pricedCalls,
      unavailableCount,
      localInfraCalls,
      errorCalls,
      totalRetries,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      embeddingUnits,
      totalTokens: inputTokens + outputTokens,
    },
    byProvider: finalize(byProvider),
    byModel: finalize(byModel),
    byModule: finalize(byModule),
    byFeature: finalize(byFeature),
    byAgent: finalize(byAgent),
    byContact: finalize(byContact).slice(0, 25),
    byProject: finalize(byProject),
    dailySeries: finalize(byDay, 'key'),
    contextBreakdown,
    wasteFindings: detectAiWaste({ days: win }),
    budgets: getBudgetStatuses(),
    recentCalls: rows.slice(0, 60).map((r) => ({
      id: r.id,
      executionId: r.execution_id,
      provider: r.provider,
      requestedModel: r.requested_model,
      usedModel: r.used_model,
      module: r.module,
      feature: r.feature,
      agentId: r.agent_id,
      agentName: r.agent_name,
      contactId: r.contact_id,
      contactName: r.contact_id ? contactsMap.get(r.contact_id) || null : null,
      projectId: r.project_id,
      investigationId: r.investigation_id,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      cacheReadTokens: r.cache_read_tokens,
      reasoningTokens: r.reasoning_tokens,
      latencyMs: r.latency_ms,
      status: r.status,
      retryCount: r.retry_count,
      errorMessage: r.error_message,
      costStatus: r.cost_status,
      billingMode: r.billing_mode,
      costCurrency: r.cost_currency,
      fxRate: r.fx_rate,
      costBrl: microToBrl(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro),
      priceVersion: r.price_version,
      contextBreakdown: (() => {
        try {
          return JSON.parse(r.context_breakdown_json || '{}');
        } catch {
          return {};
        }
      })(),
      createdAt: r.created_at,
    })),
  };
}

export function getConsultationCostAnalysis({ days = 30 } = {}) {
  const win = Math.max(1, Math.min(365, Number(days) || 30));
  const since = new Date(Date.now() - win * 86400_000).toISOString();
  const rows = db
    .prepare("SELECT * FROM ai_usage_events WHERE module = 'consult' AND created_at >= ? ORDER BY created_at DESC LIMIT 500")
    .all(since);

  const byInv = new Map();
  const byFeature = new Map();
  for (const r of rows) {
    const invKey = r.investigation_id || r.id;
    const g = byInv.get(invKey) || {
      investigationId: invKey,
      feature: r.feature,
      calls: 0,
      rounds: 0,
      models: new Set(),
      tools: new Set(),
      inputTokens: 0,
      outputTokens: 0,
      latencyMs: 0,
      costMicro: 0,
      externalApiMicro: 0,
      createdAt: r.created_at,
    };
    g.calls += Number(r.calls_count || 1);
    g.rounds = Math.max(g.rounds, Number(r.rounds_count || 1));
    g.models.add(`${r.provider}/${r.used_model}`);
    try {
      for (const t of JSON.parse(r.tools_used_json || '[]')) g.tools.add(t);
    } catch {}
    g.inputTokens += Number(r.input_tokens || 0);
    g.outputTokens += Number(r.output_tokens || 0);
    g.latencyMs += Number(r.latency_ms || 0);
    g.costMicro += Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0);
    g.externalApiMicro += Number(r.external_api_cost_brl_micro || 0);
    byInv.set(invKey, g);

    const fk = r.feature || 'general';
    const fg = byFeature.get(fk) || { feature: fk, calls: 0, tokens: 0, costMicro: 0 };
    fg.calls += 1;
    fg.tokens += Number(r.input_tokens || 0) + Number(r.output_tokens || 0);
    fg.costMicro += Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0);
    byFeature.set(fk, fg);
  }

  const investigations = [...byInv.values()]
    .map((g) => ({
      investigationId: g.investigationId,
      feature: g.feature,
      calls: g.calls,
      rounds: g.rounds,
      models: [...g.models],
      tools: [...g.tools],
      inputTokens: g.inputTokens,
      outputTokens: g.outputTokens,
      totalTokens: g.inputTokens + g.outputTokens,
      latencyMs: g.latencyMs,
      costBrl: Number((microToBrl(g.costMicro + g.externalApiMicro) || 0).toFixed(4)),
      createdAt: g.createdAt,
    }))
    .sort((a, b) => b.costBrl - a.costBrl || b.totalTokens - a.totalTokens);

  const totalCostMicro = rows.reduce((s, r) => s + Number(r.confirmed_cost_brl_micro ?? r.estimated_cost_brl_micro ?? 0) + Number(r.external_api_cost_brl_micro || 0), 0);
  return {
    windowDays: win,
    investigationsCount: investigations.length,
    totalCalls: rows.length,
    totalTokens: rows.reduce((s, r) => s + Number(r.input_tokens || 0) + Number(r.output_tokens || 0), 0),
    totalCostBrl: Number((microToBrl(totalCostMicro) || 0).toFixed(4)),
    avgCostPerInvestigationBrl: investigations.length > 0 ? Number(((microToBrl(totalCostMicro) || 0) / investigations.length).toFixed(4)) : null,
    byFeature: [...byFeature.values()]
      .map((f) => ({ ...f, costBrl: Number((microToBrl(f.costMicro) || 0).toFixed(4)) }))
      .sort((a, b) => b.costBrl - a.costBrl),
    topInvestigations: investigations.slice(0, 20),
  };
}

/**
 * Rentabilidade dos agentes:
 * - Cruza ai_usage_events + messages + contacts + orders.
 * - NÃO atribui 100% da mesma venda a vários agentes simultaneamente:
 *   divide a receita associada de cada pedido igualmente entre os agentes distintos que atenderam aquele contato (soma = 100%).
 * - Diferencia explicitamente "receita associada" (não reivindica causalidade exclusiva).
 */
export function getAgentProfitability({ days = 30 } = {}) {
  const win = Math.max(1, Math.min(365, Number(days) || 30));
  const since = new Date(Date.now() - win * 86400_000).toISOString();
  const agents = db.prepare('SELECT id, name, role, niche, active FROM agents').all();
  const usageRows = db.prepare('SELECT * FROM ai_usage_events WHERE created_at >= ? AND (agent_id IS NOT NULL OR agent_name IS NOT NULL)').all(since);
  const msgs = db.prepare("SELECT contact_id, agent_name, created_at FROM messages WHERE sender = 'ai' AND agent_name IS NOT NULL AND created_at >= ?").all(since);
  const contacts = db.prepare('SELECT id, name, stage FROM contacts').all();
  const contactMap = new Map(contacts.map((c) => [c.id, c]));
  const orders = db.prepare('SELECT * FROM orders WHERE created_at >= ?').all(since);

  // Mapa de agentes que participaram de cada contato (para rateio justo de receita associada, soma <= 100%)
  const agentsByContact = new Map();
  for (const m of msgs) {
    if (!m.contact_id || !m.agent_name) continue;
    if (!agentsByContact.has(m.contact_id)) agentsByContact.set(m.contact_id, new Set());
    agentsByContact.get(m.contact_id).add(m.agent_name);
  }
  for (const u of usageRows) {
    if (!u.contact_id || !u.agent_name) continue;
    if (!agentsByContact.has(u.contact_id)) agentsByContact.set(u.contact_id, new Set());
    agentsByContact.get(u.contact_id).add(u.agent_name);
  }

  const aggMap = new Map();
  const ensure = (id, name, role = '') => {
    const key = name || id;
    if (!aggMap.has(key)) {
      aggMap.set(key, {
        agentId: id || key,
        agentName: name || id,
        role,
        contactsServed: new Set(),
        qualifiedContacts: new Set(),
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        costMicro: 0,
        unpricedCalls: 0,
        retries: 0,
        associatedOrdersShare: 0,
        associatedRevenueBrl: 0,
        associatedReceivedBrl: 0,
      });
    }
    return aggMap.get(key);
  };

  for (const a of agents) ensure(a.id, a.name, a.role);

  for (const m of msgs) {
    const row = ensure(null, m.agent_name);
    if (m.contact_id) {
      row.contactsServed.add(m.contact_id);
      const ct = contactMap.get(m.contact_id);
      if (ct && ['qualificacao', 'proposta', 'reuniao', 'fechado'].includes(ct.stage)) row.qualifiedContacts.add(m.contact_id);
    }
  }

  for (const u of usageRows) {
    const row = ensure(u.agent_id, u.agent_name || u.agent_id);
    row.calls += Number(u.calls_count || 1);
    row.inputTokens += Number(u.input_tokens || 0);
    row.outputTokens += Number(u.output_tokens || 0);
    row.retries += Number(u.retry_count || 0);
    const eff = u.confirmed_cost_brl_micro ?? u.estimated_cost_brl_micro;
    if (eff != null) row.costMicro += Number(eff);
    else row.unpricedCalls += 1;
    if (u.contact_id) {
      row.contactsServed.add(u.contact_id);
      const ct = contactMap.get(u.contact_id);
      if (ct && ['qualificacao', 'proposta', 'reuniao', 'fechado'].includes(ct.stage)) row.qualifiedContacts.add(u.contact_id);
    }
  }

  // Distribui receita associada dos pedidos sem exceder 100% por pedido
  for (const o of orders) {
    if (!o.contact_id) continue;
    const participants = [...(agentsByContact.get(o.contact_id) || [])];
    if (!participants.length) continue;
    const net = Math.max(0, Number(o.total_amount || 0) - Number(o.refunded_amount || 0));
    const paid = o.payment_status === 'paid' || o.paid_at ? net : 0;
    const weight = 1 / participants.length;
    for (const agName of participants) {
      const row = ensure(null, agName);
      row.associatedOrdersShare += weight;
      row.associatedRevenueBrl += net * weight;
      row.associatedReceivedBrl += paid * weight;
    }
  }

  return [...aggMap.values()]
    .map((r) => {
      const served = r.contactsServed.size;
      const qualified = r.qualifiedContacts.size;
      const costBrl = Number((microToBrl(r.costMicro) || 0).toFixed(4));
      return {
        agentId: r.agentId,
        agentName: r.agentName,
        role: r.role,
        attendances: served,
        qualifiedLeads: qualified,
        calls: r.calls,
        tokens: r.inputTokens + r.outputTokens,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        retries: r.retries,
        unpricedCalls: r.unpricedCalls,
        costBrl,
        avgCostPerAttendanceBrl: served > 0 && costBrl > 0 ? Number((costBrl / served).toFixed(4)) : null,
        costPerQualifiedLeadBrl: qualified > 0 && costBrl > 0 ? Number((costBrl / qualified).toFixed(4)) : null,
        costPerSaleBrl: r.associatedOrdersShare > 0 && costBrl > 0 ? Number((costBrl / r.associatedOrdersShare).toFixed(4)) : null,
        associatedSalesShare: Number(r.associatedOrdersShare.toFixed(2)),
        associatedRevenueBrl: Number(r.associatedRevenueBrl.toFixed(2)),
        associatedReceivedBrl: Number(r.associatedReceivedBrl.toFixed(2)),
        attributionNote: 'Receita associada dividida igualmente entre agentes que atenderam o contato (soma = 100%, não reivindica causalidade exclusiva).',
      };
    })
    .sort((a, b) => b.costBrl - a.costBrl || b.attendances - a.attendances);
}

aoAbrirUnidade(initAiMeteringSchema);
