/**
 * V2 Fase 2: vários funis (cada cliente anda no dele) e combinados com o cliente.
 *   node scripts/test-funis-combinados.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const ana = await ok('/api/contacts', { method: 'POST', body: { name: 'Ana Corporativa', phone: '5531900001111' } });
  const bia = await ok('/api/contacts', { method: 'POST', body: { name: 'Bia Rápida', phone: '5531900002222' } });

  // ── Funis ─────────────────────────────────────────────────────────────
  let funis = (await ok('/api/funis')).funis;
  assert.equal(funis.length, 1);
  assert.equal(funis[0].id, 'principal');
  assert.equal((await api('/api/funis', { method: 'POST', body: { nome: 'Principal' } })).status, 409);
  assert.equal((await api('/api/funis', { method: 'POST', body: { nome: '' } })).status, 400);
  const corp = await ok('/api/funis', { method: 'POST', body: { nome: 'Corporativo', etapas: ['Contato', 'Diagnóstico', 'Proposta', 'Jurídico', 'Fechado'] } });
  assert.equal(corp.etapas.length, 5);
  assert.ok(corp.etapas.every((e) => e.id.startsWith('fx')), 'etapas com id próprio');
  assert.equal((await api('/api/funis', { method: 'POST', body: { nome: 'corporativo' } })).status, 409, 'nome repetido');

  // Cliente passa para o funil Corporativo.
  let r = await ok(`/api/contacts/${ana.id}/funil`, { method: 'POST', body: { funil_id: corp.id } });
  assert.equal(r.etapa.label, 'Contato', 'entra na primeira etapa');
  let boot = await ok('/api/bootstrap');
  let a = boot.contacts.find((c) => c.id === ana.id);
  assert.equal(a.funil_id, corp.id);
  assert.equal(a.stage, corp.etapas[0].id);
  assert.ok(boot.funis.some((f) => f.id === corp.id && f.clientes === 1), 'bootstrap traz os funis com contagem');
  assert.equal(boot.contacts.find((c) => c.id === bia.id).funil_id ?? null, null, 'quem não mudou fica no Principal');

  // Anda no funil dele pelo quadro.
  await ok('/api/kanban/move', { method: 'POST', body: { board: 'commercial', entityId: ana.id, toStage: corp.etapas[3].id } });
  boot = await ok('/api/bootstrap');
  assert.equal(boot.contacts.find((c) => c.id === ana.id).stage, corp.etapas[3].id);
  // Mover para uma etapa do Principal leva de volta ao Principal.
  await ok('/api/kanban/move', { method: 'POST', body: { board: 'commercial', entityId: ana.id, toStage: 'proposta' } });
  a = (await ok('/api/bootstrap')).contacts.find((c) => c.id === ana.id);
  assert.equal(a.funil_id ?? null, null);
  assert.equal(a.stage, 'proposta');
  assert.equal((await api('/api/kanban/move', { method: 'POST', body: { board: 'commercial', entityId: ana.id, toStage: 'nao_existe' } })).status, 400);
  await ok(`/api/contacts/${ana.id}/funil`, { method: 'POST', body: { funil_id: corp.id, etapa: corp.etapas[1].id, motivo: 'Cliente grande' } });
  assert.equal((await api(`/api/contacts/${ana.id}/funil`, { method: 'POST', body: { funil_id: corp.id, etapa: 'proposta' } })).status, 400, 'etapa de outro funil');

  // Linha do tempo e cabine.
  const tl = (await ok(`/api/contacts/${ana.id}/linha-do-tempo?limite=100`)).itens;
  assert.ok(tl.some((x) => x.tipo === 'cliente.funil' && /Principal para o Corporativo/.test(x.resumo) && x.motivo === 'Cliente grande'));
  const cab = await ok(`/api/contacts/${ana.id}/cabine`);
  assert.equal(cab.funil.nome, 'Corporativo');
  assert.deepEqual(cab.jornada.etapas.map((e) => e.nome), corp.etapas.map((e) => e.label), 'a jornada usa o funil do cliente');
  assert.equal(cab.jornada.etapa, corp.etapas[1].id);

  // Editar etapas: renomear mantém id; tirar etapa com cliente → 409.
  const ed = await ok(`/api/funis/${corp.id}`, { method: 'PUT', body: { etapas: [{ ...corp.etapas[0], label: 'Primeiro contato' }, ...corp.etapas.slice(1)] } });
  assert.equal(ed.etapas[0].id, corp.etapas[0].id);
  assert.equal((await api(`/api/funis/${corp.id}`, { method: 'PUT', body: { etapas: corp.etapas.filter((_, i) => i !== 1) } })).status, 409);
  assert.equal((await api(`/api/funis/${corp.id}`, { method: 'PUT', body: { arquivado: true } })).status, 409, 'não arquiva com cliente');
  // O Principal não acusa as etapas dos outros funis como "órfãs".
  await ok('/api/settings/stages', { method: 'POST', body: { kind: 'commercial', stages: (await ok('/api/bootstrap')).commercialStages } });

  // Regra que manda para uma etapa de outro funil.
  const regras = await ok('/api/construtor/regras');
  assert.ok(regras.funil.some((f) => f.nome === 'Corporativo › Jurídico'));
  const regra = await ok('/api/construtor/regras', { method: 'POST', body: { nome: 'Campo → Corporativo', gatilho: { tipo: 'processo.criado' }, acoes: [{ tipo: 'funil', etapa: corp.etapas[3].id }] } });
  await ok('/api/processos', { method: 'POST', body: { cliente_id: bia.id, titulo: 'Teste' } });
  await ok('/api/construtor/regras-rodar', { method: 'POST', body: {} });
  const b = (await ok('/api/bootstrap')).contacts.find((c) => c.id === bia.id);
  assert.equal(b.funil_id, corp.id, 'a regra levou para o outro funil');
  assert.match((await ok(`/api/construtor/regras/${regra.id}/execucoes`)).execucoes[0].resultado[0].detalhe, /funil Corporativo/);
  // Esvazia e arquiva.
  await ok(`/api/contacts/${ana.id}/funil`, { method: 'POST', body: { funil_id: 'principal' } });
  await ok(`/api/contacts/${bia.id}/funil`, { method: 'POST', body: { funil_id: 'principal' } });
  await ok(`/api/funis/${corp.id}`, { method: 'PUT', body: { arquivado: true } });
  assert.equal((await ok('/api/funis')).funis.length, 1);
  assert.equal((await api(`/api/contacts/${ana.id}/funil`, { method: 'POST', body: { funil_id: corp.id } })).status, 400, 'funil arquivado');

  // ── Combinados ────────────────────────────────────────────────────────
  assert.equal((await api(`/api/contacts/${ana.id}/combinados`, { method: 'POST', body: { tipo: 'aprovacao', texto: '' } })).status, 400);
  let cb = await ok(`/api/contacts/${ana.id}/combinados`, { method: 'POST', body: { tipo: 'aprovacao', texto: 'Aprova só às sextas, com a Ana e o Bruno' } });
  cb = await ok(`/api/contacts/${ana.id}/combinados`, { method: 'POST', body: { tipo: 'reuniao', texto: 'Reunião quinzenal às terças' } });
  assert.equal(cb.combinados.length, 2);
  const reuniao = cb.combinados.find((c) => c.tipo === 'reuniao');
  cb = await ok(`/api/contacts/${ana.id}/combinados/${reuniao.id}`, { method: 'PUT', body: { texto: 'Reunião semanal às terças' } });
  assert.ok(cb.combinados.some((c) => c.texto === 'Reunião semanal às terças'));
  cb = await ok(`/api/contacts/${ana.id}/combinados/${reuniao.id}`, { method: 'PUT', body: { ativo: false } });
  assert.equal(cb.combinados.length, 1, 'encerrado sai da lista');
  assert.equal((await ok(`/api/contacts/${ana.id}/combinados?encerrados=1`)).combinados.length, 2, 'mas fica no histórico');
  assert.equal((await api(`/api/contacts/${ana.id}/combinados/${reuniao.id}`, { method: 'PUT', body: { texto: 'x' } })).status, 409);
  assert.equal((await api(`/api/contacts/${bia.id}/combinados/${reuniao.id}`, { method: 'PUT', body: { ativo: false } })).status, 404, 'combinado de outro cliente');
  const tl2 = (await ok(`/api/contacts/${ana.id}/linha-do-tempo?limite=100`)).itens.map((x) => x.tipo);
  for (const t of ['combinado.criado', 'combinado.alterado', 'combinado.encerrado']) assert.ok(tl2.includes(t), t);


  // ── Permissões ────────────────────────────────────────────────────────
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const entra = async (email, cargoNome) => {
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome: cargoNome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === cargoNome).id }] } });
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return c;
  };
  const fin = await entra('fin@t.local', 'Financeiro');
  assert.equal((await fin('/api/funis', { method: 'POST', body: { nome: 'X' } })).status, 403);
  assert.equal((await fin(`/api/contacts/${ana.id}/combinados`, { method: 'POST', body: { texto: 'x' } })).status, 403);
  const at = await entra('at@t.local', 'Atendente');
  const doAt = await at(`/api/contacts/${ana.id}/combinados`, { method: 'POST', body: { tipo: 'contato', texto: 'Falar com a Ana' } });
  assert.equal(doAt.status, 200, 'quem edita cliente combina');

  console.log('✅ Funis: vários, cliente no dele, jornada e regras seguem o funil, arquivar seguro. Combinados: criar, mudar, encerrar com histórico, permissões.');
} finally {
  stop();
}
