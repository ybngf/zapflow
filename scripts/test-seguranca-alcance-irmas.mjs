/**
 * Segurança: rotas irmãs da ficha respeitam o alcance do cargo.
 * Antes, "só os meus" levava 403 na ficha do cliente do colega, mas mexia no pedido, na
 * reunião, no funil, no pós-venda, no pacote e na negociação dele, criava proposta para
 * ele e lia campos, rastro e a busca da Consulta. Aqui a Vera (só os meus) tenta tudo isso
 * no cliente do Davi (403) e faz o mesmo no cliente dela (passa).
 *   node scripts/test-seguranca-alcance-irmas.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const amanha = new Date(Date.now() + 2 * 86400000).toISOString();
const hora = (h) => new Date(Date.parse(amanha) + h * 3600000).toISOString();
let h = 0;
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const base = cargos.find((c) => c.nome === 'Vendedor').permissoes;
  const MEUS = Object.fromEntries(['clientes', 'conversas', 'funil', 'propostas', 'contratos', 'processos', 'agenda'].map((m) => [m, 'meus']));
  const cargo = (
    await ok('/api/rede/cargos', {
      method: 'POST',
      body: { nome: 'Vendedor só meus (irmãs)', icone: 'handshake', cor: '#2563eb', permissoes: { ...base, nivel: 4, modulos: { ...base.modulos, contratos: ['ver', 'criar', 'editar'] }, alcance: MEUS } },
    })
  ).cargo;
  const pessoa = async (nome, email) => {
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargo.id }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    c.id = r.pessoa?.id || r.id || (await c('/api/auth/status')).json.user.id;
    return c;
  };
  const vera = await pessoa('Vera', 'vera@irmas.local');
  const davi = await pessoa('Davi', 'davi@irmas.local');

  // Dois clientes, cada um com pedido, reunião, pós-venda, pacote e negociação (o dono cria).
  const montar = async (nome, dono, fone) => {
    const c = await ok('/api/contacts', { method: 'POST', body: { name: nome, phone: fone, deal_value: 1000 } });
    await ok(`/api/contacts/${c.id}/vendedor`, { method: 'POST', body: { vendedor_id: dono.id, motivo: 'teste' } });
    const pedido = await ok('/api/orders', { method: 'POST', body: { contact_id: c.id, item_name: `Pedido ${nome}`, total_amount: 100 } });
    const reuniao = await ok('/api/meetings', { method: 'POST', body: { contact_id: c.id, title: `Reunião ${nome}`, scheduled_at: hora((h += 2)) } });
    const pv = await ok('/api/pos-venda', { method: 'POST', body: { cliente_id: c.id, tipo: 'retorno', titulo: `Retorno ${nome}`, data: amanha.slice(0, 10) } });
    const pac = await ok(`/api/contacts/${c.id}/pacotes`, { method: 'POST', body: { nome: `Pacote ${nome}`, total: 5 } });
    const neg = await ok('/api/negociacoes', { method: 'POST', body: { cliente_id: c.id, titulo: `Negociação ${nome}`, tipo: 'outro', valor_cents: 5000 } });
    const id = (x, ...k) => k.map((n) => x?.[n]).find(Boolean);
    return {
      c,
      pedido: id(pedido, 'id') || id(pedido?.order, 'id'),
      reuniao: id(reuniao, 'id') || id(reuniao?.meeting, 'id'),
      pv: id(pv, 'id') || id(pv?.posVenda, 'id') || id(pv?.item, 'id'),
      pacote: id(pac?.pacote, 'id'),
      neg: id(neg, 'id') || id(neg?.negociacao, 'id'),
    };
  };
  const doDavi = await montar('Cliente do Davi', davi, '5531966660001');
  const daVera = await montar('Cliente da Vera', vera, '5531966660002');
  for (const [k, v] of Object.entries(doDavi)) assert.ok(v, `montou ${k}`);

  const tentativas = (x) => [
    ['POST', '/api/kanban/move', { board: 'commercial', entityId: x.c.id, toStage: 'fechado' }],
    ['GET', `/api/kanban/history?entityId=${x.c.id}`],
    ['PATCH', `/api/orders/${x.pedido}`, { notes: 'mexido pela Vera' }],
    ['POST', '/api/orders', { contact_id: x.c.id, item_name: 'Pedido da Vera', total_amount: 1 }],
    ['PATCH', `/api/meetings/${x.reuniao}`, { title: 'Mexida pela Vera' }],
    ['GET', `/api/meetings/${x.reuniao}/history`],
    ['POST', '/api/proposals', { contact_id: x.c.id, title: 'Proposta da Vera', content_md: 'x', amount: 10 }],
    ['POST', '/api/pos-venda', { cliente_id: x.c.id, tipo: 'retorno', titulo: 'Da Vera', data: amanha.slice(0, 10) }],
    ['POST', `/api/pos-venda/${x.pv}/adiar`, { data: amanha.slice(0, 10) }],
    ['POST', `/api/pacotes/${x.pacote}/usar`, { nota: 'Vera' }],
    ['GET', `/api/negociacoes/${x.neg}`],
    ['PUT', `/api/negociacoes/${x.neg}`, { titulo: 'Trocada pela Vera' }],
    ['GET', `/api/campos/cliente/${x.c.id}`],
    ['GET', `/api/rastro/cliente/${x.c.id}`],
    ['GET', `/api/rastro/pedido/${x.pedido}`],
  ];

  const antes = await ok('/api/bootstrap');
  const retrato = (boot) => JSON.stringify({
    c: boot.contacts.find((c) => c.id === doDavi.c.id),
    o: boot.orders.filter((o) => o.contact_id === doDavi.c.id),
    m: boot.meetings?.filter((m) => m.contact_id === doDavi.c.id || m.contactId === doDavi.c.id),
    p: boot.proposals?.filter((x) => x.contact_id === doDavi.c.id).length,
  });
  // Cliente do Davi: tudo 403.
  for (const [method, p, body] of tentativas(doDavi)) {
    const r = await vera(p, { method, body });
    assert.equal(r.status, 403, `${method} ${p} no cliente do Davi → ${r.status} ${r.text.slice(0, 160)}`);
  }
  // Nada mudou no cliente do Davi (etapa, pedidos, reuniões, propostas).
  assert.equal(retrato(await ok('/api/bootstrap')), retrato(antes), 'cliente do Davi intacto');

  // Listas: só o dela.
  const busca = await ok('/api/consult/contacts?q=Cliente', undefined, vera);
  assert.deepEqual(busca.items.map((i) => i.name).sort(), ['Cliente da Vera'], 'busca da Consulta no alcance');
  const negs = await ok('/api/negociacoes', undefined, vera);
  assert.ok(!negs.negociacoes.some((n) => n.id === doDavi.neg), 'lista de negociações sem a do Davi');
  assert.ok(negs.negociacoes.some((n) => n.id === daVera.neg), 'com a dela');
  const hist = await ok('/api/kanban/history', undefined, vera);
  assert.ok(!hist.history.some((h) => h.entity_id === doDavi.c.id || h.entity_id === doDavi.pedido), 'histórico do funil sem o Davi');

  // Cliente da Vera: tudo passa (a trava não pegou o que é dela).
  for (const [method, p, body] of tentativas(daVera)) {
    const r = await vera(p, { method, body });
    assert.ok(r.status < 300, `${method} ${p} no cliente da Vera → ${r.status} ${r.text.slice(0, 200)}`);
  }

  // Dono vê e mexe em tudo.
  for (const [method, p, body] of tentativas(doDavi).filter(([m]) => m === 'GET')) {
    assert.ok((await api(p, { method, body })).status < 300, `dono: ${p}`);
  }
  console.log('ok: pedido, reunião, funil, pós-venda, pacote, negociação, campos, rastro e busca respeitam o alcance');
} finally {
  await stop();
}
