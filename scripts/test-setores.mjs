/**
 * Setores do atendimento (como no Pulso): cada conversa pode ir para um setor;
 * a fila de um setor só é pega por quem atende nele; dá para finalizar, e a
 * conversa reabre sozinha quando o cliente volta. A Central da rede mostra o
 * WhatsApp de cada unidade.
 *   node scripts/test-setores.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente, base } = await startTestServer();
try {
  const rede = (await api('/api/rede')).json;
  const A = rede.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const cargo = (n) => cargos.find((c) => c.nome === n).id;
  const pessoa = async (nome, email, cargoNome) => {
    const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargo(cargoNome) }] } });
    assert.equal(r.status, 200, r.text);
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return { id: r.json.pessoa.id, c };
  };
  const ana = await pessoa('Ana', 'ana@t.local', 'Atendente');
  const bia = await pessoa('Bia', 'bia@t.local', 'Atendente');

  await api('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const info = (await api('/api/whatsapp/webhook-info')).json;
  let n = 0;
  async function chega(nome, texto, tel) {
    n += 1;
    tel = tel || `553188800${String(n).padStart(4, '0')}`;
    const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: tel, profile: { name: nome } }], messages: [{ from: tel, id: `wamid.s${n}`, text: { body: texto } }] } }] }] }) });
    assert.equal(r.status, 200, await r.text());
    return (await api('/api/contacts')).json.find((x) => x.phone === tel);
  }
  const b0 = (await api('/api/conversas/central')).json;
  const caio = await chega('Caio', 'Quanto custa?');
  const duda = await chega('Duda', 'Quero pagar o boleto');

  // Só quem vê todas organiza setores; e só entra quem atende na unidade.
  assert.equal((await ana.c('/api/conversas/setores', { method: 'POST', body: { nome: 'Vendas' } })).status, 403);
  const vendas = await api('/api/conversas/setores', { method: 'POST', body: { nome: 'Vendas', membros: [ana.id] } });
  assert.equal(vendas.status, 200, vendas.text);
  const fin = (await api('/api/conversas/setores', { method: 'POST', body: { nome: 'Financeiro', membros: [bia.id] } })).json.setor;
  assert.equal((await api('/api/conversas/setores', { method: 'POST', body: { nome: 'X', membros: ['ninguem'] } })).status, 400);

  // Central da unidade: tudo sem setor e esperando.
  let central = (await api('/api/conversas/central')).json;
  assert.equal(central.esperando, b0.esperando + 2);
  assert.equal(central.naFila, b0.naFila + 2);
  assert.equal(central.setores.find((s) => s.id === null).esperando, b0.esperando + 2);

  // A conversa da Duda vai para o Financeiro: some da fila da Ana e aparece na da Bia.
  const mv = await ana.c(`/api/conversas/${duda.id}/atendimento`, { method: 'POST', body: { acao: 'setor', setorId: fin.id } });
  assert.equal(mv.status, 200, mv.text);
  const anaVe = (await ana.c('/api/conversas/central')).json;
  assert.equal(anaVe.esperando, b0.esperando + 1, 'a Ana não vê a fila do Financeiro');
  const biaVe = (await bia.c('/api/conversas/central')).json;
  assert.equal(biaVe.setores.find((s) => s.id === fin.id).esperando, 1);
  const barrada = await ana.c(`/api/contacts/${duda.id}/messages`);
  assert.equal(barrada.status, 403);
  assert.equal(barrada.json.code, 'CONVERSA_DE_OUTRO_SETOR');
  assert.equal((await ana.c(`/api/conversas/${duda.id}/atendimento`, { method: 'POST', body: { acao: 'assumir' } })).status, 403);
  assert.equal((await bia.c(`/api/conversas/${duda.id}/atendimento`, { method: 'POST', body: { acao: 'assumir' } })).status, 200, 'a Bia, do Financeiro, assume');
  // O dono vê tudo.
  central = (await api('/api/conversas/central')).json;
  assert.equal(central.emAtendimento, b0.emAtendimento + 1);
  assert.equal(central.setores.find((s) => s.id === fin.id).emAtendimento, 1);

  // Online: quem abriu a Central agora está online; "indisponível" sai.
  assert.ok(central.equipe.find((p) => p.id === bia.id).online, 'Bia online');
  await bia.c('/api/conversas/presenca', { method: 'POST', body: { disponivel: false } });
  central = (await api('/api/conversas/central')).json;
  assert.equal(central.equipe.find((p) => p.id === bia.id).online, false);

  // Finalizar: sai das abertas; o cliente escreve de novo e reabre sozinha.
  assert.equal((await bia.c(`/api/conversas/${duda.id}/atendimento`, { method: 'POST', body: { acao: 'finalizar' } })).status, 200);
  central = (await api('/api/conversas/central')).json;
  assert.equal(central.esperando, b0.esperando + 1);
  assert.equal(central.finalizadasHoje, 1);
  await new Promise((r) => setTimeout(r, 20));
  await chega('Duda', 'Esqueci uma coisa', duda.phone);
  central = (await api('/api/conversas/central')).json;
  assert.equal(central.esperando, b0.esperando + 2, 'voltou a escrever, reabriu');
  assert.equal(central.setores.find((s) => s.id === fin.id).esperando, 1, 'e continua no setor dela');

  // Apagar o setor devolve as conversas para "Sem setor".
  assert.equal((await api(`/api/conversas/setores/${fin.id}`, { method: 'DELETE' })).status, 200);
  assert.ok(!(await api('/api/contacts')).json.find((c) => c.id === duda.id).setor_id);

  // Central da rede: WhatsApp de cada unidade.
  const wa = (await api('/api/rede/whatsapp')).json;
  const u = wa.unidades.find((x) => x.id === A);
  assert.ok(u && Array.isArray(u.numeros) && u.esperando === b0.esperando + 2, JSON.stringify(u));
  const daAna = (await ana.c('/api/rede/whatsapp')).json.unidades;
  assert.deepEqual(daAna.map((x) => x.id), [A], 'a Ana só vê a unidade dela');
  assert.equal(caio.setor_id ?? null, null);

  console.log('✅ Setores: fila por setor, quem está online, finalizar e reabrir, e o WhatsApp de cada unidade na Central.');
} finally {
  stop();
}
