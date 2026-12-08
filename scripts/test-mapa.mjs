/**
 * ZapFlow Rede, Fase 3: mapa vivo da unidade e visão de águia do dono.
 *   node scripts/test-mapa.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
const { acharCidade, dddDoTelefone, localizar, ufDoCep } = await import('../server/mapa.mjs');

// ─── 1. Onde fica cada cliente ─────────────────────────────────────────
assert.equal(acharCidade('Belo Horizonte/MG').uf, 'MG');
assert.equal(acharCidade('belo horizonte - mg').nome, 'Belo Horizonte', 'sem acento e minúsculo');
assert.equal(acharCidade('São Paulo').uf, 'SP');
assert.equal(acharCidade('Bom Jesus'), null, 'nome repetido em vários estados, sem pista: não chuta');
assert.equal(acharCidade('Bom Jesus', 'PI').uf, 'PI', 'com a UF de pista, acha');
assert.equal(ufDoCep('30140-071'), 'MG');
assert.equal(ufDoCep('01310-100'), 'SP');
assert.equal(ufDoCep('69900-000'), 'AC');
assert.equal(ufDoCep('123'), null);
assert.equal(dddDoTelefone('5531988887777'), 31);
assert.equal(dddDoTelefone('(11) 98888-7777'), 11);
assert.equal(dddDoTelefone('123'), null);
assert.equal(localizar({ phone: '5531988887777' }).precisao, 'ddd');
assert.equal(localizar({ phone: '5531988887777' }).cidade, 'Belo Horizonte', 'DDD com capital cai na capital');
assert.equal(localizar({ phone: '5511988887777', city: 'Campinas' }).precisao, 'cidade', 'a cidade cadastrada vence o DDD');
assert.equal(localizar({ phone: '5511988887777', city: 'Campinas' }).cidade, 'Campinas');
assert.equal(localizar({ phone: '', city: '', cep: '80000-000' }).precisao, 'estado', 'CEP sem cidade conhecida: ao menos o estado');
assert.equal(localizar({ phone: '999', city: 'Atlântida' }), null, 'sem nada: fora do mapa');

// ─── 2. O mapa da unidade ──────────────────────────────────────────────
const { api, stop, novoCliente } = await startTestServer();
try {
  const novo = async (name, phone, extra = {}) => {
    const c = (await api('/api/contacts', { method: 'POST', body: { name, phone, ...extra } })).json;
    assert.ok(c.id, JSON.stringify(c));
    return c;
  };
  const bh = await novo('Cliente BH', '5531911112222', { deal_value: 500 });
  const sp = await novo('Cliente SP', '5511911112222', { deal_value: 300 });
  const cwb = await novo('Cliente Curitiba', '5541911112222');
  await novo('Sem pista', '999');
  // Corrige o local de um cliente: a cidade cadastrada passa a valer.
  const corrigido = await api(`/api/mapa/clientes/${cwb.id}/local`, { method: 'PATCH', body: { cidade: 'Londrina', uf: 'PR' } });
  assert.equal(corrigido.status, 200, corrigido.text);
  assert.equal(corrigido.json.local.cidade, 'Londrina');
  assert.equal((await api(`/api/mapa/clientes/${cwb.id}/local`, { method: 'PATCH', body: { cep: '123' } })).status, 400);
  // Campanhas: de onde vieram.
  for (const c of [bh, sp]) {
    const r = await api(`/api/tracking/v3/contacts/${c.id}/origin`, { method: 'POST', body: { source: 'meta', medium: 'cpc', campaign: 'Black Friday' } });
    assert.equal(r.status, 200, r.text);
  }

  const mapa = (await api('/api/mapa')).json;
  const meus = mapa.clientes.filter((c) => [bh.id, sp.id, cwb.id].includes(c.id));
  assert.equal(meus.length, 3);
  assert.equal(mapa.clientes.find((c) => c.id === cwb.id).cidade, 'Londrina');
  assert.ok(mapa.semLocal >= 1, 'quem não tem pista fica fora e é contado');
  assert.ok(mapa.porEstado.MG.clientes >= 1 && mapa.porEstado.SP.clientes >= 1 && mapa.porEstado.PR.clientes >= 1);
  const bf = mapa.campanhas.find((c) => c.nome === 'Black Friday');
  assert.equal(bf.clientes, 2, 'a campanha sabe quantos clientes trouxe');
  assert.deepEqual(Object.keys(bf.estados).sort(), ['MG', 'SP'], 'e de quais estados');

  // A atendente sem "clientes" não vê o mapa.
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const so = await api('/api/rede/cargos', { method: 'POST', body: { nome: 'Só conversa', icone: 'phone', cor: '#16a34a', permissoes: { modulos: { conversas: ['ver', 'criar'] } } } });
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Rita', email: 'rita@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: so.json.cargo.id }] } });
  const rita = novoCliente();
  await rita.entrar('rita@t.local', 'SenhaForte123');
  assert.equal((await rita('/api/mapa')).status, 403, 'mapa exige ver Clientes');
  const aguiaRita = await rita('/api/rede/aguia');
  assert.equal(aguiaRita.status, 200);
  assert.equal(aguiaRita.json.unidades.length, 0, 'no território só entram as unidades em que o cargo vê Clientes');
  assert.equal(aguiaRita.json.pontos.length, 0);
  assert.ok(cargos.length > 0);

  // ─── 3. Visão de águia: todas as unidades, cada uma no seu lugar ──────
  const emp = await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Filial Sul', unidade: { nome: 'Porto Alegre', cidade: 'Porto Alegre', uf: 'RS' } } });
  const poa = emp.json.unidade.id;
  const naPoa = { 'x-zapflow-unidade': poa };
  await api('/api/contacts', { method: 'POST', headers: naPoa, body: { name: 'Gaúcho', phone: '5551911112222', deal_value: 900 } });
  const aguia = (await api('/api/rede/aguia')).json;
  assert.ok(aguia.unidades.length >= 2);
  const uPoa = aguia.unidades.find((u) => u.id === poa);
  assert.equal(uPoa.clientes, 1);
  assert.equal(uPoa.pipeline, 900);
  assert.ok(uPoa.ponto && Math.abs(uPoa.ponto.lat - -30.03) < 0.2, 'a unidade aparece em Porto Alegre');
  assert.equal(aguia.porEstado.RS.clientes, 1, 'o estado soma as unidades');
  assert.ok(aguia.totais.clientes >= 5);
  assert.ok(aguia.pontos.some((p) => p.unidadeId === poa && p.uf === 'RS'), 'os pontos levam a unidade');
  // O mapa da unidade continua isolado.
  assert.ok(!(await api('/api/mapa', { headers: naPoa })).json.clientes.some((c) => c.id === bh.id), 'o mapa de uma unidade não mostra cliente de outra');

  console.log('✅ Mapa vivo por unidade (CEP, cidade, DDD e campanhas) e visão de águia do dono.');
} finally {
  stop();
}
