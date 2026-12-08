/**
 * Dependência entre processos de clientes diferentes (R-PRO-22): a etapa trava sozinha quando chega
 * a vez e mostra QUAL processo espera; destrava sozinha quando ele fica pronto; não destrava à mão;
 * ciclo recusado; remover exige motivo; processo esperado cancelado derruba a dependência.
 *   node scripts/test-dependencias.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const espera = () => new Promise((r) => setTimeout(r, 120));
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
try {
  const modelo = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Obra', dias_uteis: false, etapas: [{ nome: 'Preparar', duracao_dias: 2 }, { nome: 'Instalar', duracao_dias: 2 }] } });
  const ana = await ok('/api/contacts', { method: 'POST', body: { name: 'Ana Fábrica', phone: '5531911110001' } });
  const bia = await ok('/api/contacts', { method: 'POST', body: { name: 'Bia Obra', phone: '5531911110002' } });
  const A = await ok('/api/processos', { method: 'POST', body: { cliente_id: ana.id, modelo_id: modelo.id, inicio: hoje } });
  const B = await ok('/api/processos', { method: 'POST', body: { cliente_id: bia.id, modelo_id: modelo.id, inicio: hoje } });
  const etA = (await ok(`/api/processos/${A.id}`)).etapas;
  const etB = (await ok(`/api/processos/${B.id}`)).etapas;

  // "Instalar" de B espera a etapa "Preparar" de A. Ainda não é a vez de "Instalar": não trava.
  let dep = await ok(`/api/processos/${B.id}/etapas/${etB[1].id}/dependencias`, { method: 'POST', body: { depende_processo_id: A.id, depende_etapa_id: etA[0].id } });
  assert.equal(dep.espera.length, 1);
  assert.equal(dep.espera[0].situacao, 'pendente');
  assert.equal((await ok(`/api/processos/${B.id}`)).etapas[1].status, 'nao_iniciada', 'não é a vez ainda');
  assert.equal((await ok(`/api/processos/${A.id}/dependencias`)).esperamPorEste[0].quem.id, B.id, 'A sabe que B espera');

  // Ciclo: A esperar B é recusado. Mesmo processo também.
  assert.equal((await api(`/api/processos/${A.id}/etapas/${etA[1].id}/dependencias`, { method: 'POST', body: { depende_processo_id: B.id } })).status, 409);
  assert.equal((await api(`/api/processos/${B.id}/etapas/${etB[1].id}/dependencias`, { method: 'POST', body: { depende_processo_id: B.id } })).status, 400);

  // B conclui "Preparar": agora é a vez de "Instalar" e ela trava sozinha, dizendo qual.
  await ok(`/api/processos/${B.id}/etapas/${etB[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await espera();
  let pb = await ok(`/api/processos/${B.id}`);
  assert.equal(pb.etapas[1].status, 'bloqueada', 'travou sozinha');
  assert.equal(pb.etapas[1].bloqueio_tipo || pb.etapas[1].bloqueioTipo, 'dependencia');
  const trava = pb.resumo.travas.find((t) => t.etapaId === etB[1].id);
  assert.match(trava.motivo, new RegExp(`${A.numero}.*Preparar.*Ana Fábrica`), 'mostra qual dependência');
  assert.equal(trava.tipoNome, 'Outro processo');

  // Não destrava à mão; não bloqueia "dependência" à mão.
  assert.equal((await api(`/api/processos/${B.id}/etapas/${etB[1].id}/acao`, { method: 'POST', body: { acao: 'desbloquear' } })).status, 409);
  assert.equal((await api(`/api/processos/${A.id}/etapas/${etA[1].id}/acao`, { method: 'POST', body: { acao: 'bloquear', tipo: 'dependencia', motivo: 'x' } })).status, 400);

  // A conclui "Preparar": B destrava sozinha.
  await ok(`/api/processos/${A.id}/etapas/${etA[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await espera();
  pb = await ok(`/api/processos/${B.id}`);
  assert.notEqual(pb.etapas[1].status, 'bloqueada', 'destravou sozinha');
  assert.equal((await ok(`/api/processos/${B.id}/dependencias`)).espera[0].situacao, 'pronta');

  // Processo inteiro: C espera A terminar; A cancelado → a dependência cai e C destrava.
  const cli3 = await ok('/api/contacts', { method: 'POST', body: { name: 'Caio', phone: '5531911110003' } });
  const C = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli3.id, modelo_id: modelo.id, inicio: hoje } });
  const etC = (await ok(`/api/processos/${C.id}`)).etapas;
  await ok(`/api/processos/${C.id}/etapas/${etC[0].id}/dependencias`, { method: 'POST', body: { depende_processo_id: A.id } });
  assert.equal((await ok(`/api/processos/${C.id}`)).etapas[0].status, 'bloqueada', 'primeira etapa: trava na hora');
  await ok(`/api/processos/${A.id}/acao`, { method: 'POST', body: { acao: 'cancelar', motivo: 'cliente desistiu' } });
  await espera();
  assert.equal((await ok(`/api/processos/${C.id}`)).etapas[0].status, 'nao_iniciada', 'caiu a dependência, destravou');
  assert.equal((await ok(`/api/processos/${C.id}/dependencias`)).espera.length, 0);

  // Remover exige motivo.
  const D = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli3.id, modelo_id: modelo.id, inicio: hoje } });
  const etD = (await ok(`/api/processos/${D.id}`)).etapas;
  dep = await ok(`/api/processos/${D.id}/etapas/${etD[0].id}/dependencias`, { method: 'POST', body: { depende_processo_id: B.id } });
  assert.equal((await api(`/api/processos/${D.id}/dependencias/${dep.espera[0].id}/remover`, { method: 'POST', body: {} })).status, 400);
  await ok(`/api/processos/${D.id}/dependencias/${dep.espera[0].id}/remover`, { method: 'POST', body: { motivo: 'não precisa mais' } });
  assert.equal((await ok(`/api/processos/${D.id}`)).etapas[0].status, 'nao_iniciada');

  console.log('✅ Dependências: trava sozinha na vez dela mostrando qual, destrava sozinha, sem destravar à mão, ciclo recusado, cancelado derruba, remover com motivo.');
} finally {
  stop();
}
