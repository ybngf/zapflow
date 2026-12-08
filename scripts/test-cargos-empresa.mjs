/**
 * Cargos por empresa: os da rede valem em todas (e só o dono mexe); os de uma
 * empresa valem só nela, e ninguém consegue usar cargo de outra empresa.
 *   node scripts/test-cargos-empresa.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
try {
  const rede = (await api('/api/rede')).json;
  const E1 = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const segunda = (await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Pampa Café' } })).json;
  const E2 = segunda.empresa.id;
  const C = segunda.unidade.id;

  const perm = { modulos: { painel: ['ver'], conversas: ['ver', 'criar'] }, especiais: [], cards: [] };
  const cria = (cli, corpo) => cli('/api/rede/cargos', { method: 'POST', body: { icone: 'briefcase', cor: '#2563eb', permissoes: perm, ...corpo } });

  // Dono: cargo da rede (sem empresa) e cargos de cada empresa.
  const supervisor = await cria(api, { nome: 'Supervisor' });
  assert.equal(supervisor.status, 200, supervisor.text);
  assert.equal(supervisor.json.cargo.empresaId, null, 'sem empresa = cargo da rede');
  const dentista = (await cria(api, { nome: 'Dentista', empresaId: E1 })).json.cargo;
  const barista = (await cria(api, { nome: 'Barista', empresaId: E2 })).json.cargo;
  assert.equal(dentista.empresaId, E1);

  // Cargo de empresa só vale nela.
  const pessoa = (email, acessos) => api('/api/rede/pessoas', { method: 'POST', body: { nome: email.split('@')[0], email, senha: 'SenhaForte123', acessos } });
  const errada = await pessoa('ze@t.local', [{ tipo: 'unidade', alvoId: C, cargoId: dentista.id }]);
  assert.equal(errada.status, 400);
  assert.match(errada.json.error, /outra empresa/);
  assert.equal((await pessoa('ze@t.local', [{ tipo: 'empresa', alvoId: E2, cargoId: dentista.id }])).status, 400, 'nem na empresa inteira');
  assert.equal((await pessoa('ze@t.local', [{ tipo: 'unidade', alvoId: A, cargoId: dentista.id }])).status, 200, 'na empresa certa, vale');
  assert.equal((await pessoa('rui@t.local', [{ tipo: 'unidade', alvoId: C, cargoId: supervisor.json.cargo.id }])).status, 200, 'cargo da rede vale em qualquer empresa');

  // Gestor da unidade A (empresa 1).
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const gestorCargo = cargos.find((c) => c.nome === 'Gestor de unidade');
  assert.equal(gestorCargo.empresaId, null, 'os modelos são cargos da rede');
  assert.equal((await pessoa('gil@t.local', [{ tipo: 'unidade', alvoId: A, cargoId: gestorCargo.id }])).status, 200);
  const gil = novoCliente();
  assert.equal((await gil.entrar('gil@t.local', 'SenhaForte123')).status, 200);
  const doGil = (await gil('/api/rede/cargos')).json.cargos.map((c) => c.nome);
  assert.ok(doGil.includes('Dentista') && doGil.includes('Supervisor'), 'gestor vê os da rede e os da empresa dele');
  assert.ok(!doGil.includes('Barista'), 'e não vê cargo de outra empresa');

  // O gestor cria cargo: vai para a empresa dele; não cria em outra nem mexe nos da rede.
  const recepcao = await cria(gil, { nome: 'Recepção', permissoes: { modulos: { painel: ['ver'] }, especiais: [], cards: [] } });
  assert.equal(recepcao.status, 200, recepcao.text);
  assert.equal(recepcao.json.cargo.empresaId, E1, 'cargo do gestor fica na empresa dele');
  assert.equal((await cria(gil, { nome: 'Intruso', empresaId: E2, permissoes: { modulos: { painel: ['ver'] }, especiais: [], cards: [] } })).status, 403);
  assert.equal((await gil(`/api/rede/cargos/${supervisor.json.cargo.id}`, { method: 'PATCH', body: { nome: 'Supervisor geral' } })).status, 403, 'cargo da rede só o dono muda');
  assert.equal((await gil(`/api/rede/cargos/${gestorCargo.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await gil(`/api/rede/cargos/${recepcao.json.cargo.id}`, { method: 'PATCH', body: { nome: 'Recepção 2' } })).status, 200, 'o próprio cargo ele edita');
  // A empresa do cargo não muda depois de criado.
  await api(`/api/rede/cargos/${dentista.id}`, { method: 'PATCH', body: { empresaId: E2 } });
  assert.equal((await api('/api/rede/cargos')).json.cargos.find((c) => c.id === dentista.id).empresaId, E1);

  // Dentro de uma unidade: os da rede e os da empresa dela.
  const naPampa = (await api('/api/rede/cargos?escopo=unidade', { headers: { 'x-zapflow-unidade': C } })).json.cargos.map((c) => c.nome);
  assert.ok(naPampa.includes('Barista') && naPampa.includes('Supervisor'));
  assert.ok(!naPampa.includes('Dentista') && !naPampa.includes('Recepção 2'), 'dentro da Pampa não aparecem cargos da Clínica');
  const naPampaCargos = (await api('/api/rede/cargos?escopo=unidade', { headers: { 'x-zapflow-unidade': C } })).json.cargos;
  assert.equal(naPampaCargos.find((c) => c.nome === 'Gestor de unidade').pessoas, 0, 'dentro da Pampa, o Gil (gestor na Clínica) não conta');
  assert.equal(naPampaCargos.find((c) => c.nome === 'Supervisor').pessoas, 1, 'o Rui, que trabalha na Pampa, conta');
  const naCentral = (await api('/api/rede/cargos')).json.cargos;
  assert.ok(['Barista', 'Dentista', 'Recepção 2'].every((n) => naCentral.some((c) => c.nome === n)), 'na Central, o dono vê todos');
  assert.equal(naCentral.find((c) => c.nome === 'Barista').empresa, 'Pampa Café', 'vem com o nome da empresa');

  console.log('✅ Cargos por empresa: os da rede valem em todas, os da empresa só nela, e ninguém usa cargo de outra empresa.');
} finally {
  stop();
}
