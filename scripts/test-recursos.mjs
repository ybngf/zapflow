/**
 * V2 Fase 4: recursos do processo. Materiais da venda (reserva e falta), compra ligada à etapa
 * (trava quando atrasa, destrava e reserva quando chega), parcela liberada pela etapa, baixa do
 * estoque, custo real e margem, "quando é vendido" no catálogo e permissões.
 *   node scripts/test-recursos.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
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
const produto = async (body) => {
  const r = await ok('/api/products', { method: 'POST', body });
  return r.product || r;
};
const estoque = async (id) => (await ok(`/api/catalog/v3/products/${id}`)).product || (await ok(`/api/catalog/v3/products/${id}`));
try {
  // ── Catálogo: piso (10 em estoque), argamassa (0), um serviço com composição ──
  const piso = await produto({ name: 'Piso porcelanato', item_type: 'raw_material', stock: 10, cost: 50, price: 90, unit: 'un' });
  const argamassa = await produto({ name: 'Argamassa', item_type: 'raw_material', stock: 0, cost: 30, price: 45, unit: 'un' });
  const servico = await produto({ name: 'Instalação de piso', item_type: 'composite', price: 3000 });
  await ok(`/api/catalog/v3/products/${servico.id}/components`, { method: 'PUT', body: { components: [{ component_product_id: piso.id, quantity: 6 }, { component_product_id: argamassa.id, quantity: 2 }] } });
  const fornecedor = await ok('/api/suppliers', { method: 'POST', body: { name: 'Casa do Construtor', phone: '5531900001111' } });
  await ok(`/api/catalog/v3/products/${argamassa.id}/suppliers`, { method: 'POST', body: { supplier_id: fornecedor.id, purchase_price: 28, lead_time_days: 3, is_preferred: true } });

  const modelo = await ok('/api/processos/modelos', {
    method: 'POST',
    body: { nome: 'Instalação', dias_uteis: false, etapas: [{ nome: 'Preparação', duracao_dias: 2 }, { nome: 'Assentamento', duracao_dias: 3 }, { nome: 'Acabamento', duracao_dias: 2 }] },
  });

  // "Quando é vendido": liga o modelo, marca recorrência; mostra materiais e fornecedores.
  let qv = await ok(`/api/catalog/quando-vendido/${servico.id}`);
  assert.equal(qv.materiais.length, 2);
  assert.equal(qv.modelo, null);
  qv = await ok(`/api/catalog/quando-vendido/${servico.id}`, { method: 'PUT', body: { modelo_id: modelo.id, recorrente: true, recorrencia_dias: 365 } });
  assert.equal(qv.modelo.id, modelo.id);
  assert.equal(qv.recorrente, true);
  assert.equal(qv.recorrenciaDias, 365);
  assert.equal((await api(`/api/catalog/quando-vendido/${servico.id}`, { method: 'PUT', body: { recorrente: true, recorrencia_dias: 0 } })).status, 400);

  // ── Venda: proposta com 2 parcelas → contrato → processo com materiais ──
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Rui Andrade', phone: '5531944443333' } });
  const P = (await ok('/api/proposals', { method: 'POST', body: { contact_id: cli.id, title: 'Piso da sala', content_md: 'Piso', amount: 0 } })).proposal.id;
  await ok(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens: [{ product_id: servico.id, quantidade: 1 }] } });
  await ok(`/api/proposals/${P}/condicoes`, { method: 'PATCH', body: { cond_parcelas: 2, prazo_entrega: diasDe(hoje, 60) } });
  const aceite = await ok(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'presencial', quem: 'Rui' } });
  await espera(300);
  const proc = (await ok(`/api/processos?cliente=${cli.id}`)).processos?.find((p) => p.contratoId === aceite.contrato.id) || (await ok('/api/processos')).processos.find((p) => p.contratoId === aceite.contrato.id);
  assert.ok(proc, 'processo aberto pela venda');
  let mats = (await ok(`/api/processos/${proc.id}/materiais`)).materiais;
  const mPiso = mats.find((m) => m.productId === piso.id);
  const mArg = mats.find((m) => m.productId === argamassa.id);
  assert.equal(mPiso.quantidade, 6);
  assert.equal(mPiso.reservado, 6, 'piso reservado do estoque');
  assert.equal(mPiso.status, 'reservado');
  assert.equal(mArg.status, 'faltando');
  assert.equal(mArg.falta, 2);
  let pisoProd = await estoque(piso.id);
  assert.equal(Number(pisoProd.reserved_stock), 6, 'estoque mostra a reserva');
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'falta_material' && /Argamassa: faltam 2/.test(a.texto)));

  // ── Compra sugerida e ligada à etapa Assentamento ──
  const processo = await ok(`/api/processos/${proc.id}`);
  const [prep, assent, acab] = processo.etapas;
  let compras = await ok(`/api/processos/${proc.id}/compras`);
  assert.equal(compras.sugestao.fornecedores[0].fornecedorId, fornecedor.id);
  assert.equal(compras.sugestao.fornecedores[0].itens[0].custoUnitCents, 2800);
  // Material que falta passa a ser da etapa Assentamento (baixa quando ela concluir).
  await ok(`/api/processos/${proc.id}/materiais/${mArg.id}`, { method: 'POST', body: { etapa_id: assent.id } });
  await ok(`/api/processos/${proc.id}/materiais/${mPiso.id}`, { method: 'POST', body: { etapa_id: assent.id } });
  const compra = await ok(`/api/processos/${proc.id}/compras`, {
    method: 'POST',
    body: { supplier_id: fornecedor.id, etapa_id: assent.id, previsto_em: diasDe(hoje, -1), itens: compras.sugestao.fornecedores[0].itens.map((i) => ({ product_id: i.productId, quantidade: i.quantidade, custo_unit_cents: i.custoUnitCents })) },
  });
  assert.equal(compra.totalCents, 5600);
  const depois = await ok(`/api/processos/${proc.id}/compras`);
  assert.equal(depois.sugestao.fornecedores.length, 0, 'o que já foi pedido sai da sugestão');
  assert.equal((await ok(`/api/processos/${proc.id}/materiais`)).materiais.find((m) => m.productId === argamassa.id).aCaminho, 2);
  assert.equal(compra.etapa, 'Assentamento');

  // Passou da data e não chegou: a etapa trava por fornecedor (uma vez) e avisa.
  compras = await ok(`/api/processos/${proc.id}/compras`);
  assert.equal(compras.compras[0].travouEtapa, true);
  let p = await ok(`/api/processos/${proc.id}`);
  assert.equal(p.etapas[1].status, 'bloqueada');
  assert.equal(p.etapas[1].bloqueio_tipo, 'fornecedor');
  assert.match(p.etapas[1].bloqueio_motivo, /Esperando a compra de Casa do Construtor/);
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'compra_atrasada'));

  // Nova data do fornecedor no futuro destrava; mas a etapa não conclui antes de a compra chegar.
  await ok(`/api/processos/${proc.id}/compras/${compra.id}/previsao`, { method: 'POST', body: { previsto_em: diasDe(hoje, 2), motivo: 'Fornecedor ligou' } });
  p = await ok(`/api/processos/${proc.id}`);
  assert.notEqual(p.etapas[1].status, 'bloqueada', 'destravou com a nova data');
  await ok(`/api/processos/${proc.id}/etapas/${prep.id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  const tenta = await api(`/api/processos/${proc.id}/etapas/${assent.id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  assert.equal(tenta.status, 409);
  assert.match(tenta.text, /Esperando a compra de Casa do Construtor/);

  // ── Parcela por etapa: a 2ª parcela só vence quando "Acabamento" concluir (+5 dias) ──
  let din = await ok(`/api/processos/${proc.id}/dinheiro`);
  assert.equal(din.vendidoCents, 300000);
  assert.equal(din.parcelas.length, 2);
  const segunda = din.parcelas[1];
  assert.equal((await api(`/api/processos/${proc.id}/dinheiro/parcelas/${segunda.id}`, { method: 'POST', body: { etapa_id: prep.id } })).status, 409, 'etapa já concluída');
  const ligada = await ok(`/api/processos/${proc.id}/dinheiro/parcelas/${segunda.id}`, { method: 'POST', body: { etapa_id: acab.id, dias: 5 } });
  assert.equal(ligada.status, 'planned');
  assert.equal(ligada.etapa, 'Acabamento');

  // ── Compra chega: entra no estoque, reserva para o processo e a etapa pode seguir ──
  await ok(`/api/catalog/v3/purchase-orders/${compra.id}/receive`, { method: 'POST', body: {} });
  mats = (await ok(`/api/processos/${proc.id}/materiais`)).materiais;
  assert.equal(mats.find((m) => m.productId === argamassa.id).status, 'reservado', 'chegou e reservou');
  assert.equal(mats.find((m) => m.productId === argamassa.id).custoUnitCents, 2800, 'custo da compra');
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'compra_chegou'));
  const tl = (await ok(`/api/contacts/${cli.id}/linha-do-tempo?limite=200`)).itens;
  assert.ok(tl.some((e) => e.tipo === 'compra.recebida' && /reservado: Argamassa/.test(e.resumo)));

  // Conclui o Assentamento: baixa no estoque do piso e da argamassa.
  await ok(`/api/processos/${proc.id}/etapas/${assent.id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await espera(300);
  mats = (await ok(`/api/processos/${proc.id}/materiais`)).materiais;
  assert.ok(mats.every((m) => m.status === 'usado'), JSON.stringify(mats.map((m) => m.status)));
  pisoProd = await estoque(piso.id);
  assert.equal(Number(pisoProd.stock), 4, '10 - 6 usados');
  assert.equal(Number(pisoProd.reserved_stock), 0);
  const argProd = await estoque(argamassa.id);
  assert.equal(Number(argProd.stock), 0, 'comprou 2, usou 2');

  // Despesa do processo e custo real.
  assert.equal((await api(`/api/processos/${proc.id}/dinheiro/despesas`, { method: 'POST', body: { titulo: 'Frete', valor_cents: 0 } })).status, 400);
  await ok(`/api/processos/${proc.id}/dinheiro/despesas`, { method: 'POST', body: { titulo: 'Frete', valor_cents: 4000, pago: true } });
  din = await ok(`/api/processos/${proc.id}/dinheiro`);
  assert.equal(din.custo.materiaisCents, 6 * 5000 + 2 * 2800, 'materiais: piso a R$50 + argamassa a R$28');
  assert.equal(din.custo.despesasCents, 4000);
  assert.equal(din.custoRealCents, 35600 + 4000);
  assert.equal(din.margemCents, 300000 - 39600);
  assert.equal(din.margemPct, 86.8);
  assert.ok(din.custoPrevistoCents > 0, 'custo previsto da fotografia da venda');

  // Conclui o Acabamento: parcela liberada, vence em hoje + 5.
  await ok(`/api/processos/${proc.id}/etapas/${acab.id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await espera(300);
  din = await ok(`/api/processos/${proc.id}/dinheiro`);
  const liberada = din.parcelas.find((f) => f.id === segunda.id);
  assert.equal(liberada.status, 'pending');
  assert.equal(liberada.vencimento, diasDe(hoje, 5));
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'parcela_liberada'));
  assert.equal((await ok(`/api/processos/${proc.id}`)).status, 'concluido');

  // ── Processo cancelado devolve a reserva ──
  const proc2 = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: modelo.id, inicio: hoje } });
  await ok(`/api/processos/${proc2.id}/materiais`, { method: 'POST', body: { product_id: piso.id, quantidade: 3 } });
  assert.equal(Number((await estoque(piso.id)).reserved_stock), 3);
  const muito = await ok(`/api/processos/${proc2.id}/materiais`, { method: 'POST', body: { product_id: piso.id, quantidade: 5 } });
  assert.equal(muito.falta, 4, 'só 1 livre: faltam 4');
  await ok(`/api/processos/${proc2.id}/acao`, { method: 'POST', body: { acao: 'cancelar', motivo: 'Cliente desistiu' } });
  await espera(300);
  assert.equal(Number((await estoque(piso.id)).reserved_stock), 0, 'reserva devolvida');
  assert.equal(Number((await estoque(piso.id)).stock), 4, 'nada consumido');

  // ── Permissões: Atendente não vê dinheiro nem compra; Financeiro não mexe em materiais ──
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const pessoa = async (nome, email, cargo) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === cargo).id }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    return c;
  };
  const at = await pessoa('At', 'at@t.local', 'Atendente');
  assert.equal((await at(`/api/processos/${proc.id}/dinheiro`)).status, 403, 'Atendente não vê margem');
  assert.equal((await at(`/api/processos/${proc.id}/compras`, { method: 'POST', body: {} })).status, 403, 'Atendente não compra');
  const fin = await pessoa('Fin', 'fin@t.local', 'Financeiro');
  assert.equal((await fin(`/api/processos/${proc.id}/dinheiro`)).status, 200);
  assert.equal((await fin(`/api/processos/${proc2.id}/materiais`, { method: 'POST', body: { product_id: piso.id, quantidade: 1 } })).status, 403);

  console.log('✅ Recursos: materiais da venda (reserva/falta), compra ligada à etapa (trava, destrava, reserva), parcela por etapa, baixa no estoque, custo real e margem, cancelamento devolve, permissões.');
} finally {
  stop();
}
