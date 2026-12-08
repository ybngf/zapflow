/**
 * Fase 5 (R19): catálogo da empresa e preço por unidade.
 * - Item criado na Central chega em todas as unidades ativas (e na unidade nova).
 * - Na unidade: nome/descrição da empresa não mudam; apagar é recusado; preço só se liberado.
 * - Liberado: a unidade põe o preço dela e volta ao da empresa; mudar o preço da empresa
 *   não passa por cima do preço próprio. Travou em "não": todo mundo volta ao da empresa.
 * - "Trazer de uma unidade" sobe os produtos dela e liga os de mesmo nome nas outras.
 * - Gestor de unidade não mexe no catálogo da empresa.
 *   node scripts/test-catalogo-empresa.mjs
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
  const na = (u) => ({ 'x-zapflow-unidade': u });
  const rede = await ok('/api/rede');
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Sul' } })).unidade.id;
  const produtos = async (u) => (await ok('/api/catalog/v3/products', { headers: na(u) })).products;
  const doItem = async (u, catId) => (await produtos(u)).find((p) => p.catalogo_id === catId);
  const regra = (valor, travado = false) => ok(`/api/rede/regras/${E}`, { method: 'PATCH', body: { 'catalogo.preco_proprio': { valor, travado } } });

  // Item novo na Central: chega nas duas.
  let v = await ok(`/api/rede/catalogo/${E}`, { method: 'POST', body: { nome: 'Consulta inicial', categoria: 'Serviços', preco: 200, tipo: 'service' } });
  const cat = v.itens.find((i) => i.nome === 'Consulta inicial');
  assert.ok(cat);
  assert.equal((await doItem(A, cat.id)).price, 200);
  assert.equal((await doItem(B, cat.id)).price, 200);
  assert.equal(v.itens.find((i) => i.id === cat.id).unidades[B].preco, 200);
  assert.equal((await api(`/api/rede/catalogo/${E}`, { method: 'POST', body: { nome: 'consulta INICIAL', preco: 1 } })).status, 409, 'nome repetido');

  // Na unidade, sem liberar: preço, nome e apagar recusados.
  const pa = await doItem(A, cat.id);
  let r = await api(`/api/catalog/v3/products/${pa.id}`, { method: 'PATCH', headers: na(A), body: { price: 250 } });
  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'PRECO_DA_EMPRESA');
  r = await api(`/api/catalog/v3/products/${pa.id}`, { method: 'PATCH', headers: na(A), body: { name: 'Outro nome' } });
  assert.equal(r.status, 409);
  assert.equal((await api(`/api/products/${pa.id}`, { method: 'DELETE', headers: na(A) })).status, 409);
  // Estoque e o mesmo preço passam (o formulário manda tudo).
  assert.equal((await api(`/api/catalog/v3/products/${pa.id}`, { method: 'PATCH', headers: na(A), body: { name: pa.name, price: 200, min_stock: 2 } })).status, 200);

  // Liberado: A põe o preço dela; a empresa muda o dela; A fica com o próprio, B segue a empresa.
  await regra(true);
  await ok(`/api/catalog/v3/products/${pa.id}`, { method: 'PATCH', headers: na(A), body: { price: 250 } });
  assert.equal((await doItem(A, cat.id)).preco_proprio, 1);
  v = await ok(`/api/rede/catalogo/${E}/${cat.id}`, { method: 'PATCH', body: { preco: 220, descricao: 'Primeira conversa' } });
  assert.deepEqual(v.itens.find((i) => i.id === cat.id).unidades[A], { preco: 250, proprio: true });
  assert.deepEqual(v.itens.find((i) => i.id === cat.id).unidades[B], { preco: 220, proprio: false });
  assert.equal((await doItem(A, cat.id)).description, 'Primeira conversa', 'descrição da empresa chega mesmo com preço próprio');
  // A volta ao preço da empresa.
  await ok(`/api/catalog/v3/products/${pa.id}/preco-da-empresa`, { method: 'POST', headers: na(A) });
  assert.equal((await doItem(A, cat.id)).price, 220);
  // A põe de novo; a empresa trava em "não": volta na hora.
  await ok(`/api/catalog/v3/products/${pa.id}`, { method: 'PATCH', headers: na(A), body: { price: 260 } });
  await regra(false, true);
  assert.equal((await doItem(A, cat.id)).price, 220, 'travou: volta ao preço da empresa');
  assert.equal((await doItem(A, cat.id)).preco_proprio, 0);

  // Desativar na Central: some das unidades (fica inativo, sem apagar histórico).
  await ok(`/api/rede/catalogo/${E}/${cat.id}`, { method: 'PATCH', body: { ativo: false } });
  assert.equal(await doItem(B, cat.id), undefined, 'some da lista da unidade');

  // Trazer de uma unidade: um produto só da A vira da empresa; na B, o de mesmo nome é ligado.
  const soA = (await ok('/api/catalog/v3/products', { method: 'POST', headers: na(A), body: { name: 'Pacote mensal', price: 900, item_type: 'service' } })).product;
  const mesmoB = (await ok('/api/catalog/v3/products', { method: 'POST', headers: na(B), body: { name: 'pacote mensal', price: 950, item_type: 'service' } })).product;
  v = await ok(`/api/rede/catalogo/${E}/trazer`, { method: 'POST', body: { unidadeId: A } });
  assert.ok(v.novos >= 1);
  const pacote = v.itens.find((i) => i.nome === 'Pacote mensal');
  assert.ok(pacote, 'subiu');
  assert.equal((await produtos(A)).find((p) => p.id === soA.id).catalogo_id, pacote.id, 'na A, o mesmo produto');
  const ligadoB = (await produtos(B)).find((p) => p.id === mesmoB.id);
  assert.equal(ligadoB.catalogo_id, pacote.id, 'na B, ligado (sem duplicar)');
  assert.equal(ligadoB.price, 900, 'travado em "não": preço da empresa');
  assert.equal((await produtos(B)).filter((p) => /pacote mensal/i.test(p.name)).length, 1);

  // Unidade nova já nasce com o catálogo.
  const C = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Norte' } })).unidade.id;
  assert.equal((await doItem(C, pacote.id))?.price, 900);

  // Gestor de unidade não mexe.
  const cargos = (await ok('/api/rede/cargos')).cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Gui', email: 'gui@cat.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === 'Gestor de unidade').id }] } });
  const gui = novoCliente();
  await gui.entrar('gui@cat.local', 'SenhaForte123');
  assert.equal((await gui(`/api/rede/catalogo/${E}`, { method: 'POST', body: { nome: 'X', preco: 1 } })).status, 403);

  // Auditoria do item com antes e depois.
  const aud = (await ok(`/api/rede/auditoria?busca=${encodeURIComponent(`/api/rede/catalogo/${E}/${cat.id}`)}`)).itens.find((i) => i.depois?.preco === 220);
  assert.equal(aud?.antes?.preco, 200);

  console.log('ok — catálogo da empresa: chega nas unidades, preço próprio só se liberado, trava, trazer e unidade nova');
} finally {
  await stop();
}
