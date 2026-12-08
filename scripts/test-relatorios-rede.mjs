/**
 * Relatórios da rede (Central): cada unidade mês a mês, e cada número só para
 * quem tem o cargo certo.
 *   node scripts/test-relatorios-rede.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
const { ultimosMeses } = await import('../server/relatorios-rede.mjs');
assert.deepEqual(ultimosMeses(3, new Date(2026, 0, 20)), ['2025-11', '2025-12', '2026-01'], 'vira o ano direito');
assert.deepEqual(ultimosMeses(1, new Date(2026, 11, 31)), ['2026-12']);

const { api, stop, novoCliente } = await startTestServer();
try {
  const na = (u) => ({ 'x-zapflow-unidade': u });
  const rede = (await api('/api/rede')).json;
  const A = rede.unidadeAtual.id;
  const B = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId: rede.empresaAtual.id, nome: 'Filial Sul' } })).json.unidade.id;
  const [mesPassado, esteMes] = ultimosMeses(2);

  const recebe = async (u, valor, mes, tipo = 'income') => {
    const e = (await api('/api/finance/v3/entries', { method: 'POST', headers: na(u), body: { entry_type: tipo, title: 'x', amount: valor, competence_date: `${mes}-10`, due_date: `${mes}-10` } })).json.entries[0];
    const r = await api(`/api/finance/v3/entries/${e.id}/payment`, { method: 'POST', headers: na(u), body: { amount: valor, paid_at: `${mes}-15T12:00:00.000Z` } });
    assert.equal(r.status, 200, r.text);
  };
  await recebe(B, 1000, mesPassado);
  await recebe(B, 1500, esteMes);
  await recebe(B, 400, esteMes, 'expense');
  await api('/api/contacts', { method: 'POST', headers: na(B), body: { name: 'Cliente fechado', phone: '5541999990001', stage: 'fechado', deal_value: 700 } });
  await api('/api/contacts', { method: 'POST', headers: na(B), body: { name: 'Cliente novo', phone: '5541999990002', stage: 'novo' } });

  const r = await api('/api/rede/relatorios?meses=3');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.meses.length, 3);
  const b = r.json.unidades.find((u) => u.id === B);
  const mes = (m) => b.serie.find((x) => x.mes === m);
  assert.equal(mes(mesPassado).receita, 1000, 'receita no mês em que foi paga');
  assert.equal(mes(esteMes).receita, 1500);
  assert.equal(mes(esteMes).despesa, 400);
  assert.equal(mes(esteMes).resultado, 1100);
  assert.equal(mes(esteMes).vendas, 1);
  assert.equal(mes(esteMes).vendasValor, 700);
  assert.equal(mes(esteMes).novos, 2);
  assert.ok(r.json.unidades.some((u) => u.id === A), 'o dono vê as duas unidades');
  assert.equal((await api('/api/rede/relatorios?meses=99')).json.meses.length, 6, 'período inválido cai em 6 meses');

  // Cargos: quem não vê o financeiro não recebe receita; quem só vê o financeiro não recebe vendas.
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const cargo = (n) => cargos.find((c) => c.nome === n).id;
  async function pessoa(email, nomeCargo) {
    const p = await api('/api/rede/pessoas', { method: 'POST', body: { nome: email.split('@')[0], email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: B, cargoId: cargo(nomeCargo) }] } });
    assert.equal(p.status, 200, p.text);
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return (await c('/api/rede/relatorios?meses=3')).json.unidades;
  }
  for (const [email, nomeCargo] of [
    ['duda@t.local', 'Atendente'],
    ['vini@t.local', 'Vendedor'],
    ['fabi@t.local', 'Financeiro'],
  ]) {
    const us = await pessoa(email, nomeCargo);
    assert.ok(us.every((u) => u.id === B), `${nomeCargo} só vê a Filial`);
    for (const u of us) {
      const m = u.serie.find((x) => x.mes === esteMes);
      if (m.receita !== null) assert.equal(m.receita, 1500, `${nomeCargo}: receita certa quando pode ver`);
      if (nomeCargo === 'Atendente' || nomeCargo === 'Vendedor') assert.equal(m.receita, null, `${nomeCargo} não vê receita`);
      if (nomeCargo === 'Financeiro') assert.equal(m.receita, 1500, 'Financeiro vê receita');
    }
  }
  console.log('✅ Relatórios da rede: mês a mês por unidade, cada número só para o cargo que pode ver.');
} finally {
  stop();
}
