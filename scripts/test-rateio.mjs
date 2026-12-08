/**
 * Fase 5 (R18): rateio de custo da empresa no resultado de cada unidade.
 * - Igual, proporcional ao que cada unidade recebeu e percentual fixo (que precisa somar 100%).
 * - O valor do período é o mensal × dias/30; apagar tira do cálculo.
 * - Só o dono (ou quem cuida da empresa inteira) define; gestor de unidade não.
 *   node scripts/test-rateio.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.02, `${msg}: ${a} ≠ ${b}`);
try {
  const na = (u) => ({ 'x-zapflow-unidade': u });
  const rede = await ok('/api/rede');
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Sul' } })).unidade.id;
  const fin = async (dias = 30, c = api) => {
    const us = (await ok(`/api/rede/financeiro?dias=${dias}`, undefined, c)).unidades;
    return { a: us.find((u) => u.id === A), b: us.find((u) => u.id === B) };
  };

  // Igual: 3.000/mês → 1.500 para cada em 30 dias; 7 dias = 700 no total.
  const aluguel = (await ok('/api/rede/rateios', { method: 'POST', body: { empresaId: E, nome: 'Aluguel da matriz', valorMensal: 3000, criterio: 'igual' } })).rateio;
  let f = await fin();
  perto(f.a.rateio, 1500, 'A igual');
  perto(f.b.rateio, 1500, 'B igual');
  assert.equal(f.a.rateios[0].nome, 'Aluguel da matriz');
  f = await fin(7);
  perto(f.a.rateio + f.b.rateio, 700, '7 dias');

  // Percentual: precisa somar 100.
  const ruim = await api('/api/rede/rateios', { method: 'POST', body: { empresaId: E, nome: 'Contador', valorMensal: 1000, criterio: 'percentual', percentuais: { [A]: 60, [B]: 30 } } });
  assert.equal(ruim.status, 400);
  assert.match(ruim.json.error, /100%/);
  const contador = (await ok('/api/rede/rateios', { method: 'POST', body: { empresaId: E, nome: 'Contador', valorMensal: 1000, criterio: 'percentual', percentuais: { [A]: 70, [B]: 30 } } })).rateio;
  f = await fin();
  perto(f.a.rateio, 1500 + 700, 'A com contador');
  perto(f.b.rateio, 1500 + 300, 'B com contador');

  // Receita: sem ninguém recebendo, divide igual; com A recebendo 3x mais que B, 75/25.
  const sistema = (await ok('/api/rede/rateios', { method: 'POST', body: { empresaId: E, nome: 'Sistema', valorMensal: 400, criterio: 'receita' } })).rateio;
  const so = (l, id) => l.rateios.find((r) => r.id === id)?.valor || 0;
  f = await fin();
  const recebidoA = f.a.entrou;
  const recebidoB = f.b.entrou;
  if (!recebidoA && !recebidoB) perto(so(f.a, sistema.id), 200, 'sem receita: igual');
  const lanca = (u, amount) => ok('/api/finance/v3/entries', { method: 'POST', headers: na(u), body: { entry_type: 'income', title: 'Venda', amount, status: 'paid' } });
  await lanca(A, 3000);
  await lanca(B, 1000);
  f = await fin();
  const pa = f.a.entrou / (f.a.entrou + f.b.entrou);
  perto(so(f.a, sistema.id), 400 * pa, 'A pela receita');
  perto(so(f.a, sistema.id) + so(f.b, sistema.id), 400, 'soma do sistema');

  // Só algumas unidades: o contador só na A.
  await ok(`/api/rede/rateios/${contador.id}`, { method: 'PATCH', body: { unidades: [A], percentuais: { [A]: 100 } } });
  f = await fin();
  perto(so(f.a, contador.id), 1000, 'contador todo na A');
  assert.equal(so(f.b, contador.id), 0);

  // Apagar tira do cálculo; a auditoria guarda o antes.
  await ok(`/api/rede/rateios/${aluguel.id}`, { method: 'DELETE' });
  f = await fin();
  assert.equal(so(f.a, aluguel.id), 0);
  const aud = (await ok(`/api/rede/auditoria?busca=${encodeURIComponent(`/api/rede/rateios/${aluguel.id}`)}`)).itens.find((i) => i.metodo === 'DELETE');
  assert.equal(aud.entidade, 'rateio');
  assert.deepEqual(aud.depois, { ativo: 0 });

  // Gestor de unidade não define rateio.
  const cargos = (await ok('/api/rede/cargos')).cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Gui', email: 'gui@rat.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === 'Gestor de unidade').id }] } });
  const gui = novoCliente();
  await gui.entrar('gui@rat.local', 'SenhaForte123');
  assert.equal((await gui('/api/rede/rateios', { method: 'POST', body: { empresaId: E, nome: 'Tentativa', valorMensal: 10, criterio: 'igual' } })).status, 403);
  assert.equal((await ok('/api/rede/rateios', undefined, gui)).empresas.length, 0, 'nem vê a lista para editar');

  console.log('ok — rateio: igual, pela receita e percentual no resultado de cada unidade');
} finally {
  await stop();
}
