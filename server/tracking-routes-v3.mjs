/**
 * ZapFlow Rastreamento 3.0 — Rotas HTTP (Admin + Superfície Pública Isolada /t/*)
 */
import crypto from 'node:crypto';
import { getSessionUser } from './auth-security.mjs';
import { db, uid, comUnidade } from './db.mjs';
import {
  ATTRIBUTION_MODELS,
  buildCampaignFinancialMetrics,
  buildCohortAnalysis,
  buildConversionDiscrepancies,
  buildDynamicJourneys,
  resumoDasOrigens,
  buildInvestigableFunnel,
  computeAttribution, dailyCampaignSeries, campaignChanges,
  detectRevenueLeakage,
  enqueueCommercialConversion,
  getTrackingHealth,
  isPaidOrigin,
  linkVisitorToContact,
  normalizeProvider,
  recordTouchpoint,
  resolveCampaignId,
  sanitizePayload,
  simulateBudgetReallocation,
  universalSdkSource,
} from './tracking-v3.mjs';
import { commitReportImport, previewReportImport, revertReportImport, textoDoPdf } from './tracking-importer.mjs';
import { listAdapterStatuses, runProviderTest, triggerProviderSync, transmitConversion } from './tracking-adapters.mjs';

// Rate limit simples em memória para a superfície pública /t/collect
const collectHits = new Map();
const expireCollectHits = setInterval(() => {
  const cutoff = Date.now()-60000;
  for(const [ip,hits] of collectHits) if(hits.at(-1)<cutoff) collectHits.delete(ip);
},60000);
expireCollectHits.unref();
function allowPublicCollect(ip) {
  const now = Date.now();
  const win = collectHits.get(ip) || [];
  const recent = win.filter((t) => now - t < 60000);
  if (recent.length >= 180) return false;
  recent.push(now);
  collectHits.set(ip, recent);
  return true;
}

export function registerTrackingV3Routes(app, { getTrackingConfig } = {}) {
  // ==========================================================================
  // 1. SUPERFÍCIE PÚBLICA ISOLADA (/t/sdk.js e /t/collect) — sem acesso admin!
  // ==========================================================================
  app.get('/t/sdk.js', (req, res) => {
    const key = String(req.query.key || '').trim();
    const site = key ? db.prepare('SELECT * FROM tracking_sites WHERE public_key = ? AND active = 1').get(key) : null;
    const cfg = getTrackingConfig ? getTrackingConfig() : {};
    const base = (cfg.publicBaseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.type('application/javascript').send(
      universalSdkSource({
        publicBaseUrl: base,
        collectPath: comUnidade('/t/collect'),
        siteKey: site?.public_key || key || 'zf_public',
        consentMode: site ? Boolean(site.consent_mode) : true,
      })
    );
  });

  app.post('/t/collect', (req, res) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (!allowPublicCollect(ip)) {
      return res.status(429).json({ ok: false, error: 'Rate limit excedido.' });
    }
    const b = req.body || {};
    const siteKey = String(b.site_key || '').trim();
    const site = siteKey ? db.prepare('SELECT * FROM tracking_sites WHERE public_key = ? AND active = 1').get(siteKey) : null;
    // Evento de teste (botão do painel): só de quem está logado. Origin e Host vêm de quem
    // chama e não provam nada fora do navegador.
    const sandbox = b.is_test === true && Boolean(getSessionUser(req));
    if (!site && !(sandbox && siteKey === 'zf_public')) {
      return res.status(403).json({ ok: false, error: 'Chave pública de site inválida ou inativa.' });
    }

    let signed = false;
    const signature = req.get('x-zapflow-signature');
    if (signature) {
      const timestamp = req.get('x-zapflow-timestamp') || '';
      const secret = process.env.TRACKING_EVENT_SECRET;
      if (!secret || !/^\d{10}$/.test(timestamp) || Math.abs(Date.now()/1000 - Number(timestamp)) > 300 || !/^[0-9a-f]{64}$/i.test(signature) || !b.event_id)
        return res.status(403).json({ok:false,error:'Assinatura ou validade do evento inválida.'});
      const expected = crypto.createHmac('sha256',secret).update(timestamp+'.').update(req.trackingRawBody || Buffer.alloc(0)).digest();
      signed = crypto.timingSafeEqual(expected,Buffer.from(signature,'hex'));
      if (!signed) return res.sendStatus(403);
    }
    if (!sandbox && ((!signed && !site.allowed_origins.split(/[,\s]+/).includes(req.get('origin'))) || (site.consent_mode && b.consent_granted !== true))) {
      return res.status(403).json({ ok: false, error: 'Origem ou consentimento inválido.' });
    }
    const eventName = String(b.event_name || '').trim().slice(0, 64);
    if (!eventName || !/^[a-z0-9_.-]+$/i.test(eventName)) {
      return res.status(400).json({ ok: false, error: 'event_name inválido.' });
    }
    const eventId = `${site?.id || 'sandbox'}:${String(b.event_id || uid('evt')).slice(0, 80)}`;
    const dup = db.prepare('SELECT id FROM tracking_events WHERE event_id = ?').get(eventId);
    if (dup) return res.json({ ok: true, deduplicated: true, id: dup.id });

    const isTest = b.is_test ? 1 : 0;
    const visitorId = b.visitor_id ? `${site?.id || 'sandbox'}:${String(b.visitor_id).slice(0, 80)}` : '';
    const sessionId = String(b.session_id || '').slice(0, 80);
    const utmSource = String(b.utm_source || '').trim().toLowerCase().slice(0, 120);
    const utmMedium = String(b.utm_medium || '').trim().toLowerCase().slice(0, 120);
    const utmCampaign = String(b.utm_campaign || '').trim().slice(0, 160);
    const utmContent = String(b.utm_content || '').trim().slice(0, 160);
    const utmTerm = String(b.utm_term || '').trim().slice(0, 160);
    const gclid = String(b.gclid || '').trim().slice(0, 160);
    const gbraid = String(b.gbraid || '').trim().slice(0, 160);
    const wbraid = String(b.wbraid || '').trim().slice(0, 160);
    const fbclid = String(b.fbclid || '').trim().slice(0, 160);
    const ttclid = String(b.ttclid || '').trim().slice(0, 160);
    const msclkid = String(b.msclkid || '').trim().slice(0, 160);
    const campaignId = resolveCampaignId({
      campaignId: b.campaign_id,
      utmSource,
      utmMedium,
      utmCampaign,
      externalCampaignId: b.external_campaign_id,
    });

    const now = new Date().toISOString();
    let contactId = null;
    if (!isTest && b.identify && typeof b.identify === 'object') {
      const linked = linkVisitorToContact({
        visitorId,
        phone: b.identify.phone,
        email: b.identify.email,
        name: b.identify.name,
        contactId,
        provenance: 'sdk_identify',
        verificado: signed,
      });
      if (linked) contactId = linked.id;
    }

    const id = uid('tevt');
    db.prepare(
      `INSERT INTO tracking_events (id, site_id, event_id, visitor_id, session_id, click_id, campaign_id, external_campaign_id, ad_group_id, ad_id, contact_id, event_name, event_source, is_test, utm_source, utm_medium, utm_campaign, utm_content, utm_term, gclid, gbraid, wbraid, fbclid, ttclid, msclkid, page_url, referrer, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'captured', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      site?.id || null,
      eventId,
      visitorId,
      sessionId,
      String(b.click_id || '').slice(0, 160),
      campaignId,
      String(b.external_campaign_id || '').slice(0, 160),
      String(b.ad_group_id || '').slice(0, 160),
      String(b.ad_id || '').slice(0, 160),
      contactId,
      eventName,
      isTest,
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
      utmTerm,
      gclid,
      gbraid,
      wbraid,
      fbclid,
      ttclid,
      msclkid,
      String(b.page_url || '').slice(0, 500),
      String(b.referrer || '').slice(0, 500),
      JSON.stringify(sanitizePayload(b.payload)),
      now
    );

    if (site && !isTest) {
      db.prepare('UPDATE tracking_sites SET last_event_at = ? WHERE id = ?').run(now, site.id);
    }

    if (!isTest && contactId && (utmSource || gclid || fbclid || ttclid || msclkid)) {
      recordTouchpoint({
        contactId,
        visitorId,
        sessionId,
        campaignId,
        source: utmSource,
        medium: utmMedium,
        campaign: utmCampaign,
        content: utmContent,
        term: utmTerm,
        gclid,
        fbclid,
        ttclid,
        msclkid,
        quality: gclid || fbclid || ttclid || msclkid ? 'confirmed_id' : 'declared',
        provenance: 'sdk_collect',
        occurredAt: now,
      });
    }

    res.json({ ok: true, id, eventId, isTest: Boolean(isTest) });
  });

  // ==========================================================================
  // 2. CAMPANHAS INDEPENDENTES (CRUD + DETALHES + LINKS VINCULADOS)
  // ==========================================================================
  app.get('/api/tracking/v3/campaigns', (req, res) => {
    const model = String(req.query.model || 'last_non_direct');
    const windowDays = Math.min(180, Math.max(1, Number(req.query.windowDays) || 30));
    const provider = req.query.provider ? String(req.query.provider) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const campaigns = buildCampaignFinancialMetrics({ model, windowDays, provider, status });
    res.json({ ok: true, model, windowDays, campaigns });
  });

  app.post('/api/tracking/v3/campaigns', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 160);
    if (!name) return res.status(400).json({ ok: false, error: 'Informe o nome da campanha.' });
    const utmSource = String(b.utm_source || b.provider || 'manual').trim().toLowerCase();
    const utmMedium = String(b.utm_medium || 'cpc').trim().toLowerCase();
    const utmCampaign = String(b.utm_campaign || name).trim();
    const provider = b.provider ? String(b.provider) : normalizeProvider(utmSource, utmMedium);
    const isPaid = b.is_paid !== undefined ? (b.is_paid ? 1 : 0) : isPaidOrigin(utmSource, utmMedium) ? 1 : 0;
    const id = uid('cmp');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO campaigns (id, account_id, provider, external_id, name, objective, status, budget, spend, currency, start_date, end_date, utm_source, utm_medium, utm_campaign, data_source, is_paid, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      b.account_id || null,
      provider,
      String(b.external_id || ''),
      name,
      String(b.objective || 'leads'),
      String(b.status || 'active'),
      Number(b.budget || 0),
      Number(b.spend || 0),
      String(b.currency || 'BRL'),
      String(b.start_date || now.slice(0, 10)),
      String(b.end_date || ''),
      utmSource,
      utmMedium,
      utmCampaign,
      String(b.data_source || 'manual'),
      isPaid,
      now,
      now
    );
    const [campaign] = buildCampaignFinancialMetrics({ campaignId: id });
    res.status(201).json({ ok: true, campaign });
  });

  app.patch('/api/tracking/v3/campaigns/:id', (req, res) => {
    const cur = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(req.params.id);
    if (!cur) return res.status(404).json({ ok: false, error: 'Campanha não encontrada.' });
    const b = req.body || {};
    db.prepare(
      `UPDATE campaigns SET name = ?, provider = ?, objective = ?, status = ?, budget = ?, spend = ?, start_date = ?, end_date = ?, utm_source = ?, utm_medium = ?, utm_campaign = ?, updated_at = ? WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : cur.name,
      b.provider !== undefined ? String(b.provider) : cur.provider,
      b.objective !== undefined ? String(b.objective) : cur.objective,
      b.status !== undefined ? String(b.status) : cur.status,
      b.budget !== undefined ? Number(b.budget) || 0 : cur.budget,
      b.spend !== undefined ? Number(b.spend) || 0 : cur.spend,
      b.start_date !== undefined ? String(b.start_date) : cur.start_date,
      b.end_date !== undefined ? String(b.end_date) : cur.end_date,
      b.utm_source !== undefined ? String(b.utm_source).toLowerCase() : cur.utm_source,
      b.utm_medium !== undefined ? String(b.utm_medium).toLowerCase() : cur.utm_medium,
      b.utm_campaign !== undefined ? String(b.utm_campaign) : cur.utm_campaign,
      new Date().toISOString(),
      cur.id
    );
    const [campaign] = buildCampaignFinancialMetrics({ campaignId: cur.id });
    res.json({ ok: true, campaign });
  });

  app.delete('/api/tracking/v3/campaigns/:id', (req, res) => {
    const cur = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(req.params.id);
    if (!cur) return res.status(404).json({ ok: false, error: 'Campanha não encontrada.' });
    // Preserva links publicados (só desvincula campaign_id) para nunca quebrar URLs públicas!
    db.prepare('UPDATE tracking_links SET campaign_id = NULL WHERE campaign_id = ?').run(cur.id);
    db.prepare('DELETE FROM campaign_dimensions WHERE campaign_id = ?').run(cur.id);
    db.prepare('DELETE FROM campaign_metrics WHERE campaign_id = ?').run(cur.id);
    db.prepare('DELETE FROM campaigns WHERE id = ?').run(cur.id);
    res.json({ ok: true });
  });

  app.get('/api/tracking/v3/campaigns/:id', (req, res) => {
    const model = String(req.query.model || 'last_non_direct');
    const windowDays = Math.min(180, Math.max(1, Number(req.query.windowDays) || 30));
    const [campaign] = buildCampaignFinancialMetrics({ model, windowDays, campaignId: req.params.id });
    if (!campaign) return res.status(404).json({ ok: false, error: 'Campanha não encontrada.' });
    const dimensions = db.prepare('SELECT * FROM campaign_dimensions WHERE campaign_id = ? ORDER BY spend DESC, clicks DESC').all(campaign.id);
    const funnel = buildInvestigableFunnel({ campaignId: campaign.id, model, windowDays });
    const leakages = detectRevenueLeakage({ campaignId: campaign.id });
    const journeys = buildDynamicJourneys({ campaignId: campaign.id, limit: 25 });
    const contacts = campaign.contactIds.length
      ? db.prepare(`SELECT id, name, phone, stage, deal_value, created_at FROM contacts WHERE id IN (${campaign.contactIds.map(() => '?').join(',')})`).all(...campaign.contactIds)
      : [];
    const daily = dailyCampaignSeries(campaign.id,windowDays);
    res.json({ ok: true, campaign, daily, changes:campaignChanges(dailyCampaignSeries(campaign.id,14)), dimensions, funnel, leakages, journeys, contacts });
  });

  // ==========================================================================
  // 3. VISÃO 3.0 COMPLETA, FUNIL, ATRIBUIÇÃO, VAZAMENTOS, COORTES, SIMULADOR
  // ==========================================================================
  app.get('/api/tracking/v3/overview', (req, res) => {
    const model = String(req.query.model || 'last_non_direct');
    const windowDays = Math.min(180, Math.max(1, Number(req.query.windowDays) || 30));
    const campaigns = buildCampaignFinancialMetrics({ model, windowDays });
    const paidCampaigns = campaigns.filter((c) => c.is_paid);
    const attribution = computeAttribution({ model, windowDays });
    const funnel = buildInvestigableFunnel({ model, windowDays });
    const leakages = detectRevenueLeakage({});
    const cohorts = buildCohortAnalysis();
    const discrepancies = buildConversionDiscrepancies({ model, windowDays });
    const health = getTrackingHealth();
    const journeys = buildDynamicJourneys({ limit: 40 });
    const originSummary = resumoDasOrigens();
    const adapters = listAdapterStatuses();
    const imports = db.prepare('SELECT * FROM report_imports ORDER BY created_at DESC LIMIT 20').all();
    const reconciliations = db.prepare("SELECT * FROM reconciliation_queue WHERE status = 'open' ORDER BY created_at DESC LIMIT 30").all();
    const conversionQueue = db.prepare('SELECT * FROM conversion_queue ORDER BY created_at DESC LIMIT 40').all();

    const comparable = paidCampaigns.filter(c=>c.currency==='BRL');
    const totalSpend = comparable.reduce((s, c) => s + c.financial.spend, 0);
    const totalPaidLeads = new Set(paidCampaigns.flatMap(c=>c.contactIds)).size;
    const comparableLeads = new Set(comparable.flatMap(c=>c.contactIds)).size;
    const comparableSales = comparable.reduce((s,c)=>s+c.observedMetrics.sales,0);
    const comparableRevenue = comparable.reduce((s,c)=>s+c.observedMetrics.netRevenue,0);
    const totalSales = paidCampaigns.reduce((s, c) => s + c.observedMetrics.sales, 0);
    const totalNetRev = paidCampaigns.reduce((s, c) => s + c.observedMetrics.netRevenue, 0);
    const totalReceivedRev = paidCampaigns.reduce((s, c) => s + c.observedMetrics.receivedRevenue, 0);

    res.json({
      ok: true,
      model,
      mappingTemplates: db.prepare('SELECT * FROM import_templates ORDER BY created_at DESC').all(),
      accounts: db.prepare('SELECT id,name,provider,status,external_account_id FROM ad_accounts ORDER BY name').all(),
      changes: campaignChanges(dailyCampaignSeries(null,14)),
      availableModels: ATTRIBUTION_MODELS,
      windowDays,
      summary: {
        spend: comparable.length ? Number(totalSpend.toFixed(2)) : null,
        paidLeads: totalPaidLeads,
        sales: Number(totalSales.toFixed(2)),
        attributedRevenue: Number(totalNetRev.toFixed(2)),
        receivedRevenue: Number(totalReceivedRev.toFixed(2)),
        unattributedRevenue: attribution.totals.unattributedRevenue,
        cpa: comparableSales > 0 && totalSpend > 0 ? Number((totalSpend / comparableSales).toFixed(2)) : null,
        cpl: comparableLeads > 0 && totalSpend > 0 ? Number((totalSpend / comparableLeads).toFixed(2)) : null,
        roas: totalSpend > 0 ? Number((comparableRevenue / totalSpend).toFixed(2)) : null,
      },
      campaigns,
      attribution,
      funnel,
      leakages,
      cohorts,
      discrepancies,
      health,
      journeys,
      originSummary,
      adapters,
      imports,
      reconciliations,
      conversionQueue,
      eligibleOrders: db.prepare(`SELECT o.id,o.item_name,o.customer_name,o.contact_id FROM orders o
        WHERE EXISTS (SELECT 1 FROM contact_touchpoints t WHERE t.contact_id=o.contact_id AND t.gclid!='' AND t.occurred_at<=o.created_at)
        ORDER BY o.created_at DESC LIMIT 100`).all(),
    });
  });

  app.get('/api/tracking/v3/attribution/compare', (req, res) => {
    const windowDays = Math.min(180, Math.max(1, Number(req.query.windowDays) || 30));
    const models = ['first_touch', 'last_paid', 'last_non_direct', 'linear', 'time_decay', 'assisted'];
    const comparison = {};
    for (const m of models) {
      comparison[m] = computeAttribution({ model: m, windowDays });
    }
    res.json({ ok: true, windowDays, comparison });
  });

  app.post('/api/tracking/v3/budget/simulate', (req, res) => {
    const b = req.body || {};
    const out = simulateBudgetReallocation({
      totalBudget: b.totalBudget !== undefined ? Number(b.totalBudget) : null,
      model: String(b.model || 'last_non_direct'),
      windowDays: Number(b.windowDays) || 30,
    });
    res.json(out);
  });

  // ==========================================================================
  // 4. IMPORTADOR UNIVERSAL DE RELATÓRIOS (CSV / XLSX / PDF)
  // ==========================================================================
  // PDF: o texto é lido antes, sem parar o servidor (era síncrono, até 30 s).
  const textoSePdf = async (b) =>
    String(b.filename || '').toLowerCase().endsWith('.pdf') && b.contentBase64 && String(b.contentBase64).length <= 14 * 1024 * 1024
      ? await textoDoPdf(Buffer.from(String(b.contentBase64), 'base64'))
      : '';

  app.post('/api/tracking/v3/imports/preview', async (req, res) => {
    try {
      const b = req.body || {};
      const pdfText = await textoSePdf(b);
      const out = previewReportImport({
        pdfText,
        filename: b.filename || 'relatorio.csv',
        contentBase64: b.contentBase64 || '',
        rawText: b.rawText || '',
        overrideMapping: b.mapping || null,
        platformOverride: b.platform || null,
      });
      res.json({ ...out, allValidRecords: undefined });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Falha ao analisar relatório.' });
    }
  });

  app.post('/api/tracking/v3/imports/commit', async (req, res) => {
    try {
      const b = req.body || {};
      const pdfText = await textoSePdf(b);
      const out = commitReportImport({
        pdfText,
        filename: b.filename || 'relatorio.csv',
        contentBase64: b.contentBase64 || '',
        rawText: b.rawText || '',
        overrideMapping: b.mapping || null,
        platformOverride: b.platform || null,
        reviewedPdf: b.reviewedPdf === true,
        allowDuplicateFile: Boolean(b.allowDuplicateFile),
      });
      res.status(201).json(out);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Falha ao importar relatório.' });
    }
  });

  app.post('/api/tracking/v3/imports/:id/revert', (req, res) => {
    try {
      res.json(revertReportImport(req.params.id));
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Falha ao desfazer importação.' });
    }
  });

  app.get('/api/tracking/v3/import-templates', (_req, res) => {
    res.json({ ok: true, templates: db.prepare('SELECT * FROM import_templates ORDER BY created_at DESC').all() });
  });

  app.post('/api/tracking/v3/import-templates', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'Informe um nome para o modelo.' });
    const id = uid('imptpl');
    db.prepare('INSERT INTO import_templates (id, name, platform, mapping_json, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      name,
      String(b.platform || 'other'),
      JSON.stringify(b.mapping || {}),
      new Date().toISOString()
    );
    res.status(201).json({ ok: true, id });
  });

  // ==========================================================================
  // 5. SITES, DIAGNÓSTICO, TESTE ISOLADO & ADAPTADORES DE MÍDIA PAGA
  // ==========================================================================
  app.post('/api/tracking/v3/sites', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const domain = String(b.domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (!name || !domain) return res.status(400).json({ ok: false, error: 'Informe nome e domínio do site.' });
    const id = uid('site');
    const publicKey = 'zfpk_' + crypto.randomBytes(12).toString('hex');
    db.prepare(
      `INSERT INTO tracking_sites (id, name, domain, public_key, allowed_origins, consent_mode, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(id, name, domain, publicKey, String(b.allowed_origins || `https://${domain}`), b.consent_mode === false ? 0 : 1, new Date().toISOString());
    res.status(201).json({ ok: true, site: db.prepare('SELECT * FROM tracking_sites WHERE id = ?').get(id) });
  });

  app.delete('/api/tracking/v3/sites/:id', (req, res) => {
    db.prepare('DELETE FROM tracking_sites WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/tracking/v3/events/recent', (req, res) => {
    const includeTest = req.query.includeTest === '1';
    const rows = includeTest
      ? db.prepare('SELECT * FROM tracking_events ORDER BY created_at DESC LIMIT 40').all()
      : db.prepare('SELECT * FROM tracking_events WHERE is_test = 0 ORDER BY created_at DESC LIMIT 40').all();
    res.json({ ok: true, events: rows });
  });

  app.post('/api/tracking/v3/adapters/:provider/test', async (req, res) => {
    try {
      res.json(await runProviderTest(req.params.provider));
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Erro ao testar conexão.' });
    }
  });

  app.post('/api/tracking/v3/adapters/:provider/sync', async (req, res) => {
    try {
      const b = req.body || {};
      res.json(
        await triggerProviderSync({
          provider: req.params.provider,
          mode: b.mode || 'incremental',
          periodStart: b.periodStart || '',
          periodEnd: b.periodEnd || '',
        })
      );
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Erro na sincronização.' });
    }
  });

  // ==========================================================================
  // 6. CONVERSION FEEDBACK LOOP (FILA, ENFILEIRAMENTO E RECONCILIAÇÃO)
  // ==========================================================================
  app.post('/api/tracking/v3/conversions/:id/transmit', async (req,res) => {
    if(req.body?.confirmed !== true) return res.status(400).json({error:'Confirme o envio desta conversão.'});
    try {res.json(await transmitConversion(req.params.id));}
    catch(error) {res.status(400).json({ok:false,error:error.message});}
  });
  app.post('/api/tracking/v3/conversions/enqueue', (req, res) => {
    const b = req.body || {};
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(String(b.orderId || ''));
    const account = db.prepare("SELECT * FROM ad_accounts WHERE id=? AND provider='google_ads' AND status='connected'").get(String(b.accountId || ''));
    const eventName = b.eventName || 'sale_confirmed';
    if (!order?.contact_id || (!account && b.accountId !== 'csv') || !['sale_confirmed','payment_confirmed'].includes(eventName))
      return res.status(400).json({error:'Selecione um pedido com contato e uma conta Google Ads verificada.'});
    if (eventName === 'payment_confirmed' && !order.paid_at)
      return res.status(400).json({error:'O pedido ainda não possui confirmação de pagamento com data.'});
    const out = enqueueCommercialConversion({provider:'google_ads',accountId:account?.id || null,eventName,contactId:order.contact_id,
      orderId:order.id,value:Math.max(0,order.total_amount-order.refunded_amount),currency:'BRL',
      eventTime:eventName === 'payment_confirmed' ? order.paid_at : order.created_at,consentGranted:b.consentGranted===true});
    res.status(out.ok ? 200 : 400).json(out);
  });

  app.post('/api/tracking/v3/reconciliation/:id/resolve', (req, res) => {
    const cur = db.prepare('SELECT * FROM reconciliation_queue WHERE id = ?').get(req.params.id);
    if (!cur) return res.status(404).json({ ok: false, error: 'Item não encontrado.' });
    const b = req.body || {};
    const status = b.action === 'dismiss' ? 'dismissed' : 'resolved';
    if (status === 'resolved' && cur.contact_id && (b.campaignId || cur.candidate_campaign_id)) {
      const camp = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(b.campaignId || cur.candidate_campaign_id);
      if (camp) {
        recordTouchpoint({
          contactId: cur.contact_id,
          campaignId: camp.id,
          source: camp.utm_source || camp.provider,
          medium: camp.utm_medium || 'cpc',
          campaign: camp.utm_campaign || camp.name,
          quality: 'manual',
          provenance: 'reconciliation_queue',
        });
      }
    }
    db.prepare('UPDATE reconciliation_queue SET status = ?, resolved_at = ? WHERE id = ?').run(status, new Date().toISOString(), cur.id);
    res.json({ ok: true, status });
  });

  // Atribuição manual de origem diretamente a partir de uma pasta de origem ou do funil
  app.post('/api/tracking/v3/contacts/:id/origin', (req, res) => {
    const contact = db.prepare('SELECT id, origin_source FROM contacts WHERE id = ?').get(req.params.id);
    if (!contact) return res.status(404).json({ ok: false, error: 'Contato não encontrado.' });
    const b = req.body || {};
    const source = String(b.source || '').trim().toLowerCase().slice(0, 80);
    const medium = String(b.medium || (isPaidOrigin(source, '') ? 'cpc' : 'organic')).trim().toLowerCase().slice(0, 60);
    const campaign = String(b.campaign || '').trim().slice(0, 140);
    const campaignId = b.campaignId ? String(b.campaignId) : resolveCampaignId({ utmSource: source, utmMedium: medium, utmCampaign: campaign });
    if (!source && !campaignId) return res.status(400).json({ ok: false, error: 'Informe uma origem ou campanha.' });
    const now = new Date().toISOString();
    recordTouchpoint({
      contactId: contact.id,
      campaignId: campaignId || null,
      source: source || 'manual',
      medium,
      campaign,
      quality: 'manual',
      provenance: 'manual',
      occurredAt: now,
    });
    if (!contact.origin_source) {
      db.prepare('UPDATE contacts SET origin_source = ?, origin_medium = ?, origin_campaign = ?, origin_at = ? WHERE id = ?').run(
        source || 'manual',
        medium,
        campaign,
        now,
        contact.id
      );
    }
    res.json({ ok: true, contactId: contact.id, source: source || 'manual', campaignId: campaignId || null });
  });
}
