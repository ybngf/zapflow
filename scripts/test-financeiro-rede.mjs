/**
 * Financeiro da rede (Central): o caixa de cada unidade separado, e cada um
 * vendo só as unidades em que o cargo dele vê o financeiro.
 *   node scripts/test-financeiro-rede.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const na = (u) => ({ 'x-zapflow-unidade': u });
  const rede = (await api('/api/rede')).json;
  const A = rede.unidadeAtual.id;
  const B = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId: rede.empresaAtual.id, nome: 'Filial Sul' } })).json.unidade.id;
  const linha = async (cli, id, dias = 30) => (await cli(`/api/rede/financeiro?dias=${dias}`)).json.unidades.find((u) => u.id === id);
  const antesA = await linha(api, A);

  // Dias no fuso da operação (São Paulo), como o servidor conta: em UTC, depois das 21h "ontem" já seria hoje.
  const dia = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const ontem = dia(Date.now() - 86400_000);
  const daqui = dia(Date.now() + 5 * 86400_000);
  const lanca = async (u, corpo) => {
    const r = await api('/api/finance/v3/entries', { method: 'POST', headers: na(u), body: corpo });
    assert.equal(r.status, 201, r.text);
    return r.json.entries[0];
  };
  // Matriz: recebeu 1.000, pagou 300, tem 500 a receber (vence daqui a 5 dias) e 200 vencidos.
  await lanca(A, { entry_type: 'income', title: 'Venda balcão', amount: 1000, status: 'paid' });
  await lanca(A, { entry_type: 'expense', title: 'Aluguel', amount: 300, status: 'paid' });
  await lanca(A, { entry_type: 'income', title: 'Pacote parcelado', amount: 500, due_date: daqui });
  await lanca(A, { entry_type: 'income', title: 'Boleto atrasado', amount: 200, due_date: ontem });
  // Filial: recebeu 400.
  const venda = await lanca(B, { entry_type: 'income', title: 'Venda Filial', amount: 400 });
  assert.equal((await api(`/api/finance/v3/entries/${venda.id}/payment`, { method: 'POST', headers: na(B), body: { amount: 400 } })).status, 200);

  const a = await linha(api, A);
  const b = await linha(api, B);
  assert.equal(a.entrou - antesA.entrou, 1000);
  assert.equal(a.saiu - antesA.saiu, 300);
  assert.equal(a.aReceber - antesA.aReceber, 700);
  assert.equal(a.aReceberVencido - antesA.aReceberVencido, 200);
  assert.equal(b.entrou, 400, 'o caixa da Filial é só dela');
  assert.equal(b.saiu, 0);
  assert.ok(Array.isArray(a.serie) && a.serie.some((d) => d.entrou >= 1000), 'série dia a dia');
  assert.ok(a.serie.every((d) => d.dia <= new Date().toISOString().slice(0, 10)), 'série só até hoje');

  // Atendente da Matriz: o cargo não vê financeiro, então não vê nada.
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const cargo = (n) => cargos.find((c) => c.nome === n)?.id;
  assert.ok(cargo('Atendente') && cargo('Financeiro'), 'cargos padrão existem');
  async function pessoa(email, unidade, nomeCargo) {
    const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome: email.split('@')[0], email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargo(nomeCargo) }] } });
    assert.equal(r.status, 200, r.text);
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return c;
  }
  const duda = await pessoa('duda@t.local', A, 'Atendente');
  assert.deepEqual((await duda('/api/rede/financeiro')).json.unidades, [], 'atendente não vê financeiro de unidade nenhuma');
  // Financeiro só da Filial: vê a Filial e não a Matriz.
  const fabi = await pessoa('fabi@t.local', B, 'Financeiro');
  assert.deepEqual((await fabi('/api/rede/financeiro')).json.unidades.map((u) => u.id), [B]);

  // Período inválido cai em 30 dias.
  assert.equal((await api('/api/rede/financeiro?dias=999')).json.dias, 30);
  console.log('✅ Financeiro da rede: caixa de cada unidade separado, cada um vendo só o que o cargo deixa.');
} finally {
  stop();
}
