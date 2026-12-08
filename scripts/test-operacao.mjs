/**
 * Andar da rede: placar das unidades, fila única de conversas e meta do mês.
 * O dono vê todas as unidades; a atendente, só a dela e só o que o cargo deixa.
 *   node scripts/test-operacao.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, base, stop, novoCliente } = await startTestServer();
try {
  const na = (u) => ({ 'x-zapflow-unidade': u });
  const rede = (await api('/api/rede')).json;
  const A = rede.unidadeAtual.id;
  const nova = await api('/api/rede/unidades', { method: 'POST', body: { empresaId: rede.empresaAtual.id, nome: 'Filial Sul', cidade: 'Curitiba', uf: 'PR' } });
  assert.equal(nova.status, 200, nova.text);
  const B = nova.json.unidade.id;

  const antes = (await api('/api/rede/operacao/placar')).json.unidades.find((u) => u.id === A).esperando;

  // Mensagem chegando de verdade, pelo webhook de cada unidade (sem resposta automática).
  let n = 0;
  async function chega(unidade, nome, texto) {
    await api('/api/settings/auto-reply', { method: 'POST', headers: na(unidade), body: { enabled: false } });
    const info = (await api('/api/whatsapp/webhook-info', { headers: na(unidade) })).json;
    n += 1;
    const tel = `554199900${String(n).padStart(4, '0')}`;
    const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: tel, profile: { name: nome } }], messages: [{ from: tel, id: `wamid.${n}`, text: { body: texto } }] } }] }] }),
    });
    assert.equal(r.status, 200, await r.text());
    const c = (await api('/api/contacts', { headers: na(unidade) })).json.find((x) => x.phone === tel);
    assert.ok(c, `contato ${nome} criado na unidade certa`);
    return c;
  }
  const ana = await chega(A, 'Ana da Matriz', 'Oi, quanto custa?');
  await chega(A, 'Beto da Matriz', 'Tem horário amanhã?');
  const caio = await chega(B, 'Caio da Filial', 'Vocês entregam em Curitiba?');

  // Placar do dono: as duas unidades, com quem está esperando.
  const placar = await api('/api/rede/operacao/placar?periodo=hoje');
  assert.equal(placar.status, 200, placar.text);
  const linha = (id) => placar.json.unidades.find((u) => u.id === id);
  assert.equal(linha(A).esperando, antes + 2);
  assert.equal(linha(B).esperando, 1);
  assert.equal(linha(B).semDono, 1);
  assert.deepEqual(linha(B).whatsapp, { total: 0, conectados: 0 }, 'unidade sem número aparece como sem número');
  assert.ok(linha(B).alertas.some((a) => a.tipo === 'fila'), 'conversa sem atendente vira alerta');

  // Fila única do dono: conversas das duas unidades, da mais antiga para a mais nova.
  const fila = (await api('/api/rede/operacao/fila')).json;
  const nossos = fila.itens.filter((i) => /da (Matriz|Filial)$/.test(i.nome));
  assert.deepEqual(nossos.map((i) => i.nome), ['Ana da Matriz', 'Beto da Matriz', 'Caio da Filial']);
  assert.equal(nossos[2].unidadeId, B);
  assert.equal(fila.total, antes + 3);

  // Respondeu: sai da fila e entra no tempo de resposta.
  assert.equal((await api(`/api/contacts/${caio.id}/send`, { method: 'POST', headers: na(B), body: { text: 'Entregamos sim!' } })).status, 200);
  const fila2 = (await api('/api/rede/operacao/fila')).json;
  assert.ok(!fila2.itens.some((i) => i.contatoId === caio.id), 'respondida sai da fila');
  const linhaB = (await api('/api/rede/operacao/placar')).json.unidades.find((u) => u.id === B);
  assert.equal(linhaB.esperando, 0);
  assert.notEqual(linhaB.respostaMin, null, 'tempo de resposta medido');

  // Atendente só da Matriz: vê a Matriz e nada da Filial.
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const atendenteCargo = cargos.find((c) => c.nome === 'Atendente').id;
  const p = await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Duda', email: 'duda@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: atendenteCargo }] } });
  assert.equal(p.status, 200, p.text);
  const duda = novoCliente();
  assert.equal((await duda.entrar('duda@t.local', 'SenhaForte123')).status, 200);
  const placarDuda = (await duda('/api/rede/operacao/placar')).json;
  assert.deepEqual(placarDuda.unidades.map((u) => u.id), [A], 'atendente só vê a unidade dela no placar');
  const filaDuda = (await duda('/api/rede/operacao/fila')).json;
  assert.ok(filaDuda.itens.every((i) => i.unidadeId === A), 'atendente só vê a fila da unidade dela');
  assert.ok(!JSON.stringify(filaDuda).includes('Caio'), 'nada da Filial vaza para a atendente');

  // Meta do mês: o dono define, a atendente não.
  assert.equal((await duda(`/api/rede/operacao/meta/${A}`, { method: 'PATCH', body: { valor: 1000 } })).status, 403);
  assert.equal((await duda(`/api/rede/operacao/meta/${B}`, { method: 'PATCH', body: { valor: 1000 } })).status, 403);
  assert.equal((await api(`/api/rede/operacao/meta/${A}`, { method: 'PATCH', body: { valor: 50000 } })).status, 200);
  assert.equal((await api('/api/rede/operacao/placar')).json.unidades.find((u) => u.id === A).meta, 50000);

  // A Ana continua na fila até alguém responder.
  assert.ok(fila2.itens.some((i) => i.contatoId === ana.id));
  console.log('✅ Operação da rede: placar, fila única e meta, cada um vendo só as próprias unidades.');
} finally {
  stop();
}
