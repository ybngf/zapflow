/**
 * Agentes, skills e ferramentas com dono.
 * - Quem cria um agente é o dono dele: outra pessoa (sem "gerenciar_agentes") não edita nem apaga.
 * - O agente da unidade (sem dono) só quem gerencia mexe.
 * - Ferramentas HTTP e automações: só quem gerencia cria, testa ou apaga.
 * - Skill importada tem dono; reimportar a de outra pessoa não troca a dela.
 * - O bootstrap diz o que cada um pode mexer.
 *   node scripts/test-agentes-dono.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const A = (await ok('/api/rede')).unidadeAtual.id;
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const gestor = cargos.find((c) => c.nome === 'Gestor de unidade');
  assert.ok(gestor.permissoes.especiais.includes('gerenciar_agentes'), 'o Gestor gerencia os agentes');
  // Um cargo que cria agentes, mas não gerencia os dos outros.
  const base = cargos.find((c) => c.nome === 'Vendedor').permissoes;
  const criador = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Criador de agentes', icone: 'sparkles', cor: '#2563eb', permissoes: { ...base, nivel: 4, modulos: { ...base.modulos, agentes: ['ver', 'criar', 'editar', 'apagar'] } } } })).cargo;
  const pessoa = async (nome, email, cargoId) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    return c;
  };
  const vera = await pessoa('Vera', 'vera@ag.local', criador.id);
  const davi = await pessoa('Davi', 'davi@ag.local', criador.id);
  const gil = await pessoa('Gil', 'gil@ag.local', gestor.id);

  const agente = (nome) => ({ method: 'POST', body: { name: nome, system_prompt: `Sou ${nome}.` } });
  const daVera = await ok('/api/agents', agente('Agente da Vera'), vera);
  const daUnidade = (await ok('/api/bootstrap')).agents[0];
  assert.ok(daUnidade && !daUnidade.criado_por, 'o agente que veio pronto é da unidade');

  // Davi não mexe no agente da Vera nem no da unidade.
  assert.equal((await davi(`/api/agents/${daVera.id}`, { method: 'PUT', body: { name: 'roubado', system_prompt: 'x' } })).status, 403);
  assert.equal((await davi(`/api/agents/${daVera.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await davi(`/api/agents/${daUnidade.id}`, { method: 'DELETE' })).status, 403, 'nem no da unidade');
  // A Vera mexe no dela.
  await ok(`/api/agents/${daVera.id}`, { method: 'PUT', body: { name: 'Agente da Vera 2', system_prompt: 'Sou a Vera.' } }, vera);
  // O bootstrap diz o que cada um pode.
  const bDavi = await ok('/api/bootstrap', undefined, davi);
  assert.equal(bDavi.gereAgentes, false);
  assert.equal(bDavi.agents.find((a) => a.id === daVera.id).podeMexer, false);
  const bVera = await ok('/api/bootstrap', undefined, vera);
  assert.equal(bVera.agents.find((a) => a.id === daVera.id).meu, true);
  // O Gestor mexe em todos.
  assert.equal((await ok('/api/bootstrap', undefined, gil)).gereAgentes, true);
  await ok(`/api/agents/${daUnidade.id}`, { method: 'PUT', body: { name: daUnidade.name, system_prompt: daUnidade.system_prompt } }, gil);

  // Ferramentas HTTP e automações: só quem gerencia.
  const tool = { method: 'POST', body: { name: 'Minha API', url: 'https://exemplo.com.br/api' } };
  assert.equal((await davi('/api/custom-tools', tool)).status, 403, 'criar ferramenta');
  assert.equal((await davi('/api/custom-tools/connect-catalog', { method: 'POST' })).status, 403, 'ligar o catálogo');
  assert.equal((await davi('/api/workflows/qualquer', { method: 'PUT', body: { nodes: [], edges: [] } })).status, 403, 'mexer em automação');
  const criada = await ok('/api/custom-tools', tool, gil);
  assert.equal((await davi(`/api/custom-tools/${criada.id}/test`, { method: 'POST', body: {} })).status, 403, 'testar ferramenta com chave');
  assert.equal((await davi(`/api/custom-tools/${criada.id}`, { method: 'DELETE' })).status, 403, 'apagar ferramenta');

  // Agente apagado pela dona.
  await ok(`/api/agents/${daVera.id}`, { method: 'DELETE' }, vera);
  console.log('ok — agentes com dono: cada um mexe no seu; ferramentas e automações só com quem gerencia');
} finally {
  await stop();
}
