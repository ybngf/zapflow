/**
 * Multiatendimento: cada conversa tem um responsável; quem não vê as conversas
 * de todos só abre as suas e as da fila.
 *   node scripts/test-multiatendimento.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const cargo = (n) => cargos.find((c) => c.nome === n).id;
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const senha = 'SenhaForte123';
  const pessoa = async (nome, email, cargoNome) => {
    const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha, acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargo(cargoNome) }] } });
    assert.equal(r.status, 200, r.text);
    const c = novoCliente();
    assert.equal((await c.entrar(email, senha)).status, 200);
    return { id: r.json.pessoa.id, c };
  };
  const ana = await pessoa('Ana', 'ana@t.local', 'Atendente');
  const bia = await pessoa('Bia', 'bia@t.local', 'Atendente');
  const gil = await pessoa('Gil', 'gil@t.local', 'Gestor de unidade');

  const contato = (await api('/api/contacts', { method: 'POST', body: { name: 'Cliente Fila', phone: '5531977776666' } })).json;
  const msgs = (quem) => quem.c(`/api/contacts/${contato.id}/messages`);

  // Na fila (sem dono): qualquer atendente abre.
  assert.equal((await msgs(ana)).status, 200);
  assert.equal((await msgs(bia)).status, 200);

  // A Ana responde: vira a responsável, e a mensagem leva o nome dela.
  const resp = await ana.c(`/api/contacts/${contato.id}/send`, { method: 'POST', body: { text: 'Oi! Sou a Ana.' } });
  assert.equal(resp.status, 200, resp.text);
  const lista = (await api('/api/contacts')).json.find((c) => c.id === contato.id);
  assert.equal(lista.atendente_id, ana.id, 'quem responde assume');
  const msg = (await msgs(ana)).json.find((m) => m.body === 'Oi! Sou a Ana.');
  assert.equal(msg.agent_name, 'Ana', 'a mensagem mostra quem escreveu');

  // A Bia (sem "ver as conversas de todos") não abre nem responde a conversa da Ana.
  const barrada = await msgs(bia);
  assert.equal(barrada.status, 403);
  assert.equal(barrada.json.code, 'CONVERSA_DE_OUTRO');
  assert.match(barrada.json.error, /Ana/);
  assert.equal((await bia.c(`/api/contacts/${contato.id}/send`, { method: 'POST', body: { text: 'oi' } })).status, 403);
  assert.equal((await bia.c(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'assumir' } })).status, 403, 'não toma a conversa da colega');
  // O gestor vê todas.
  assert.equal((await msgs(gil)).status, 200);

  // Quem atende nesta unidade.
  const atendentes = (await ana.c('/api/conversas/atendentes')).json.atendentes.map((a) => a.nome);
  for (const n of ['Ana', 'Bia', 'Gil']) assert.ok(atendentes.includes(n), `${n} atende aqui`);

  // A Ana transfere para a Bia.
  const tr = await ana.c(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'transferir', userId: bia.id } });
  assert.equal(tr.status, 200, tr.text);
  assert.equal(tr.json.atendenteNome, 'Bia');
  assert.equal((await msgs(ana)).status, 403, 'depois de transferir, a Ana não abre mais');
  assert.equal((await msgs(bia)).status, 200);
  // Não transfere para quem não atende na unidade.
  assert.equal((await bia.c(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'transferir', userId: 'usr_inexistente' } })).status, 400);

  // A Bia devolve para a fila: todo mundo abre de novo.
  assert.equal((await bia.c(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'liberar' } })).status, 200);
  assert.equal((await msgs(ana)).status, 200);

  // O gestor pode reassumir qualquer uma.
  await ana.c(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'assumir' } });
  assert.equal((await gil.c(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'assumir' } })).status, 200);

  // Tudo ficou na auditoria.
  const aud = (await api('/api/rede/auditoria?limite=500')).json.itens;
  assert.ok(aud.some((a) => a.tipo === 'escrita' && a.caminho === `/api/conversas/${contato.id}/atendimento` && a.user_nome === 'Ana'), 'transferência registrada');
  assert.ok(aud.some((a) => a.tipo === 'acesso_negado' && a.user_nome === 'Bia'), 'tentativa da Bia registrada');

  console.log('✅ Multiatendimento: cada conversa com seu responsável, transferência e fila.');
} finally {
  stop();
}
