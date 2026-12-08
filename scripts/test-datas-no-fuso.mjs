/**
 * "Hoje", "do dia" e "por hora" seguem o fuso da operação, não o UTC nem o relógio do servidor.
 * Relógio parado em 07/12/2026 às 22:00 de Brasília (= 08/12 01:00 UTC): o dia em UTC já virou.
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-datas-no-fuso.mjs
 */
import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const RealDate = Date;
const fixed = RealDate.parse('2026-12-08T01:00:00Z');
globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [fixed]));
  }
  static now() {
    return fixed;
  }
};

const { db, localDate, inicioDoDiaLocal, limitesDoDiaLocal, horaLocal } = await import('../server/db.mjs');

// --- Funções de base ---
assert.equal(localDate(), '2026-12-07', 'hoje em Brasília ainda é 07/12');
assert.equal(inicioDoDiaLocal(), '2026-12-07T03:00:00.000Z', 'meia-noite de Brasília = 03:00 UTC');
assert.deepEqual(limitesDoDiaLocal('2026-12-07'), ['2026-12-07T03:00:00.000Z', '2026-12-08T03:00:00.000Z']);
assert.equal(horaLocal('2026-12-08T01:00:00Z'), 22, 'hora local: 22h');
assert.equal(horaLocal('2026-12-07T03:00:00Z'), 0, 'hora local: meia-noite');
// Horário de verão de 2018: em 04/11 o relógio pulou de 00:00 para 01:00 (03:00 UTC).
assert.equal(inicioDoDiaLocal('2018-11-04'), '2018-11-04T03:00:00.000Z', 'meia-noite que não existe vira 01:00');
assert.equal(inicioDoDiaLocal('2018-11-05'), '2018-11-05T02:00:00.000Z', 'no horário de verão a meia-noite é 02:00 UTC');
// Fim do horário de verão: em 17/02/2019 o relógio voltou de 00:00 para 23:00 do dia 16 (a hora repetida é do 16).
assert.equal(inicioDoDiaLocal('2019-02-16'), '2019-02-16T02:00:00.000Z', 'último dia do horário de verão');
assert.equal(inicioDoDiaLocal('2019-02-17'), '2019-02-17T03:00:00.000Z', 'primeiro dia depois do horário de verão');

// Instantes de teste: um de hoje à noite (UTC já é 08/12) e um de ontem à noite (UTC é 07/12).
const HOJE_NOITE = '2026-12-08T00:30:00.000Z'; // 07/12 21:30 em Brasília
const ONTEM_NOITE = '2026-12-07T02:00:00.000Z'; // 06/12 23:00 em Brasília
const HOJE_MANHA = '2026-12-07T10:00:00.000Z'; // 07/12 07:00 em Brasília: em UTC ainda é "ontem"

// --- Catálogo: relatório do dia e vendas de hoje ---
const { buildDailyOperationsReport, analyzeCatalogSales } = await import('../server/catalog-v3.mjs');
const pedido = db.prepare(
  "INSERT INTO orders (id, customer_name, item_name, quantity, total_amount, op_stage, created_at) VALUES (?, 'Cliente', ?, 1, ?, 'concluido', ?)"
);
pedido.run('o_hoje', 'Item de hoje', 100, HOJE_NOITE);
pedido.run('o_ontem', 'Item de ontem', 40, ONTEM_NOITE);
pedido.run('o_manha', 'Item da manha', 60, HOJE_MANHA);

const rel = buildDailyOperationsReport();
assert.equal(rel.date, '2026-12-07', 'relatório é do dia em Brasília');
assert.ok(JSON.stringify(rel).includes('Item de hoje'), 'pedido das 21:30 entra no relatório de hoje');
assert.ok(!JSON.stringify(rel).includes('Item de ontem'), 'pedido de ontem às 23h não entra');
assert.ok(JSON.stringify(rel).includes('Item da manha'), 'pedido de hoje às 7h entra');
const relOntem = buildDailyOperationsReport('2026-12-06');
assert.ok(JSON.stringify(relOntem).includes('Item de ontem'), 'pedido de ontem às 23h entra no relatório de ontem');

const vendas = analyzeCatalogSales({ days: 1 });
const nomes = JSON.stringify(vendas);
assert.ok(nomes.includes('Item de hoje') && nomes.includes('Item da manha') && !nomes.includes('Item de ontem'), 'vendas de hoje começam à meia-noite de Brasília');

// --- Rotas: um app falso guarda os handlers para chamar direto ---
function appFalso() {
  const rotas = new Map();
  const reg = (metodo) => (caminho, ...hs) => rotas.set(`${metodo} ${caminho}`, hs.at(-1));
  const app = new Proxy({}, { get: (_, k) => (['get', 'post', 'put', 'patch', 'delete'].includes(k) ? reg(k) : () => {}) });
  const chamar = (chave, req = {}) =>
    new Promise((ok, falha) => {
      const res = { status: () => res, json: ok, type: () => res, send: ok, set: () => res, setHeader: () => res };
      try {
        rotas.get(chave)({ query: {}, params: {}, body: {}, get: () => '', headers: {}, ...req }, res);
      } catch (e) {
        falha(e);
      }
    });
  return { app, chamar };
}

// --- Garimpo: travas contam as mensagens de hoje ---
db.prepare('DELETE FROM messages').run(); // o banco de teste já traz mensagens de exemplo criadas "agora"
const contato = db.prepare("INSERT INTO contacts (id, name, phone, created_at) VALUES ('c_fuso', 'Fulano', '5511999990000', ?)");
contato.run(ONTEM_NOITE);
const msg = db.prepare("INSERT INTO messages (id, contact_id, sender, body, created_at) VALUES (?, 'c_fuso', ?, 'oi', ?)");
msg.run('m1', 'ai', HOJE_NOITE);
msg.run('m2', 'human', HOJE_NOITE);
msg.run('m3', 'ai', ONTEM_NOITE);
msg.run('m4', 'human', HOJE_MANHA);
{
  const { registerSystemRoutes } = await import('../server/garimpo-system.mjs');
  const { app, chamar } = appFalso();
  registerSystemRoutes(app, {});
  const r = await chamar('get /api/system/guardrails');
  assert.equal(r.metrics.sentToday, 3, 'enviadas hoje: as duas das 21:30 e a das 7h, não a de ontem às 23h');
  assert.equal(r.metrics.aiToday, 1, 'da IA hoje: só a das 21:30');
}

// --- Rastreamento: a série diária termina hoje e põe cada clique no dia de Brasília ---
{
  const { registerTrackingRoutes } = await import('../server/tracking.mjs');
  const { app, chamar } = appFalso();
  registerTrackingRoutes(app, {});
  const clique = db.prepare("INSERT INTO tracking_clicks (id, link_id, ref, created_at) VALUES (?, 'l1', ?, ?)");
  clique.run('k1', 'ref1', HOJE_NOITE);
  clique.run('k2', 'ref2', ONTEM_NOITE);
  clique.run('k3', 'ref3', HOJE_MANHA);
  const r = await chamar('get /api/tracking/overview', { query: { days: '7' } });
  assert.equal(r.series.length, 7);
  assert.equal(r.series.at(-1).date, '2026-12-07', 'último dia da série é hoje em Brasília');
  assert.equal(r.series.at(-1).clicks, 2, 'cliques das 7h e das 21:30 caem em 07/12');
  assert.equal(r.series.at(-2).clicks, 1, 'clique de ontem às 23h cai em 06/12');
  assert.equal(r.since, '2026-12-01T03:00:00.000Z', 'janela começa à meia-noite de Brasília');
}

// --- Rastreamento 3.0: comparação de semanas usa o dia local ---
{
  const { campaignChanges } = await import('../server/tracking-v3.mjs');
  const dias = (de, n) => Array.from({ length: n }, (_, i) => new RealDate(RealDate.parse(`${de}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10));
  const linha = (metric_date, spend) => ({ campaign_id: 'camp', currency: 'BRL', metric_date, spend, clicks: 10, conversions: 1 });
  // Semana antiga 23–29/11 (R$ 10/dia) e recente 30/11–06/12 (R$ 20/dia). Com o dia em UTC (08/12) a semana recente teria 6 dias.
  const serie = [...dias('2026-11-23', 7).map((d) => linha(d, 10)), ...dias('2026-11-30', 7).map((d) => linha(d, 20))];
  const mudancas = campaignChanges(serie);
  assert.ok(mudancas.some((m) => m.metric === 'spend' && m.changePct === 100), 'gasto dobrou de uma semana para a outra');
}

// --- Rede e Minha mesa: marcos do mês no fuso ---
{
  const { marcosDoMes } = await import('../server/db.mjs');
  assert.deepEqual(marcosDoMes(), {
    iniMes: '2026-12-01T03:00:00.000Z',
    iniPassado: '2026-11-01T03:00:00.000Z',
    fimPassado: '2026-11-08T01:00:00.000Z', // 07/11 às 22:00 em Brasília
    fimDiaPassado: '2026-11-08T03:00:00.000Z', // fim de 07/11 em Brasília
    meiaNoite: '2026-12-07T03:00:00.000Z',
  });
  // 31/03: o mês passado tem 28 dias, o "mesmo dia" vira 28/02.
  assert.equal(marcosDoMes(RealDate.parse('2026-03-31T15:00:00Z')).fimPassado, '2026-02-28T15:00:00.000Z');
  // Virada do ano: janeiro compara com dezembro do ano anterior.
  assert.equal(marcosDoMes(RealDate.parse('2027-01-10T12:00:00Z')).iniPassado, '2026-12-01T03:00:00.000Z');
}

console.log('✅ Datas do catálogo, travas, rastreamento e rede seguem o fuso da operação.');
