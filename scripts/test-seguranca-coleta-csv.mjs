/**
 * Segurança: coleta pública do site (/t/collect) e planilhas exportadas.
 * Coleta
 *  - "identify" sem assinatura não assume um cliente que já existe (antes, qualquer um mandava o
 *    telefone de um cliente e ligava a visita e a origem a ele): vira item para conferir.
 *  - Lead novo pelo site: nome cortado e marcado como "não conferido".
 *  - Evento de teste (sandbox) só de quem está logado: Origin = Host não prova nada fora do navegador.
 * Planilhas
 *  - Nome que começa com = + - @ sai com apóstrofo (o Excel não executa como fórmula).
 *   node scripts/test-seguranca-coleta-csv.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, base, stop } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const SITE = 'https://loja.exemplo.invalid';
try {
  const key = (await ok('/api/tracking/v3/sites', { method: 'POST', body: { name: 'Loja', domain: 'loja.exemplo.invalid', allowed_origins: SITE, consent_mode: false } })).site.public_key;
  const coletar = (corpo, headers = { Origin: SITE }) =>
    fetch(`${base}/t/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ site_key: key, ...corpo }) });

  // ── identify num cliente que já existe ──
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente Verdadeiro', phone: '5531977770001' } });
  let r = await coletar({ event_name: 'lead_identified', event_id: 'e1', visitor_id: 'v-atacante', utm_source: 'golpe', utm_medium: 'cpc', utm_campaign: 'roubo', identify: { phone: '5531977770001', name: 'Nome Falso' } });
  assert.ok(r.ok, await r.text());
  const boot = await ok('/api/bootstrap');
  const c = boot.contacts.find((x) => x.id === cli.id);
  assert.equal(c.name, 'Cliente Verdadeiro', 'nome intacto');
  assert.ok(!c.origin_source || c.origin_source !== 'golpe', 'origem do cliente não veio do identify');
  const fila = (await ok('/api/tracking/v3/overview')).reconciliations || [];
  assert.ok(fila.some((x) => x.kind === 'identity_hint' && x.details_json.includes(cli.id)), 'vira item para conferir');

  // ── lead novo: nome cortado e marcado ──
  const longo = 'Z'.repeat(5000);
  r = await coletar({ event_name: 'lead_identified', event_id: 'e2', visitor_id: 'v-novo', identify: { phone: '5531977770002', name: longo } });
  assert.ok(r.ok);
  const novo = (await ok('/api/bootstrap')).contacts.find((x) => x.phone === '5531977770002');
  assert.ok(novo, 'lead novo criado');
  assert.ok(novo.name.length <= 60, `nome cortado (${novo.name.length})`);

  // ── sandbox só logado ──
  const host = new URL(base).host;
  r = await fetch(`${base}/t/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, Host: host }, body: JSON.stringify({ site_key: 'zf_public', event_name: 'page_view', is_test: true, visitor_id: 'x' }) });
  assert.equal(r.status, 403, 'sandbox sem login: recusado');
  r = await api('/t/collect', { method: 'POST', body: { site_key: 'zf_public', event_name: 'page_view', is_test: true, visitor_id: 'x' } });
  assert.ok(r.status < 300, `sandbox do painel (logado) continua (${r.status} ${r.text})`);

  // ── CSV ──
  await ok('/api/contacts', { method: 'POST', body: { name: '=HYPERLINK("http://golpe.invalid","Clique")', phone: '5531977770003' } });
  await ok('/api/contacts', { method: 'POST', body: { name: '@SOMA(A1)', phone: '5531977770004' } });
  const texto = (await api('/api/customers/export.csv')).text;
  assert.ok(texto.includes(`"'=HYPERLINK(""http://golpe.invalid"",""Clique"")"`), 'fórmula com apóstrofo');
  assert.ok(texto.includes("'@SOMA(A1)"), '@ com apóstrofo');
  assert.ok(!/(^|;)=HYPERLINK/m.test(texto) && !/(^|;)@SOMA/m.test(texto), 'nenhuma célula começa com fórmula');
  assert.ok(texto.includes('5531977770003'), 'telefone continua número');

  console.log('ok: identify não assume cliente, nome do site cortado, sandbox só logado, CSV sem fórmula');
} finally {
  await stop();
}
