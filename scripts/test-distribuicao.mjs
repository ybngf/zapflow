/**
 * Distribuição automática do atendimento: a conversa nova vai para quem do
 * setor está online e com menos conversas; ninguém online, fica na fila e sai
 * quando alguém fica disponível; cliente que volta cai com quem já atendia.
 *   node scripts/test-distribuicao.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente, base } = await startTestServer();
try {
  const A = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const atendente = cargos.find((c) => c.nome === 'Atendente').id;
  const pessoa = async (nome, email) => {
    const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: atendente }] } });
    assert.equal(r.status, 200, r.text);
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return { id: r.json.pessoa.id, c };
  };
  const ana = await pessoa('Ana', 'ana@t.local');
  const bia = await pessoa('Bia', 'bia@t.local');
  const caio = await pessoa('Caio', 'caio@t.local');

  await api('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const info = (await api('/api/whatsapp/webhook-info')).json;
  let n = 0;
  async function chega(nome, tel) {
    n += 1;
    tel = tel || `553177700${String(n).padStart(4, '0')}`;
    const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: tel, profile: { name: nome } }], messages: [{ from: tel, id: `wamid.d${n}`, text: { body: `oi ${n}` } }] } }] }] }) });
    assert.equal(r.status, 200, await r.text());
    return (await api('/api/contacts')).json.find((x) => x.phone === tel);
  }

  // Desligada: nada muda, a conversa cai na fila.
  assert.equal((await api('/api/conversas/distribuicao')).json.distribuicao.ligada, false);
  const antes = await chega('Antes');
  assert.equal(antes.atendente_id ?? null, null);

  // Só gestor liga; a fila parada sai na hora para quem está online.
  assert.equal((await ana.c('/api/conversas/distribuicao', { method: 'PATCH', body: { ligada: true } })).status, 403);
  await ana.c('/api/conversas/central'); // Ana online
  await bia.c('/api/conversas/central'); // Bia online (Caio não abriu)
  const liga = await api('/api/conversas/distribuicao', { method: 'PATCH', body: { ligada: true } });
  assert.equal(liga.status, 200, liga.text);
  assert.ok(liga.json.entregues >= 1);
  const dono = (await api('/api/contacts')).json.find((c) => c.id === antes.id).atendente_id;
  assert.ok([ana.id, bia.id].includes(dono), 'a fila parada foi para quem está online');

  // Equilíbrio: as novas vão para quem tem menos conversas; o Caio (offline) não recebe.
  const recebidas = { [ana.id]: 0, [bia.id]: 0, [caio.id]: 0 };
  recebidas[dono] += 1;
  for (let i = 0; i < 5; i++) {
    const c = await chega(`Cliente ${i}`);
    assert.ok(c.atendente_id, 'chegou e já tem atendente');
    recebidas[c.atendente_id] += 1;
  }
  assert.equal(recebidas[caio.id], 0, 'quem não está online não recebe');
  assert.equal(recebidas[ana.id], 3);
  assert.equal(recebidas[bia.id], 3, 'divide igual');

  // Ausente sai da roda; ficar disponível pega a fila.
  await ana.c('/api/conversas/presenca', { method: 'POST', body: { disponivel: false } });
  await bia.c('/api/conversas/presenca', { method: 'POST', body: { disponivel: false } });
  const parada = await chega('Parada');
  assert.equal(parada.atendente_id ?? null, null, 'ninguém online: fica na fila');
  await caio.c('/api/conversas/central');
  assert.equal((await api('/api/contacts')).json.find((c) => c.id === parada.id).atendente_id, caio.id, 'o Caio entrou e pegou');

  // Setor com gente fixa: só quem está nele recebe.
  await ana.c('/api/conversas/presenca', { method: 'POST', body: { disponivel: true } });
  const fin = (await api('/api/conversas/setores', { method: 'POST', body: { nome: 'Financeiro', membros: [ana.id] } })).json.setor;
  const doFin = await chega('Boleto');
  await api(`/api/conversas/${doFin.id}/atendimento`, { method: 'POST', body: { acao: 'setor', setorId: fin.id } });
  await api('/api/conversas/distribuicao', { method: 'PATCH', body: {} }); // reaplica
  assert.equal((await api('/api/contacts')).json.find((c) => c.id === doFin.id).atendente_id, ana.id, 'o Financeiro foi para a Ana, mesmo ela tendo mais conversas');

  // Cliente volta depois de finalizada: cai com quem já atendia (se online).
  await ana.c(`/api/conversas/${doFin.id}/atendimento`, { method: 'POST', body: { acao: 'finalizar' } });
  await new Promise((r) => setTimeout(r, 20));
  const volta = await chega('Boleto', doFin.phone);
  assert.equal(volta.atendente_id, ana.id);
  assert.equal(volta.finalizada_em ?? null, null, 'reabriu');

  // Limite por pessoa: cheia, não recebe mais.
  await api('/api/conversas/distribuicao', { method: 'PATCH', body: { limite: 1 } });
  const cheia = await chega('Cheia');
  assert.equal(cheia.atendente_id ?? null, null, 'todo mundo no limite: fica na fila');

  // A Central da rede mostra se está ligada.
  assert.equal((await api('/api/rede/whatsapp')).json.unidades.find((u) => u.id === A).distribuicao, true);
  console.log('✅ Distribuição automática: equilibrada entre quem está online, respeita setor, ausência, limite e volta para quem já atendia.');
} finally {
  stop();
}
