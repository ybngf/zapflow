/**
 * Nota interna: recado da equipe dentro da conversa, que o cliente nunca vê.
 *   node scripts/test-notas-internas.mjs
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

  const contato = (await api('/api/contacts', { method: 'POST', body: { name: 'Cliente Nota', phone: '5531966665555' } })).json;
  const rota = `/api/contacts/${contato.id}`;

  // A Ana responde e vira a responsável; depois deixa uma nota.
  assert.equal((await ana.c(`${rota}/send`, { method: 'POST', body: { text: 'Oi, tudo bem?' } })).status, 200);
  const nota = await ana.c(`${rota}/notas`, { method: 'POST', body: { texto: 'Cliente pediu desconto; falar com o gestor antes.' } });
  assert.equal(nota.status, 201, nota.text);

  // Vazia ou longa demais: recusada.
  assert.equal((await ana.c(`${rota}/notas`, { method: 'POST', body: { texto: '   ' } })).status, 400);
  assert.equal((await ana.c(`${rota}/notas`, { method: 'POST', body: { texto: 'x'.repeat(4001) } })).status, 400);

  // Na tela da equipe (?notas=1) a nota aparece na linha do tempo, depois da mensagem, com o nome de quem escreveu.
  const tela = (await ana.c(`${rota}/messages?notas=1`)).json;
  const naTela = tela.find((m) => m.id === nota.json.id);
  assert.ok(naTela, 'a nota aparece para a equipe');
  assert.equal(naTela.sender, 'note');
  assert.equal(naTela.agent_name, 'Ana');
  assert.ok(tela.findIndex((m) => m.body === 'Oi, tudo bem?') < tela.indexOf(naTela), 'ordem do tempo');

  // Sem o parâmetro (integrações, MCP, histórico da IA): nenhuma nota.
  const semNotas = (await api(`${rota}/messages`)).json;
  assert.ok(!semNotas.some((m) => m.sender === 'note' || /desconto/.test(m.body)), 'a nota não vaza para quem lê só as mensagens');

  // A nota não vira mensagem: não sai pelo WhatsApp nem mexe no "última mensagem" do contato.
  const doContato = (await api('/api/contacts')).json.find((c) => c.id === contato.id);
  assert.ok(!JSON.stringify(doContato).includes('desconto'), 'a nota não aparece no resumo do contato');

  // A Bia não abre a conversa da Ana: também não lê nem escreve nota nela.
  assert.equal((await bia.c(`${rota}/messages?notas=1`)).status, 403);
  assert.equal((await bia.c(`${rota}/notas`, { method: 'POST', body: { texto: 'intrusa' } })).status, 403);
  assert.equal((await bia.c(`${rota}/notas/${nota.json.id}`, { method: 'DELETE' })).status, 403);

  // O dono (vê todas as conversas) apaga a nota de outra pessoa; a Ana apaga a própria.
  const outra = await ana.c(`${rota}/notas`, { method: 'POST', body: { texto: 'segunda nota' } });
  const apagaDono = await api(`${rota}/notas/${outra.json.id}`, { method: "DELETE" });
  assert.equal(apagaDono.status, 200, apagaDono.text);
  assert.equal((await ana.c(`${rota}/notas/${nota.json.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await ana.c(`${rota}/notas/${nota.json.id}`, { method: 'DELETE' })).status, 404);
  assert.ok(!(await ana.c(`${rota}/messages?notas=1`)).json.some((m) => m.sender === 'note'), 'notas apagadas somem');

  console.log('✅ Nota interna: só a equipe vê, não vaza para integrações nem para o WhatsApp, respeita o dono da conversa.');
} finally {
  stop();
}
