/**
 * Regras da empresa na Central: com 2+ unidades, o dono define e trava pela Central
 * (dentro da unidade o padrão da empresa fica só para ler); com 1 unidade, dentro dela mesmo.
 * A Central mostra quais unidades ajustaram diferente; trava vale por cima da unidade.
 *   node scripts/test-regras-central.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const rede = (await api('/api/rede')).json;
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;

  // Uma unidade só: o padrão da empresa se define dentro dela.
  let r = await api('/api/ajustes');
  assert.equal(r.json.empresaNaCentral, false);
  assert.equal((await api('/api/ajustes/empresa', { method: 'PATCH', body: { 'proposta.validade_dias': { valor: 20, travado: false } } })).status, 200);

  // Segunda unidade: agora mora na Central.
  const B = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Sul' } })).json.unidade.id;
  r = await api('/api/ajustes');
  assert.equal(r.json.empresaNaCentral, true);
  r = await api('/api/ajustes/empresa', { method: 'PATCH', body: { 'proposta.validade_dias': { valor: 30, travado: true } } });
  assert.equal(r.status, 409, 'dentro da unidade não define mais o padrão da empresa');

  // Central: lista a empresa e salva.
  const emp = (await api('/api/rede/regras')).json.empresas.find((e) => e.id === E);
  assert.equal(emp.unidades, 2);
  // A unidade A ajusta para 7; a Central vê.
  assert.equal((await api('/api/ajustes', { method: 'PATCH', body: { 'proposta.validade_dias': 7 } })).status, 200);
  let lista = (await api(`/api/rede/regras/${E}`)).json.ajustes;
  let v = lista.find((a) => a.chave === 'proposta.validade_dias');
  assert.equal(v.empresa, 20);
  assert.deepEqual(v.unidades.map((u) => [u.id, u.valor, u.valendo]), [[A, 7, true]]);

  // Trava pela Central: vale por cima da unidade, e a unidade não muda mais.
  lista = (await api(`/api/rede/regras/${E}`, { method: 'PATCH', body: { 'proposta.validade_dias': { valor: 30, travado: true } } })).json.ajustes;
  v = lista.find((a) => a.chave === 'proposta.validade_dias');
  assert.equal(v.travado, true);
  assert.equal(v.unidades[0].valendo, false);
  const naUnidade = (await api('/api/ajustes')).json.ajustes.find((a) => a.chave === 'proposta.validade_dias');
  assert.equal(naUnidade.valor, 30);
  assert.equal(naUnidade.origem, 'empresa');
  assert.equal((await api('/api/ajustes', { method: 'PATCH', body: { 'proposta.validade_dias': 9 } })).status, 409);
  assert.equal((await api(`/api/rede/regras/${E}`, { method: 'PATCH', body: { 'proposta.validade_dias': { valor: 999, travado: true } } })).status, 400, 'valida o valor');

  // Quem não é dono nem gestor da empresa não vê nem muda.
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Ana', email: 'ana@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: B, cargoId: cargos.find((c) => c.nome === 'Atendente').id }] } });
  const ana = novoCliente();
  await ana.entrar('ana@t.local', 'SenhaForte123');
  assert.deepEqual((await ana('/api/rede/regras')).json.empresas, []);
  assert.equal((await ana(`/api/rede/regras/${E}`)).status, 403);
  assert.equal((await ana(`/api/rede/regras/${E}`, { method: 'PATCH', body: { 'proposta.validade_dias': { valor: 1, travado: true } } })).status, 403);

  // Gestor da empresa (acesso pela empresa inteira): define pela Central e, sem Central, dentro da unidade.
  await api('/api/rede/pessoas', { method: 'POST', body: { nome: 'Gil', email: 'gil@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'empresa', alvoId: E, cargoId: cargos.find((c) => c.nome === 'Gestor de unidade').id }] } });
  const gil = novoCliente();
  await gil.entrar('gil@t.local', 'SenhaForte123');
  assert.equal((await gil(`/api/rede/regras/${E}`, { method: 'PATCH', body: { 'aviso.risco': { valor: false, travado: true } } })).status, 200);
  assert.equal((await gil('/api/ajustes')).json.empresaNaCentral, false, 'quem não abre a Central continua definindo dentro da unidade');

  console.log('✅ Regras da empresa: com 2+ unidades ficam na Central (trava por cima, vê quem ajustou); com 1, na própria unidade; só dono/gestor da empresa.');
} finally {
  stop();
}
