/**
 * Mensagem de encerramento: ao finalizar um atendimento, o cliente recebe um recado
 * (se o gestor ligou). Só na primeira vez, e quem finaliza pode pular.
 *   node scripts/test-encerramento.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const atendente = cargos.find((c) => c.nome === 'Atendente').id;
  const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Ana Souza', email: 'ana@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: atendente }] } });
  assert.equal(r.status, 200, r.text);
  const ana = novoCliente();
  assert.equal((await ana.entrar('ana@t.local', 'SenhaForte123')).status, 200);

  // Vem desligada, com um texto pronto.
  const padrao = (await api('/api/conversas/encerramento')).json.encerramento;
  assert.equal(padrao.ligada, false);
  assert.match(padrao.texto, /\{nome\}/);

  // Só quem vê todas as conversas configura.
  assert.equal((await ana('/api/conversas/encerramento', { method: 'PATCH', body: { ligada: true } })).status, 403);
  assert.equal((await api('/api/conversas/encerramento', { method: 'PATCH', body: { texto: 'x'.repeat(1001) } })).status, 400);

  const novoContato = async (name, phone) => (await api('/api/contacts', { method: 'POST', body: { name, phone } })).json;
  const finalizar = (quem, id, extra = {}) => quem(`/api/conversas/${id}/atendimento`, { method: 'POST', body: { acao: 'finalizar', ...extra } });
  const encerramentos = async (id) => (await api(`/api/contacts/${id}/messages`)).json.filter((m) => m.meta?.encerramento);

  // Desligada: finalizar não manda nada.
  const c1 = await novoContato('Caio Lima', '5531911112222');
  assert.equal((await ana(`/api/contacts/${c1.id}/send`, { method: 'POST', body: { text: 'Oi Caio' } })).status, 200);
  assert.equal((await finalizar(ana, c1.id)).status, 200);
  assert.equal((await encerramentos(c1.id)).length, 0);

  // Ligada, com {nome} e {atendente}.
  const lig = await api('/api/conversas/encerramento', { method: 'PATCH', body: { ligada: true, texto: 'Valeu, {nome}! Aqui foi a {atendente}. Até mais.' } });
  assert.equal(lig.status, 200, lig.text);
  const c2 = await novoContato('Duda Ramos', '5531933334444');
  assert.equal((await ana(`/api/contacts/${c2.id}/send`, { method: 'POST', body: { text: 'Oi Duda' } })).status, 200);
  const fim = await finalizar(ana, c2.id);
  assert.equal(fim.status, 200, fim.text);
  assert.ok(fim.json.finalizadaEm, 'a conversa ficou finalizada');
  let enc = await encerramentos(c2.id);
  assert.equal(enc.length, 1, 'o cliente recebe o recado');
  assert.equal(enc[0].body, 'Valeu, Duda! Aqui foi a Ana. Até mais.');
  assert.equal(enc[0].sender, 'human');
  assert.equal(enc[0].agent_name, 'Ana Souza');

  // Finalizar de novo (já finalizada): não repete.
  assert.equal((await finalizar(ana, c2.id)).status, 200);
  assert.equal((await encerramentos(c2.id)).length, 1, 'não manda duas vezes');

  // Reabriu e finalizou de novo: manda outra vez (é um atendimento novo).
  assert.equal((await ana(`/api/conversas/${c2.id}/atendimento`, { method: 'POST', body: { acao: 'reabrir' } })).status, 200);
  assert.equal((await finalizar(ana, c2.id)).status, 200);
  assert.equal((await encerramentos(c2.id)).length, 2);

  // Quem finaliza pode pular a mensagem.
  const c3 = await novoContato('Eva', '5531955556666');
  assert.equal((await ana(`/api/contacts/${c3.id}/send`, { method: 'POST', body: { text: 'Oi Eva' } })).status, 200);
  assert.equal((await finalizar(ana, c3.id, { semMensagem: true })).status, 200);
  assert.equal((await encerramentos(c3.id)).length, 0);

  // Texto apagado: volta o texto padrão.
  await api('/api/conversas/encerramento', { method: 'PATCH', body: { texto: '' } });
  assert.equal((await api('/api/conversas/encerramento')).json.encerramento.texto, padrao.texto, 'texto vazio volta para o padrão');

  console.log('✅ Mensagem de encerramento: desligada não manda, ligada manda uma vez por atendimento, com nome do cliente e do atendente.');
} finally {
  stop();
}
