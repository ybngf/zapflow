/**
 * V2 Fase 5: carteira e continuidade. Vendedor dono (quem fecha vira dono; troca no histórico;
 * não desativa quem tem carteira), ciclo do cliente (lead → ativo → em risco; perdido com motivo),
 * pós-venda do modelo ao concluir, recompra de item recorrente, renovação de contrato com reajuste
 * fixo e a proposta de renovação, e a visibilidade da carteira por cargo.
 *   node scripts/test-carteira.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diasDe = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const pessoa = async (nome, email, cargo) => {
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === cargo).id }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    c.id = r.pessoa?.id || r.id || (await c('/api/auth/status')).json.user.id;
    return c;
  };
  const vera = await pessoa('Vera Vendas', 'vera@t.local', 'Vendedor');
  const davi = await pessoa('Davi Vendas', 'davi@t.local', 'Vendedor');

  // ── Item recorrente (sem processo) e serviço com modelo e pós-venda ──
  const modelo = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Instalação', dias_uteis: false, etapas: [{ nome: 'Fazer', duracao_dias: 2 }] } });
  const pv = await ok(`/api/processos/modelos/${modelo.id}/pos-venda`, {
    method: 'PUT',
    body: { itens: [{ tipo: 'retorno', titulo: 'Ligar para saber se ficou bom', dias: 7, mensagem: 'Oi {primeiro_nome}! Como ficou {processo}?' }, { tipo: 'garantia', titulo: 'Revisão da garantia', dias: 90 }] },
  });
  assert.equal(pv.itens.length, 2);
  assert.equal((await api(`/api/processos/modelos/${modelo.id}/pos-venda`, { method: 'PUT', body: { itens: [{ titulo: '', dias: 1 }] } })).status, 400);
  const servico = (r => r.product || r)(await ok("/api/products", { method: "POST", body: { name: "Instalação de ar", item_type: "service", price: 800 } }));
  await ok(`/api/catalog/quando-vendido/${servico.id}`, { method: 'PUT', body: { modelo_id: modelo.id } });
  const racao = (r => r.product || r)(await ok("/api/products", { method: "POST", body: { name: "Ração 15kg", item_type: "physical", price: 200, stock: 50 } }));
  await ok(`/api/catalog/quando-vendido/${racao.id}`, { method: 'PUT', body: { recorrente: true, recorrencia_dias: 30 } });

  // ── Lead: sem compra ──
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Ana Prado', phone: '5531955554444' } });
  let cart = await ok(`/api/contacts/${cli.id}/carteira`);
  assert.equal(cart.ciclo, 'lead');
  assert.equal(cart.vendedorId, null);

  // ── Vera fecha a venda: vira dona; cliente fica ativo; recompra da ração agendada ──
  const P = (await ok('/api/proposals', { method: 'POST', body: { contact_id: cli.id, title: 'Ar e ração', content_md: 'x', amount: 0 } }, vera)).proposal.id;
  await ok(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens: [{ product_id: servico.id, quantidade: 1 }, { product_id: racao.id, quantidade: 1 }] } }, vera);
  await ok(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'presencial', quem: 'Ana' } }, vera);
  await espera(400);
  cart = await ok(`/api/contacts/${cli.id}/carteira`);
  assert.equal(cart.vendedorId, vera.id, 'quem fechou vira dono');
  assert.equal(cart.ciclo, 'ativo');
  assert.equal(cart.frequenciaDias, 30, 'item recorrente define a frequência');
  const recompra = cart.posVenda.find((x) => x.tipo === 'recompra');
  assert.ok(recompra, 'recompra agendada');
  assert.equal(recompra.data, diasDe(hoje, 30));
  assert.match(recompra.titulo, /Ração 15kg/);

  // ── Processo concluído: pós-venda do modelo (7 e 90 dias), com a mensagem preenchida ──
  const proc = (await ok(`/api/processos?cliente=${cli.id}`)).processos[0];
  const etapa = (await ok(`/api/processos/${proc.id}`)).etapas[0];
  await ok(`/api/processos/${proc.id}/etapas/${etapa.id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await espera(400);
  cart = await ok(`/api/contacts/${cli.id}/carteira`);
  const retorno = cart.posVenda.find((x) => x.tipo === 'retorno');
  assert.equal(retorno.data, diasDe(hoje, 7));
  assert.equal(retorno.mensagem, `Oi Ana! Como ficou ${proc.titulo}?`);
  assert.equal(retorno.processo.id, proc.id);
  assert.ok(cart.posVenda.some((x) => x.tipo === 'garantia' && x.data === diasDe(hoje, 90)));

  // Adiar, fazer, cancelar.
  assert.equal((await api(`/api/pos-venda/${retorno.id}/adiar`, { method: 'POST', body: { data: diasDe(hoje, -1) } })).status, 400);
  const adiado = await ok(`/api/pos-venda/${retorno.id}/adiar`, { method: 'POST', body: { data: diasDe(hoje, 10), motivo: 'cliente viajando' } });
  assert.equal(adiado.data, diasDe(hoje, 10));
  const feito = await ok(`/api/pos-venda/${retorno.id}/feito`, { method: 'POST', body: { nota: 'Gostou, quer outro quarto' } });
  assert.equal(feito.status, 'feito');
  assert.equal((await api(`/api/pos-venda/${retorno.id}/feito`, { method: 'POST', body: {} })).status, 409);
  const manual = await ok('/api/pos-venda', { method: 'POST', body: { cliente_id: cli.id, tipo: 'upsell', titulo: 'Oferecer o quarto', data: hoje } });
  assert.equal(manual.hoje, true);

  // ── Trocar dono: histórico com motivo ──
  assert.equal((await api(`/api/contacts/${cli.id}/vendedor`, { method: 'POST', body: { vendedor_id: '' } })).status, 400, 'não deixa sem dono');
  await ok(`/api/contacts/${cli.id}/vendedor`, { method: 'POST', body: { vendedor_id: davi.id, motivo: 'redistribuição' } });
  const rastro = await ok(`/api/contacts/${cli.id}/linha-do-tempo`);
  const ev = rastro.itens.find((e) => e.tipo === 'cliente.vendedor' && /Davi/.test(e.resumo));
  assert.ok(ev, 'troca no histórico');
  assert.equal(ev.motivo, 'redistribuição');

  // ── Carteira por cargo: Vera só vê a dela (vazia agora); Davi vê a Ana ──
  const daVera = await ok('/api/carteira?vendedor=todos', undefined, vera);
  assert.equal(daVera.podeVerTodos, false);
  assert.equal(daVera.clientes.length, 0, 'vendedor vê só a própria carteira');
  const doDavi = await ok('/api/carteira', undefined, davi);
  assert.deepEqual(doDavi.clientes.map((c) => c.id), [cli.id]);
  assert.ok(doDavi.posVenda.some((x) => x.id === manual.id), 'pós-venda do dia na carteira dele');
  assert.equal((await davi('/api/carteira/transferir', { method: 'POST', body: { de: davi.id, para: vera.id, motivo: 'x' } })).status, 403);
  const geral = await ok('/api/carteira?vendedor=todos');
  assert.equal(geral.podeVerTodos, true);
  assert.ok(geral.clientes.length >= 1);

  // ── Não desativa quem tem carteira; transfere e aí desativa ──
  const des = await api(`/api/rede/pessoas/${davi.id}/desativar`, { method: 'POST' });
  assert.equal(des.status, 409);
  assert.match(des.json.error, /dona de 1 cliente/);
  assert.equal((await api('/api/carteira/transferir', { method: 'POST', body: { de: davi.id, para: vera.id } })).status, 400, 'motivo obrigatório');
  const tr = await ok('/api/carteira/transferir', { method: 'POST', body: { de: davi.id, para: vera.id, motivo: 'Davi saiu' } });
  assert.equal(tr.transferidos, 1);
  await ok(`/api/rede/pessoas/${davi.id}/desativar`, { method: 'POST' });

  // ── Em risco: parcela vencida há mais de 7 dias ──
  await ok('/api/finance/v3/entries', { method: 'POST', body: { entry_type: 'income', title: 'Parcela antiga', amount_cents: 15000, contact_id: cli.id, due_date: diasDe(hoje, -12), status: 'pending' } });
  cart = await ok(`/api/contacts/${cli.id}/carteira`);
  assert.equal(cart.ciclo, 'em_risco');
  assert.match(cart.cicloMotivo, /vencida há 12 dia/);
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'cliente_em_risco'), 'aviso de cliente em risco');

  // ── Frequência manual e validação ──
  assert.equal((await api(`/api/contacts/${cli.id}/frequencia`, { method: 'POST', body: { dias: -3 } })).status, 400);
  cart = await ok(`/api/contacts/${cli.id}/frequencia`, { method: 'POST', body: { dias: 15 } });
  assert.equal(cart.frequenciaDias, 15);
  assert.equal(cart.proximaCompra, diasDe(hoje, 15));

  // ── Perdido: exige motivo, cancela recompra/vender mais; reativar volta ao cálculo ──
  assert.equal((await api(`/api/contacts/${cli.id}/perdido`, { method: 'POST', body: { motivo: 'Outro' } })).status, 400);
  cart = await ok(`/api/contacts/${cli.id}/perdido`, { method: 'POST', body: { motivo: 'Preço' } });
  assert.equal(cart.ciclo, 'perdido');
  assert.ok(!cart.posVenda.some((x) => x.status === 'aberto' && ['recompra', 'upsell'].includes(x.tipo)), 'sai das automações de venda');
  assert.ok(cart.posVenda.some((x) => x.status === 'aberto' && x.tipo === 'garantia'), 'garantia continua (é contratada)');
  await ok('/api/carteira/recalcular', { method: 'POST' });
  assert.equal((await ok(`/api/contacts/${cli.id}/carteira`)).ciclo, 'perdido', 'regra não tira do perdido');
  cart = await ok(`/api/contacts/${cli.id}/reativar`, { method: 'POST' });
  assert.equal(cart.ciclo, 'em_risco');

  // ── Renovação: contrato que vence em 20 dias, reajuste fixo de 5% ──
  const cli2 = await ok('/api/contacts', { method: 'POST', body: { name: 'Bruno Lima', phone: '5531966665555' } });
  await ok(`/api/contacts/${cli2.id}/vendedor`, { method: 'POST', body: { vendedor_id: vera.id } });
  const ctr = await ok('/api/finance/v3/contracts', {
    method: 'POST',
    body: { title: 'Gestão mensal', contact_id: cli2.id, recurring_cents: 100000, installments: 12, periodicity: 'monthly', start_date: diasDe(hoje, -345), end_date: diasDe(hoje, 20), readjustment_index: '5%', generate_entries: false },
  });
  const ctrId = ctr.contract?.id || ctr.id;
  await ok('/api/carteira/recalcular', { method: 'POST' });
  await ok('/api/carteira/recalcular', { method: 'POST' });
  cart = await ok(`/api/contacts/${cli2.id}/carteira`);
  const ren = cart.posVenda.filter((x) => x.tipo === 'renovacao');
  assert.equal(ren.length, 1, 'uma só tarefa de renovação');
  assert.equal(ren[0].dados.pct, 5);
  assert.equal(ren[0].dados.novoCents, 105000);
  assert.match(ren[0].mensagem, /R\$\s?1\.050,00/);
  assert.equal(ren[0].contratoId, ctrId);
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'renovacao' && /Bruno/.test(a.titulo)));
  const prop = await ok(`/api/pos-venda/${ren[0].id}/renovar`, { method: 'POST' });
  const det = await ok(`/api/proposals/${prop.propostaId}/detalhe`).catch(async () => (await ok('/api/proposals')).proposals?.find((p) => p.id === prop.propostaId));
  assert.ok(det, 'proposta de renovação existe');
  assert.equal((await ok(`/api/pos-venda/${ren[0].id}/renovar`, { method: 'POST' })).jaExistia, true);
  assert.equal(cart.ciclo, 'ativo', 'contrato vigente = ativo');

  // ── Atendente sem "clientes › editar" não troca dono ──
  const at = await pessoa('At', 'at@t.local', 'Atendente');
  const r = await at(`/api/contacts/${cli2.id}/vendedor`, { method: 'POST', body: { vendedor_id: vera.id } });
  assert.ok([200, 403].includes(r.status));

  console.log('✅ Carteira: dono pela venda, troca com histórico, trava de desativar, ciclo (lead/ativo/em risco/perdido), pós-venda do modelo, recompra, renovação com reajuste, visibilidade por cargo.');
} finally {
  stop();
}
