// Rastreamento de origem (UTM / gclid / fbclid) + Base de clientes
// Fluxo: anúncio/site -> /r/:slug (registra clique + gera código ZFxxxxx) -> wa.me com o código
// -> primeira mensagem do cliente contém o código -> lead atribuído à campanha (first-touch).
import crypto from 'node:crypto';
import { db, getSetting, setSetting, uid, localDate, inicioDoDiaLocal } from './db.mjs';

const somarDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
import { recordTouchpoint } from './tracking-v3.mjs';
import { geocodificarPendentes } from './mapa.mjs';
import { registerTrackingV3Routes } from './tracking-routes-v3.mjs';
import { celulaCsv } from './csv.mjs';

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REF_RE = /\bZF([A-HJ-NP-Z2-9]{5})\b/i;

function newRef() {
  for (let i = 0; i < 8; i++) {
    const bytes = crypto.randomBytes(5);
    let code = 'ZF';
    for (const b of bytes) code += REF_ALPHABET[b % REF_ALPHABET.length];
    if (!db.prepare('SELECT 1 FROM tracking_clicks WHERE ref = ?').get(code)) return code;
  }
  return 'ZF' + crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 5);
}

function slugify(text) {
  return String(text || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'link';
}

export function getTrackingConfig() {
  return {
    publicBaseUrl: '',
    waNumber: '',
    defaultMessage: 'Olá! Quero saber mais.',
    ...getSetting('tracking_config', {}),
  };
}

/** Canal legível a partir de source/medium/click ids. */
export function channelOf({ source = '', medium = '', gclid = '', fbclid = '' } = {}) {
  const s = String(source).toLowerCase();
  const m = String(medium).toLowerCase();
  const paid = /cpc|ppc|paid|ads|pago|cpm|display/.test(m);
  if (gclid || (s.includes('google') && paid)) return 'google_ads';
  if (s.includes('google')) return 'google_organic';
  if (fbclid || ((s.includes('facebook') || s.includes('meta') || s.includes('instagram') || s === 'fb' || s === 'ig') && paid)) return 'meta_ads';
  if (s.includes('instagram') || s === 'ig') return 'instagram';
  if (s.includes('facebook') || s === 'fb') return 'facebook';
  if (s.includes('tiktok')) return 'tiktok';
  if (s.includes('youtube')) return 'youtube';
  if (/indica|referral|parceir/.test(s) || m === 'referral') return 'referral';
  if (s.includes('email') || m === 'email') return 'email';
  if (s === 'site' || s.includes('site') || m === 'site') return 'site';
  if (s) return 'other';
  return 'direct';
}

/** Liga um código ZFxxxxx encontrado na mensagem ao contato (first-touch). */
export function attributeFromText(contactId, text) {
  const match = String(text || '').match(REF_RE);
  if (!match) return null;
  const ref = ('ZF' + match[1]).toUpperCase();
  const click = db.prepare('SELECT * FROM tracking_clicks WHERE ref = ?').get(ref);
  if (!click || (click.contact_id && click.contact_id !== contactId)) return null;
  const now = new Date().toISOString();
  if (!click.contact_id) {
    db.prepare('UPDATE tracking_clicks SET contact_id = ?, attributed_at = ? WHERE id = ?').run(contactId, now, click.id);
  }
  const contact = db.prepare('SELECT origin_source, origin_ref FROM contacts WHERE id = ?').get(contactId);
  if (contact && !contact.origin_ref && !contact.origin_source) {
    db.prepare(
      `UPDATE contacts SET origin_source = ?, origin_medium = ?, origin_campaign = ?, origin_content = ?, origin_term = ?,
       origin_gclid = ?, origin_ref = ?, origin_at = ? WHERE id = ?`
    ).run(click.source, click.medium, click.campaign, click.content, click.term, click.gclid || click.fbclid, ref, click.created_at, contactId);
  }
  // Rastreamento 3.0: preserva múltiplos touchpoints sem sobrescrever primeira origem
  recordTouchpoint({
    contactId,
    clickId: click.id,
    campaignId: click.campaign_id || null,
    source: click.source,
    medium: click.medium,
    campaign: click.campaign,
    content: click.content,
    term: click.term,
    clickToken: ref,
    gclid: click.gclid,
    fbclid: click.fbclid,
    ttclid: click.ttclid || '',
    msclkid: click.msclkid || '',
    quality: 'confirmed_id',
    provenance: 'whatsapp_ref',
    occurredAt: click.created_at,
  });
  return ref;
}

function contactRevenue(contact, ordersByContact) {
  const list = ordersByContact.get(contact.id) || [];
  const fromOrders = list.reduce((s, o) => s + (Number(o.total_amount) || 0), 0);
  if (fromOrders > 0) return fromOrders;
  return contact.stage === 'fechado' ? Number(contact.deal_value) || 0 : 0;
}

function isWon(contact, ordersByContact) {
  return contact.stage === 'fechado' || (ordersByContact.get(contact.id) || []).length > 0;
}

function buildOverview(days) {
  // Dias no fuso da operação (os horários são gravados em UTC): de days-1 dias atrás até hoje.
  const hoje = localDate();
  const diaInicial = somarDias(hoje, -(days - 1));
  const sinceIso = inicioDoDiaLocal(diaInicial);
  const diaDe = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : localDate(v));

  const links = db.prepare('SELECT * FROM tracking_links ORDER BY created_at DESC').all().map((r) => ({ ...r }));
  const clicks = db.prepare('SELECT * FROM tracking_clicks WHERE created_at >= ? ORDER BY created_at ASC').all(sinceIso).map((r) => ({ ...r }));
  const allClicks = db.prepare('SELECT link_id, contact_id FROM tracking_clicks').all().map((r) => ({ ...r }));
  const contacts = db.prepare('SELECT * FROM contacts').all().map((r) => ({ ...r }));
  // Pedido cancelado não é venda: não entra em receita nem conta o lead como ganho.
  const orders = db.prepare("SELECT * FROM orders WHERE op_stage != 'cancelado'").all().map((r) => ({ ...r }));
  const ordersByContact = new Map();
  for (const o of orders) {
    if (!o.contact_id) continue;
    if (!ordersByContact.has(o.contact_id)) ordersByContact.set(o.contact_id, []);
    ordersByContact.get(o.contact_id).push(o);
  }
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  // Série diária: cliques x leads (leads = contatos atribuídos pela data do clique de origem)
  const series = [];
  for (let i = 0; i < days; i++) {
    series.push({ date: somarDias(diaInicial, i), clicks: 0, leads: 0, sales: 0 });
  }
  const idx = new Map(series.map((p, i) => [p.date, i]));
  for (const c of clicks) {
    const k = diaDe(c.created_at);
    if (idx.has(k)) series[idx.get(k)].clicks++;
  }
  const attributed = contacts.filter((c) => c.origin_source || c.origin_ref);
  for (const c of attributed) {
    const k = diaDe(c.origin_at || c.created_at);
    if (idx.has(k)) {
      series[idx.get(k)].leads++;
      if (isWon(c, ordersByContact)) series[idx.get(k)].sales++;
    }
  }

  // Canais
  const channelMap = new Map();
  const bump = (key, field, val = 1) => {
    if (!channelMap.has(key)) channelMap.set(key, { channel: key, clicks: 0, leads: 0, sales: 0, revenue: 0 });
    channelMap.get(key)[field] += val;
  };
  for (const c of clicks) bump(channelOf(c), 'clicks');
  for (const c of contacts) {
    const ch = channelOf({ source: c.origin_source, medium: c.origin_medium, gclid: c.origin_gclid });
    bump(ch, 'leads');
    if (isWon(c, ordersByContact)) {
      bump(ch, 'sales');
      bump(ch, 'revenue', contactRevenue(c, ordersByContact));
    }
  }
  const channels = [...channelMap.values()].sort((a, b) => b.leads - a.leads || b.clicks - a.clicks);

  // Campanhas (agrupadas por source+medium+campaign)
  const campMap = new Map();
  const campKey = (s, m, c) => `${(s || '').toLowerCase()}|${(m || '').toLowerCase()}|${(c || '').toLowerCase()}`;
  const ensureCamp = (s, m, c) => {
    const k = campKey(s, m, c);
    if (!campMap.has(k)) campMap.set(k, { key: k, source: s || '', medium: m || '', campaign: c || '', channel: channelOf({ source: s, medium: m }), clicks: 0, leads: 0, sales: 0, revenue: 0, investment: 0, linkIds: [] });
    return campMap.get(k);
  };
  for (const l of links) {
    const camp = ensureCamp(l.source, l.medium, l.campaign);
    camp.investment += Number(l.investment) || 0;
    camp.linkIds.push(l.id);
  }
  for (const c of clicks) ensureCamp(c.source, c.medium, c.campaign).clicks++;
  for (const c of attributed) {
    const camp = ensureCamp(c.origin_source, c.origin_medium, c.origin_campaign);
    camp.leads++;
    if (isWon(c, ordersByContact)) {
      camp.sales++;
      camp.revenue += contactRevenue(c, ordersByContact);
    }
  }
  const campaigns = [...campMap.values()]
    .filter((c) => c.campaign || c.source)
    .sort((a, b) => b.revenue - a.revenue || b.leads - a.leads || b.clicks - a.clicks);

  // Links com métricas acumuladas
  const linkStats = links.map((l) => {
    const own = allClicks.filter((c) => c.link_id === l.id);
    const leadIds = new Set(own.map((c) => c.contact_id).filter(Boolean));
    let sales = 0;
    let revenue = 0;
    for (const id of leadIds) {
      const ct = contactById.get(id);
      if (ct && isWon(ct, ordersByContact)) {
        sales++;
        revenue += contactRevenue(ct, ordersByContact);
      }
    }
    return { ...l, channel: channelOf(l), clicks: own.length, leads: leadIds.size, sales, revenue };
  });

  // Jornadas (leads atribuídos mais recentes)
  const journeys = attributed
    .map((c) => {
      const firstMsg = db.prepare("SELECT created_at, body FROM messages WHERE contact_id = ? AND sender = 'client' ORDER BY created_at ASC LIMIT 1").get(c.id);
      const ords = (ordersByContact.get(c.id) || []).slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      return {
        contactId: c.id,
        name: c.name,
        phone: c.phone,
        stage: c.stage,
        channel: channelOf({ source: c.origin_source, medium: c.origin_medium, gclid: c.origin_gclid }),
        source: c.origin_source,
        medium: c.origin_medium,
        campaign: c.origin_campaign,
        content: c.origin_content,
        term: c.origin_term,
        ref: c.origin_ref,
        hasClickId: Boolean(c.origin_gclid),
        clickAt: c.origin_at || null,
        firstMessageAt: firstMsg ? { ...firstMsg }.created_at : null,
        firstOrderAt: ords[0]?.created_at || null,
        won: isWon(c, ordersByContact),
        revenue: contactRevenue(c, ordersByContact),
      };
    })
    .sort((a, b) => String(b.clickAt || '').localeCompare(String(a.clickAt || '')));

  const totals = {
    clicks: clicks.length,
    leads: attributed.filter((c) => String(c.origin_at || c.created_at) >= sinceIso).length,
    sales: attributed.filter((c) => String(c.origin_at || c.created_at) >= sinceIso && isWon(c, ordersByContact)).length,
    revenue: attributed
      .filter((c) => String(c.origin_at || c.created_at) >= sinceIso)
      .reduce((s, c) => s + (isWon(c, ordersByContact) ? contactRevenue(c, ordersByContact) : 0), 0),
    investment: links.reduce((s, l) => s + (Number(l.investment) || 0), 0),
    unattributed: contacts.filter((c) => !c.origin_source && !c.origin_ref).length,
    contacts: contacts.length,
    withClickId: attributed.filter((c) => c.origin_gclid).length,
  };

  return { days, since: sinceIso, totals, series, channels, campaigns, links: linkStats, journeys, config: getTrackingConfig() };
}

function snippetSource(base) {
  return `/*! ZapFlow · rastreamento de origem para botões de WhatsApp */
(function(){
  var BASE=${JSON.stringify(base)};var K="zf_origem";
  var KEYS=["utm_source","utm_medium","utm_campaign","utm_content","utm_term","gclid","fbclid","gbraid","wbraid"];
  var q=new URLSearchParams(location.search),s={},hit=false;
  try{s=JSON.parse(localStorage.getItem(K)||"{}")}catch(e){}
  KEYS.forEach(function(k){var v=q.get(k);if(v){if(!hit){s={}}s[k]=v;hit=true}});
  if(!hit&&!s.utm_source&&document.referrer&&document.referrer.indexOf(location.host)<0){
    var r=document.referrer;
    if(/google\\./.test(r)){s={utm_source:"google",utm_medium:"organic"}}
    else if(/instagram\\./.test(r)){s={utm_source:"instagram",utm_medium:"social"}}
    else if(/facebook\\.|fb\\./.test(r)){s={utm_source:"facebook",utm_medium:"social"}}
    else{s={utm_source:"referral",utm_medium:"referral"}}
    hit=true;
  }
  if(hit){s.landing=location.href.split("#")[0];s.referrer=document.referrer||"";try{localStorage.setItem(K,JSON.stringify(s))}catch(e){}}
  function url(){var p=new URLSearchParams();for(var k in s){if(s[k])p.set(k,s[k])}if(!s.landing)p.set("landing",location.href.split("#")[0]);return BASE+"/r/site?"+p.toString()}
  function patch(){var u=url();document.querySelectorAll('a[href*="wa.me"],a[href*="api.whatsapp.com"],a[href^="whatsapp:"],a[data-zapflow]').forEach(function(a){if(a.href!==u)a.href=u})}
  if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",patch)}else{patch()}
  new MutationObserver(function(){patch()}).observe(document.documentElement,{childList:true,subtree:true});
})();`;
}

const csvCell = (v) => celulaCsv(v, ',');

function googleAdsTime(iso) {
  // Formato aceito pelo Google Ads: yyyy-MM-dd HH:mm:ss (fuso declarado no cabeçalho)
  const d = new Date(new Date(iso).getTime() - 3 * 3600000);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function registerTrackingRoutes(app, { getConnectedNumber } = {}) {
  // Registra rotas de Rastreamento 3.0 (Campanhas, Importação, SDK, Atribuição, Vazamentos, Adaptadores)
  registerTrackingV3Routes(app, { getTrackingConfig });

  // --- Redirecionador público ---
  app.get('/r/:slug', (req, res) => {
    const cfg = getTrackingConfig();
    const slug = String(req.params.slug || '').toLowerCase();
    const link = db.prepare('SELECT * FROM tracking_links WHERE slug = ? AND active = 1').get(slug);
    if (!link && slug !== 'site') return res.status(404).type('html').send('<p style="font-family:sans-serif">Link não encontrado.</p>');
    const q = req.query || {};
    const pick = (k, fallback = '') => String(q[k] ?? fallback ?? '').slice(0, 200);
    const ref = newRef();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO tracking_clicks (id, link_id, ref, source, medium, campaign, content, term, gclid, fbclid, referrer, landing, user_agent, campaign_id, ttclid, msclkid, gbraid, wbraid, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid('clk'),
      link?.id || null,
      ref,
      pick('utm_source', link?.source || 'site'),
      pick('utm_medium', link?.medium || ''),
      pick('utm_campaign', link?.campaign || ''),
      pick('utm_content', link?.content || ''),
      pick('utm_term', link?.term || ''),
      pick('gclid'),
      pick('fbclid'),
      pick('referrer', req.get('referer') || ''),
      pick('landing'),
      String(req.get('user-agent') || '').slice(0, 240),
      link?.campaign_id || null,pick('ttclid'),pick('msclkid'),pick('gbraid'),pick('wbraid'),now
    );
    const number = String(cfg.waNumber || getConnectedNumber?.() || '').replace(/\D/g, '');
    if (!number) {
      return res.status(503).type('html').send('<p style="font-family:sans-serif">WhatsApp de destino não configurado no ZapFlow.</p>');
    }
    const message = `${(link?.message || cfg.defaultMessage || 'Olá!').trim()} (cód. ${ref})`;
    res.redirect(302, `https://wa.me/${number}?text=${encodeURIComponent(message)}`);
  });

  app.get('/api/tracking/snippet.js', (req, res) => {
    const cfg = getTrackingConfig();
    const base = (cfg.publicBaseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    res.type('application/javascript').send(snippetSource(base));
  });

  app.get('/api/tracking/overview', (req, res) => {
    const days = Math.min(180, Math.max(7, Number(req.query.days) || 30));
    res.json(buildOverview(days));
  });

  app.post('/api/tracking/config', (req, res) => {
    const cur = getTrackingConfig();
    const { publicBaseUrl, waNumber, defaultMessage } = req.body || {};
    const next = {
      publicBaseUrl: publicBaseUrl !== undefined ? String(publicBaseUrl).trim().replace(/\/+$/, '') : cur.publicBaseUrl,
      waNumber: waNumber !== undefined ? String(waNumber).replace(/\D/g, '') : cur.waNumber,
      defaultMessage: defaultMessage !== undefined ? String(defaultMessage).trim() : cur.defaultMessage,
    };
    if (next.publicBaseUrl && next.publicBaseUrl !== cur.publicBaseUrl) {
      try {
        const url = new URL(next.publicBaseUrl);
        if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw Error();
        next.publicBaseUrl = url.origin;
      } catch { return res.status(400).json({error:'Use um endereço HTTPS sem caminho ou credenciais.'}); }
    }
    setSetting('tracking_config', next);
    res.json(next);
  });

  app.post('/api/tracking/links', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Dê um nome ao link.' });
    let slug = slugify(b.slug || name);
    if (slug === 'site') slug = 'site-1';
    let n = 1;
    const base = slug;
    while (db.prepare('SELECT 1 FROM tracking_links WHERE slug = ?').get(slug)) slug = `${base}-${++n}`;
    const id = uid('lnk');
    db.prepare(
      `INSERT INTO tracking_links (id, slug, name, source, medium, campaign, content, term, message, investment, active, campaign_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(id, slug, name, String(b.source || '').trim().toLowerCase(), String(b.medium || '').trim().toLowerCase(), String(b.campaign || '').trim(), String(b.content || '').trim(), String(b.term || '').trim(), String(b.message || '').trim(), Number(b.investment) || 0, b.campaign_id || null, new Date().toISOString());
    res.json({ ...db.prepare('SELECT * FROM tracking_links WHERE id = ?').get(id) });
  });

  app.patch('/api/tracking/links/:id', (req, res) => {
    const cur = db.prepare('SELECT * FROM tracking_links WHERE id = ?').get(req.params.id);
    if (!cur) return res.status(404).json({ error: 'Link não encontrado' });
    const b = req.body || {};
    db.prepare('UPDATE tracking_links SET name = ?, message = ?, investment = ?, active = ? WHERE id = ?').run(
      b.name ?? cur.name,
      b.message ?? cur.message,
      b.investment !== undefined ? Number(b.investment) || 0 : cur.investment,
      b.active !== undefined ? (b.active ? 1 : 0) : cur.active,
      cur.id
    );
    res.json({ ...db.prepare('SELECT * FROM tracking_links WHERE id = ?').get(cur.id) });
  });

  app.delete('/api/tracking/links/:id', (req, res) => {
    db.prepare('DELETE FROM tracking_links WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  // Conversões offline para importar no Google Ads (Ferramentas > Conversões > Uploads)
  app.get('/api/tracking/google-ads-offline.csv', (req, res) => {
    const conversionName = String(req.query.conversion || 'Venda WhatsApp');
    const rows = db.prepare("SELECT * FROM conversion_queue WHERE provider='google_ads' AND consent_granted=1 AND click_id_type='gclid' ORDER BY event_time").all();
    const lines = ['Parameters:TimeZone=UTC', 'Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID'];
    for (const row of rows) {
      const when = new Date(row.event_time).toISOString().slice(0,19).replace('T',' ');
      lines.push([row.click_id_value,conversionName,when,row.value.toFixed(2),row.currency,row.dedup_id].map(csvCell).join(','));
    }
    res.setHeader('Content-Disposition', 'attachment; filename="zapflow-conversoes-google-ads.csv"');
    res.type('text/csv').send(lines.join('\n'));
  });

  // --- Base de clientes ---
  app.post('/api/customers', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const phone = String(b.phone || '').replace(/\D/g, '');
    if (!name || !phone) return res.status(400).json({ error: 'Nome e telefone são obrigatórios.' });
    if (db.prepare('SELECT 1 FROM contacts WHERE phone = ?').get(phone)) return res.status(409).json({ error: 'Já existe um contato com esse telefone.' });
    const id = uid('cnt');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at,
        email, doc, city, notes, origin_source, origin_medium, origin_campaign, origin_at)
       VALUES (?, ?, ?, ?, 'geral', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id, name, phone, b.stage || 'novo', JSON.stringify({ tags: Array.isArray(b.tags) ? b.tags : [] }), now, now,
      String(b.email || ''), String(b.doc || ''), String(b.city || ''), String(b.notes || ''),
      String(b.origin_source || '').toLowerCase(), String(b.origin_medium || '').toLowerCase(), String(b.origin_campaign || ''),
      b.origin_source ? now : ''
    );
    const row = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
    res.json({ ...row, dossier: JSON.parse(row.dossier_json || '{}') });
  });

  app.get('/api/customers/:id/360', (req, res) => {
    const cur = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    if (!cur) return res.status(404).json({ error: 'Cliente não encontrado' });
    const contact = { ...cur, dossier: JSON.parse(cur.dossier_json || '{}') };
    const orders = db
      .prepare('SELECT * FROM orders WHERE contact_id = ? OR LOWER(customer_name) = LOWER(?) ORDER BY created_at DESC')
      .all(cur.id, cur.name)
      .map((r) => ({ ...r }));
    const proposals = db
      .prepare('SELECT * FROM proposals WHERE contact_id = ? ORDER BY created_at DESC')
      .all(cur.id)
      .map((r) => ({ ...r }));
    const meetings = db
      .prepare('SELECT * FROM meetings WHERE contact_id = ? ORDER BY scheduled_at DESC')
      .all(cur.id)
      .map((r) => ({ ...r }));
    const messages = db
      .prepare('SELECT id, sender, agent_name, body, created_at FROM messages WHERE contact_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(cur.id)
      .reverse()
      .map((r) => ({ ...r }));
    const clicks = cur.origin_ref
      ? db.prepare('SELECT * FROM tracking_clicks WHERE ref = ? ORDER BY created_at DESC LIMIT 10').all(cur.origin_ref).map((r) => ({ ...r }))
      : [];
    const recommendedProduct = cur.recommended_product_id
      ? db.prepare('SELECT id, name, price, category, description FROM products WHERE id = ?').get(cur.recommended_product_id) || null
      : null;
    const sysCfg = getSetting('system_config', {
      systemName: 'ZapFlow OS',
      operatorName: 'Equipe Comercial',
      operatorEmail: 'operacao@zapflow.local',
    });
    res.json({
      ok: true,
      contact,
      orders,
      proposals,
      meetings,
      messages,
      clicks,
      recommendedProduct,
      systemConfig: sysCfg,
    });
  });

  app.patch('/api/customers/:id', (req, res) => {
    const cur = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    if (!cur) return res.status(404).json({ error: 'Cliente não encontrado' });
    const b = req.body || {};
    const fields = ['name', 'email', 'doc', 'city', 'notes', 'origin_source', 'origin_medium', 'origin_campaign', 'stage', 'niche'];
    const next = {};
    for (const f of fields) next[f] = b[f] !== undefined ? String(b[f]).trim() : cur[f];
    if (b.phone !== undefined) next.phone = String(b.phone).replace(/\D/g, '') || cur.phone;
    else next.phone = cur.phone;
    const dealValue = b.deal_value !== undefined ? Math.max(0, Number(b.deal_value) || 0) : Number(cur.deal_value || 0);
    if (!cur.origin_at && next.origin_source && !cur.origin_source) next.origin_at = new Date().toISOString();
    else next.origin_at = cur.origin_at;
    let dossier = JSON.parse(cur.dossier_json || '{}');
    if (Array.isArray(b.tags)) dossier = { ...dossier, tags: b.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 16) };
    const dossierFields = [
      'company', 'role', 'website', 'instagram', 'address', 'cep', 'state', 'cnae',
      'segment', 'birthday', 'temperature', 'pain', 'summary', 'objections',
      'nextStep', 'budget', 'decisionMaker', 'paymentPref',
    ];
    for (const df of dossierFields) {
      if (b[df] !== undefined) dossier[df] = String(b[df]).trim();
    }
    if (Array.isArray(b.checklist)) {
      dossier.checklist = b.checklist.slice(0, 20);
    }
    try {
      db.prepare(
        `UPDATE contacts SET name = ?, phone = ?, email = ?, doc = ?, city = ?, notes = ?, stage = ?, niche = ?, deal_value = ?,
         origin_source = ?, origin_medium = ?, origin_campaign = ?, origin_at = ?, dossier_json = ? WHERE id = ?`
      ).run(
        next.name || cur.name,
        next.phone,
        next.email,
        next.doc,
        next.city,
        next.notes,
        next.stage || cur.stage,
        next.niche || cur.niche,
        dealValue,
        next.origin_source.toLowerCase(),
        next.origin_medium.toLowerCase(),
        next.origin_campaign,
        next.origin_at,
        JSON.stringify(dossier),
        cur.id
      );
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    const row = db.prepare('SELECT * FROM contacts WHERE id = ?').get(cur.id);
    // Endereço novo na ficha: a fila descobre a coordenada para o mapa.
    if (['cep', 'address', 'city', 'state'].some((k) => b[k] !== undefined)) geocodificarPendentes(req.unidadeId);
    res.json({ ...row, dossier: JSON.parse(row.dossier_json || '{}') });
  });

  app.get('/api/customers/export.csv', (_req, res) => {
    const contacts = db.prepare('SELECT * FROM contacts ORDER BY created_at DESC').all().map((r) => ({ ...r }));
    // Pedido cancelado não entra na contagem de pedidos nem na receita do cliente.
    const orders = db.prepare("SELECT * FROM orders WHERE op_stage != 'cancelado'").all().map((r) => ({ ...r }));
    const byContact = new Map();
    for (const o of orders) if (o.contact_id) (byContact.get(o.contact_id) || byContact.set(o.contact_id, []).get(o.contact_id)).push(o);
    const head = ['Nome', 'Telefone', 'E-mail', 'CPF/CNPJ', 'Cidade', 'Etapa', 'Pedidos', 'Receita', 'Origem', 'Mídia', 'Campanha', 'Cliente desde'];
    const lines = [head.join(';')];
    for (const c of contacts) {
      lines.push([
        c.name, c.phone, c.email, c.doc, c.city, c.stage, (byContact.get(c.id) || []).length,
        contactRevenue(c, byContact).toFixed(2).replace('.', ','), c.origin_source, c.origin_medium, c.origin_campaign,
        String(c.created_at).slice(0, 10),
      ].map((v) => celulaCsv(v, ';')).join(';'));
    }
    res.setHeader('Content-Disposition', 'attachment; filename="zapflow-clientes.csv"');
    res.type('text/csv').send('\uFEFF' + lines.join('\n'));
  });
}
