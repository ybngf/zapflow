/**
 * Consulta individual: cada pessoa vê só o próprio histórico.
 * - Vera e Davi salvam consultas; um não lista, não abre, não arquiva e não apaga a do outro.
 * - Quem só tem "ver" na Consulta guarda o próprio histórico.
 * - Reaproveitar o id da consulta de outra pessoa abre uma nova (não sobrescreve a dela).
 * - As antigas, sem dono, ficam só com o dono da rede.
 *   node scripts/test-consulta-individual.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { db } from '../server/db.mjs';
import { ensureConsultHistoryTable, listConsultChats } from '../server/consult-history.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const A = (await ok('/api/rede')).unidadeAtual.id;
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const vend = cargos.find((c) => c.nome === 'Vendedor');
  assert.deepEqual(vend.permissoes.modulos.consulta, ['ver'], 'vendedor só tem "ver" na Consulta');
  const pessoa = async (nome, email) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: vend.id }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    return c;
  };
  const vera = await pessoa('Vera', 'vera@cons.local');
  const davi = await pessoa('Davi', 'davi@cons.local');

  const turnos = (txt) => [{ role: 'user', text: txt }, { role: 'assistant', text: 'resposta' }];
  const daVera = await ok('/api/consult/chats', { method: 'POST', body: { turns: turnos('pergunta da Vera') } }, vera);
  const doDavi = await ok('/api/consult/chats', { method: 'POST', body: { turns: turnos('pergunta do Davi') } }, davi);

  const titulos = async (c) => (await ok('/api/consult/chats?archived=all', undefined, c)).items.map((i) => i.title).sort();
  assert.deepEqual(await titulos(vera), ['pergunta da Vera']);
  assert.deepEqual(await titulos(davi), ['pergunta do Davi']);
  assert.equal((await ok('/api/consult/chats', undefined, vera)).counts.active, 1, 'a contagem também é só dela');

  assert.equal((await vera(`/api/consult/chats/${doDavi.id}`)).status, 404, 'não abre a do Davi');
  assert.equal((await vera(`/api/consult/chats/${doDavi.id}/save`, { method: 'POST' })).status, 404, 'nem fixa');
  assert.equal((await vera(`/api/consult/chats/${doDavi.id}/archive`, { method: 'POST' })).status, 404, 'nem arquiva');
  assert.equal((await vera(`/api/consult/chats/${doDavi.id}`, { method: 'DELETE' })).json.ok, false, 'nem apaga');
  assert.deepEqual(await titulos(davi), ['pergunta do Davi'], 'a do Davi continua lá');

  // Reusar o id do Davi: abre uma nova da Vera, a do Davi fica intacta.
  const outra = await ok('/api/consult/chats', { method: 'POST', body: { id: doDavi.id, turns: turnos('tentando escrever na do Davi') } }, vera);
  assert.notEqual(outra.id, doDavi.id);
  assert.equal((await ok(`/api/consult/chats/${doDavi.id}`, undefined, davi)).chat.title, 'pergunta do Davi');

  // A própria: fixa, arquiva e apaga (o vendedor só tem "ver" e mesmo assim cuida do histórico dele).
  await ok(`/api/consult/chats/${daVera.id}/save`, { method: 'POST' }, vera);
  await ok(`/api/consult/chats/${daVera.id}/archive`, { method: 'POST' }, vera);
  assert.equal((await ok(`/api/consult/chats/${daVera.id}`, { method: 'DELETE' }, vera)).ok, true);

  // A antiga, sem dono (de antes desta mudança): só quem enxerga o legado (o dono da rede) vê.
  ensureConsultHistoryTable();
  const t = new Date().toISOString();
  db.prepare("INSERT INTO consult_chats (id, title, preview, turns_json, created_at, updated_at) VALUES ('cchat_antiga', 'Antiga', '', '[]', ?, ?)").run(t, t);
  assert.deepEqual(listConsultChats(20, { archived: 'all' }, { id: 'usr_x', legado: false }).map((c) => c.title), []);
  assert.deepEqual(listConsultChats(20, { archived: 'all' }, { id: 'usr_dono', legado: true }).map((c) => c.title), ['Antiga']);
  console.log('ok — consulta individual: cada um com o seu histórico; as antigas ficam com o dono');
} finally {
  await stop();
}
