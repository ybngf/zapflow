/**
 * Fase 0 da V2: proposta com itens e escopo → aceite → contrato com fotografia,
 * parcelas, elos e linha do tempo.
 *   node scripts/test-contratos.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const cliente = (await api('/api/contacts', { method: 'POST', body: { name: 'Empresa X', phone: '5531988887777' } })).json;
  const criadoProd = (await api('/api/products', { method: 'POST', body: { name: 'Identidade visual', price: 100, cost: 40, item_type: 'service' } })).json;
  const produto = criadoProd.product || criadoProd;
  assert.ok(produto?.id, JSON.stringify(criadoProd));

  const novaProposta = async (title, amount = 0) => {
    const r = await api('/api/proposals', { method: 'POST', body: { contact_id: cliente.id, title, content_md: 'Texto da proposta', amount } });
    assert.equal(r.status, 201, r.text);
    return r.json.proposal.id;
  };

  // ── Itens e condições ────────────────────────────────────────────────
  const P = await novaProposta('Pacote presença digital');
  const itens = [
    { product_id: produto.id, quantidade: 2, desconto_cents: 2000 },
    { nome: 'Site institucional', preco_unit_cents: 50000, descricao: 'Até 5 páginas' },
  ];
  let r = await api(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.total_cents, 2 * 10000 - 2000 + 50000, 'total = soma dos itens com desconto');
  assert.equal(r.json.itens[0].nome, 'Identidade visual', 'nome e preço vêm do catálogo');
  assert.equal((await api(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens: [{ nome: 'x', preco_unit_cents: 100, desconto_cents: 200 }] } })).status, 400, 'desconto maior que o item');
  assert.equal((await api(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens: [{ nome: 'x', preco_unit_cents: 1.5 }] } })).status, 400, 'preço em centavos inteiros');
  assert.equal((await api(`/api/proposals/${P}/condicoes`, { method: 'PATCH', body: { cond_parcelas: 0 } })).status, 400);
  r = await api(`/api/proposals/${P}/condicoes`, {
    method: 'PATCH',
    body: { escopo_incluido: 'Logo, manual e site', escopo_excluido: 'Fotos', limite_ajustes: 2, cond_parcelas: 3, prazo_entrega: '2027-01-20' },
  });
  assert.equal(r.status, 200, r.text);

  // Duplicar leva itens e condições junto.
  const copia = (await api(`/api/proposals/${P}/duplicate`, { method: 'POST' })).json.proposal.id;
  const detCopia = (await api(`/api/proposals/${copia}/detalhe`)).json;
  assert.equal(detCopia.itens.length, 2);
  assert.equal(detCopia.cond_parcelas, 3);

  // ── Aceite → contrato ────────────────────────────────────────────────
  assert.equal((await api(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'whatsapp' } })).status, 409, 'rascunho não foi enviado pelo WhatsApp');
  assert.equal((await api(`/api/proposals/${P}/recusar`, { method: 'POST', body: {} })).status, 409, 'só recusa o que foi enviado');
  r = await api(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'presencial', quem: 'Carla (sócia)' } });
  assert.equal(r.status, 200, r.text);
  const contrato = r.json.contrato;
  assert.equal(contrato.numero, 'CT-00001');
  assert.equal(contrato.total_cents, 68000);
  assert.equal(contrato.itens.length, 2);
  assert.equal(contrato.itens[0].custo_unit_cents, 4000, 'custo fotografado do catálogo');
  assert.equal(contrato.escopos.length, 1);
  assert.equal(contrato.escopos[0].versao, 1);
  assert.equal(contrato.escopos[0].limite_ajustes, 2);
  assert.equal(contrato.prazo_comprometido, '2027-01-20');
  assert.equal(contrato.aceite.quem, 'Carla (sócia)');
  assert.equal(contrato.parcelas.length, 3);
  assert.equal(contrato.parcelas.reduce((s, e) => s + e.amount_cents, 0), 68000, 'as parcelas fecham o total, centavo por centavo');

  // De novo: mesmo contrato, nada duplicado.
  r = await api(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'presencial' } });
  assert.equal(r.json.contrato.id, contrato.id);
  assert.equal(r.json.jaAceita, true);
  assert.equal((await api('/api/contratos')).json.contratos.length, 1);

  // Aceita não muda mais.
  assert.equal((await api(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens } })).status, 409);
  assert.equal((await api(`/api/proposals/${P}/condicoes`, { method: 'PATCH', body: { cond_parcelas: 1 } })).status, 409);

  // Mudar o catálogo não muda o contrato.
  const mudou = await api(`/api/catalog/v3/products/${produto.id}`, { method: 'PATCH', body: { price: 999, cost: 500 } });
  assert.equal(mudou.status, 200, mudou.text);
  const noCatalogo = (await api('/api/bootstrap')).json.products.find((x) => x.id === produto.id);
  assert.equal(Number(noCatalogo.price), 999, 'o catálogo mudou mesmo');
  const depois = (await api(`/api/contratos/${contrato.id}`)).json;
  assert.equal(depois.itens[0].preco_unit_cents, 10000);
  assert.equal(depois.itens[0].custo_unit_cents, 4000);

  // O cliente foi para "Fechado".
  assert.equal((await api('/api/contacts')).json.find((c) => c.id === cliente.id).stage, 'fechado');

  // ── Rastro e linha do tempo ──────────────────────────────────────────
  const rastroProp = (await api(`/api/rastro/proposta/${P}`)).json;
  assert.deepEqual(rastroProp.gerou.map((g) => [g.tipo, g.id]), [['contrato', contrato.id]]);
  const rastroCtr = (await api(`/api/rastro/contrato/${contrato.id}`)).json;
  assert.equal(rastroCtr.veioDe.filter((v) => v.tipo === 'proposta').length, 1);
  assert.equal(rastroCtr.veioDe.filter((v) => v.tipo === 'produto').length, 1, 'o item do catálogo aponta para o contrato');
  assert.equal(rastroCtr.gerou.filter((g) => g.tipo === 'parcela').length, 3);
  assert.equal((await api('/api/rastro/inventado/x')).status, 400);

  const tl = (await api(`/api/contacts/${cliente.id}/linha-do-tempo`)).json;
  const tipos = tl.itens.map((e) => e.tipo);
  for (const t of ['proposta.criada', 'proposta.aceita', 'contrato.criado']) assert.ok(tipos.includes(t), `linha do tempo tem ${t}`);
  // A carteira (Fase 5) reage à venda com eventos do cliente (ciclo, dono); fora deles, o contrato é o mais novo.
  assert.equal(tl.itens.find((e) => !/^(cliente\.|posvenda\.)/.test(e.tipo)).tipo, 'contrato.criado', 'mais novo primeiro');
  assert.ok(tl.itens.find((e) => e.tipo === 'proposta.aceita').resumo.includes('Carla'));
  assert.notEqual((await api(`/api/contacts/${cliente.id}/linha-do-tempo`, { method: 'DELETE' })).status, 200, 'linha do tempo não se apaga');

  // ── Proposta da V1 (só título e valor) e validade ────────────────────
  const V1 = await novaProposta('Consultoria avulsa', 1500);
  r = await api(`/api/proposals/${V1}/aceitar`, { method: 'POST', body: { canal: 'telefone' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.contrato.numero, 'CT-00002', 'numeração segue');
  assert.equal(r.json.contrato.itens[0].nome, 'Consultoria avulsa');
  assert.equal(r.json.contrato.total_cents, 150000);

  const Venc = await novaProposta('Antiga', 100);
  await api(`/api/proposals/${Venc}/condicoes`, { method: 'PATCH', body: { validade: '2020-01-01' } });
  r = await api(`/api/proposals/${Venc}/aceitar`, { method: 'POST', body: { canal: 'presencial' } });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /vencida/);

  // ── Permissões ───────────────────────────────────────────────────────
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const senha = 'SenhaForte123';
  const pessoa = async (email, cargoNome) => {
    const cargoId = cargos.find((c) => c.nome === cargoNome).id;
    assert.equal((await api('/api/rede/pessoas', { method: 'POST', body: { nome: cargoNome, email, senha, acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } })).status, 200);
    const c = novoCliente();
    assert.equal((await c.entrar(email, senha)).status, 200);
    return c;
  };
  const atendente = await pessoa('at@t.local', 'Atendente');
  assert.equal((await atendente('/api/contratos')).status, 403, 'Atendente não vê contratos');
  assert.equal((await atendente(`/api/proposals/${copia}/aceitar`, { method: 'POST', body: { canal: 'presencial' } })).status, 403, 'nem aceita proposta');
  const vendedor = await pessoa('vd@t.local', 'Vendedor');
  assert.equal((await vendedor('/api/contratos')).status, 200, 'Vendedor vê');
  r = await vendedor(`/api/proposals/${copia}/aceitar`, { method: 'POST', body: { canal: 'presencial' } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.contrato.vendedor_id !== null, true, 'quem fechou fica como vendedor');
  const tl2 = (await api(`/api/contacts/${cliente.id}/linha-do-tempo`)).json.itens;
  assert.equal(tl2.find((e) => e.tipo === 'contrato.criado').autor.nome, 'Vendedor');

  // ── Tela de contratos: lista com situação, encerrar com motivo, renovar na hora ──
  const lista = (await api('/api/contratos')).json.contratos;
  assert.ok(lista.length >= 2 && lista.every((c) => c.situacao), 'situação calculada');
  const alvo = lista.find((c) => c.situacao !== 'encerrado');
  assert.equal((await vendedor(`/api/contratos/${alvo.id}/encerrar`, { method: 'POST', body: { motivo: 'x' } })).status, 403, 'Vendedor só vê contratos');
  const ren = await api(`/api/contratos/${alvo.id}/renovar`, { method: 'POST' });
  assert.equal(ren.status, 200, ren.text);
  assert.ok(ren.json.propostaId);
  const ren2 = await api(`/api/contratos/${alvo.id}/renovar`, { method: 'POST' });
  assert.equal(ren2.json.propostaId, ren.json.propostaId, 'renovar de novo devolve a mesma proposta');
  assert.equal((await api(`/api/contratos/${alvo.id}`)).json.renovacao.proposta_id, ren.json.propostaId);
  assert.equal((await api(`/api/contratos/${alvo.id}/encerrar`, { method: 'POST', body: {} })).status, 400, 'motivo obrigatório');
  const enc = await api(`/api/contratos/${alvo.id}/encerrar`, { method: 'POST', body: { motivo: 'cliente desistiu', cancelar_parcelas: true } });
  assert.equal(enc.status, 200, enc.text);
  assert.equal(enc.json.situacao, 'encerrado');
  assert.equal((await api(`/api/contratos/${alvo.id}/encerrar`, { method: 'POST', body: { motivo: 'de novo' } })).status, 409);
  assert.equal((await api(`/api/contratos/${alvo.id}/renovar`, { method: 'POST' })).status, 409, 'encerrado não renova');

  console.log('✅ Contratos: itens e escopo, aceite gera contrato com fotografia e parcelas, sem duplicar, com rastro, linha do tempo e permissões.');
} finally {
  stop();
}
