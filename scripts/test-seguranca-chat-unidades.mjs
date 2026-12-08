/**
 * Segurança: "chat com outras unidades" vale na unidade onde o cargo dá essa permissão.
 * Antes, ter a permissão em uma unidade liberava falar e ler em nome de todas as outras
 * onde a pessoa trabalha (inclusive conversas da filial onde ela é só atendente).
 *   node scripts/test-seguranca-chat-unidades.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const enc = encodeURIComponent;
try {
  const rede = await ok('/api/rede');
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial B' } })).unidade.id;
  const outra = await ok('/api/rede/empresas', { method: 'POST', body: { nome: 'Outra Rede' } });
  const C = outra.unidade.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const at = cargos.find((c) => c.nome === 'Atendente');
  const comChat = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Atendente com chat', icone: 'handshake', cor: '#2563eb', permissoes: { ...at.permissoes, especiais: [...at.permissoes.especiais, 'chat_entre_unidades'] } } })).cargo;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Lia', email: 'lia@chat.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: comChat.id }, { tipo: 'unidade', alvoId: B, cargoId: at.id }] } });
  const lia = novoCliente();
  await lia.entrar('lia@chat.local', 'SenhaForte123');

  // O dono conversa B ↔ C (uma conversa da filial B).
  const bc = (await ok('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'unidade', de: B, com: C } })).sala.id;
  await ok(`/api/rede/chat/salas/${enc(bc)}/mensagens`, { method: 'POST', body: { texto: 'assunto da filial B' } });

  const abrir = (de, com, tipo = 'unidade') => lia('/api/rede/chat/abrir', { method: 'POST', body: { tipo, de, com } });
  assert.equal((await abrir(B, C)).status, 403, 'na B ela é atendente: não abre conversa em nome da B');
  assert.equal((await lia(`/api/rede/chat/salas/${enc(bc)}/mensagens`)).status, 403, 'nem lê a conversa B ↔ C');
  assert.equal((await lia(`/api/rede/chat/salas/${enc(bc)}/mensagens`, { method: 'POST', body: { texto: 'oi' } })).status, 403, 'nem escreve nela');
  const contatos = await ok('/api/rede/chat/contatos', undefined, lia);
  assert.deepEqual(contatos.minhasUnidades.map((u) => u.id), [A], '"falar em nome de": só a A');
  assert.ok((await abrir(A, C)).status < 300, 'em nome da A (onde o cargo dá), abre');

  console.log('ok: chat com outras unidades vale só na unidade onde o cargo dá a permissão');
} finally {
  await stop();
}
