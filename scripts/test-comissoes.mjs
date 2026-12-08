/**
 * Comissão do vendedor: nasce quando o cliente paga a parcela do contrato que ele fechou,
 * com o percentual da pessoa (ou o padrão); estorno diminui; pagar lança a despesa;
 * o vendedor vê só as próprias.
 *   node scripts/test-comissoes.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Vera Vendas', email: 'vd@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === 'Vendedor').id }] } });
  const vd = novoCliente();
  await vd.entrar('vd@t.local', 'SenhaForte123');
  const vendedorId = (await vd('/api/auth/status')).json.user.id;

  // Vera fecha um contrato de R$ 3.000 em 3 parcelas.
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Caio', phone: '5531966665555' } });
  const prop = await ok('/api/proposals', { method: 'POST', body: { contact_id: cli.id, title: 'Consultoria', content_md: 'x', amount: 3000 } }, vd);
  const P = prop.proposal?.id || prop.id;
  await ok(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens: [{ nome: 'Consultoria', preco_unit_cents: 300000 }] } }, vd);
  await ok(`/api/proposals/${P}/condicoes`, { method: 'PATCH', body: { cond_parcelas: 3, cond_periodicidade: 'monthly' } }, vd);
  const contrato = (await ok(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'presencial' } }, vd)).contrato;
  const parcelas = (await ok(`/api/contratos/${contrato.id}`)).parcelas;
  assert.equal(parcelas.length, 3);

  // Sem percentual (padrão 0): pagar não gera comissão.
  await ok(`/api/finance/v3/entries/${parcelas[0].id}/payment`, { method: 'POST', body: {} });
  assert.equal((await ok('/api/comissoes')).itens.length, 0, 'sem percentual, sem comissão');

  // Vera com 10%: a próxima parcela paga gera R$ 100. A primeira, já paga, também entra (apuração).
  assert.equal((await vd(`/api/comissoes/pessoa/${vendedorId}`, { method: 'PUT', body: { pct: 10 } })).status, 403, 'vendedor não define o próprio %');
  await ok(`/api/comissoes/pessoa/${vendedorId}`, { method: 'PUT', body: { pct: '10' } });
  await ok(`/api/finance/v3/entries/${parcelas[1].id}/payment`, { method: 'POST', body: {} });
  let c = await ok('/api/comissoes');
  assert.equal(c.itens.length, 2);
  assert.ok(c.itens.every((i) => i.valorCents === 10000 && i.pct === 10 && i.vendedorId === vendedorId));
  assert.equal(c.porVendedor[0].aPagarCents, 20000);
  assert.equal((await ok('/api/comissoes')).itens.length, 2, 'apurar de novo não duplica');

  // Estorno parcial da 2ª parcela (R$ 400): a comissão a pagar cai para R$ 60.
  await ok(`/api/finance/v3/entries/${parcelas[1].id}/refund`, { method: 'POST', body: { amount_cents: 40000 } });
  c = await ok('/api/comissoes');
  const daSegunda = c.itens.find((i) => i.baseCents === 60000);
  assert.ok(daSegunda, 'base caiu para R$ 600');
  assert.equal(daSegunda.valorCents, 6000);

  // Vendedor vê só as dele e não paga.
  const minhas = await ok('/api/comissoes', undefined, vd);
  assert.equal(minhas.gestor, false);
  assert.equal(minhas.itens.length, 2);
  assert.equal((await vd('/api/comissoes/pagar', { method: 'POST', body: { ids: [daSegunda.id] } })).status, 403);

  // Pagar: marca e lança a despesa no Financeiro.
  const ids = c.itens.filter((i) => i.status === 'a_pagar').map((i) => i.id);
  const pg = await ok('/api/comissoes/pagar', { method: 'POST', body: { ids } });
  assert.equal(pg.totalCents, 16000);
  assert.ok(pg.despesaId);
  assert.equal((await api('/api/comissoes/pagar', { method: 'POST', body: { ids } })).status, 409, 'não paga duas vezes');
  c = await ok('/api/comissoes?status=paga');
  assert.equal(c.itens.length, 2);

  // Estorno depois de paga: nasce comissão negativa (desconta da próxima).
  await ok(`/api/finance/v3/entries/${parcelas[0].id}/refund`, { method: 'POST', body: { amount_cents: 100000 } });
  c = await ok('/api/comissoes?status=a_pagar');
  assert.equal(c.itens.length, 1);
  assert.equal(c.itens[0].valorCents, -10000);

  // Cancelar exige motivo e não volta na próxima apuração.
  await ok(`/api/finance/v3/entries/${parcelas[2].id}/payment`, { method: 'POST', body: {} });
  const nova = (await ok('/api/comissoes?status=a_pagar')).itens.find((i) => i.valorCents === 10000);
  assert.equal((await api(`/api/comissoes/${nova.id}/cancelar`, { method: 'POST', body: {} })).status, 400);
  await ok(`/api/comissoes/${nova.id}/cancelar`, { method: 'POST', body: { motivo: 'acordo com a Vera' } });
  assert.equal((await ok('/api/comissoes?status=a_pagar')).itens.length, 1, 'só a negativa; a cancelada não volta');

  console.log('✅ Comissões: nasce com o pagamento, % da pessoa, estorno desconta, pagar lança despesa, cancelar com motivo, vendedor vê só as dele.');
} finally {
  stop();
}
