/**
 * V2 Fase 2: ajustes em 2 camadas (empresa define e trava; unidade ajusta),
 * transferência de cliente entre unidades e avisos (sino).
 *   node scripts/test-transferencia-avisos.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const na = (u) => ({ 'x-zapflow-unidade': u });
const soma = (d, n) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
try {
  const empA = await ok('/api/rede/empresas', { method: 'POST', body: { nome: 'Rede Sorriso', unidade: { nome: 'BH Centro', cidade: 'Belo Horizonte', uf: 'MG' } } });
  const A1 = empA.unidade.id;
  const A2 = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: empA.empresa.id, nome: 'SP Paulista', cidade: 'São Paulo', uf: 'SP' } })).unidade.id;
  const B1 = (await ok('/api/rede/empresas', { method: 'POST', body: { nome: 'Outra Empresa', unidade: { nome: 'Rio', cidade: 'Rio de Janeiro', uf: 'RJ' } } })).unidade.id;
  const em = (u) => (p, init = {}) => ok(p, { ...init, headers: { ...(init.headers || {}), ...na(u) } });
  const emA1 = em(A1);
  const emA2 = em(A2);
  const emB1 = em(B1);
  const ajuste = (lista, chave) => lista.ajustes.find((a) => a.chave === chave);

  // ── Ajustes: padrão → empresa (trava) → unidade ─────────────────────
  let aj = await emA1('/api/ajustes');
  assert.equal(aj.podeEmpresa, true, 'dono define pela empresa');
  assert.equal(ajuste(aj, 'processo.risco_dias').valor, 2);
  assert.equal(ajuste(aj, 'processo.risco_dias').origem, 'padrao');
  aj = await emA1('/api/ajustes', { method: 'PATCH', body: { 'processo.risco_dias': 5 } });
  assert.equal(ajuste(aj, 'processo.risco_dias').valor, 5);
  assert.equal(ajuste(aj, 'processo.risco_dias').origem, 'unidade');
  // Empresa com 2 unidades: o padrão dela mora na Central (dentro da unidade, 409).
  assert.equal(aj.empresaNaCentral, true);
  assert.equal((await api('/api/ajustes/empresa', { method: 'PATCH', body: { 'processo.risco_dias': { valor: 3, travado: false } }, headers: na(A1) })).status, 409);
  const naCentral = (body) => ok(`/api/rede/regras/${empA.empresa.id}`, { method: 'PATCH', body });
  // empresa define sem travar: a unidade que ajustou continua com o dela; a outra herda.
  await naCentral({ 'processo.risco_dias': { valor: 3, travado: false } });
  assert.equal(ajuste(await emA1('/api/ajustes'), 'processo.risco_dias').valor, 5);
  assert.equal(ajuste(await emA2('/api/ajustes'), 'processo.risco_dias').valor, 3);
  assert.equal(ajuste(await emA2('/api/ajustes'), 'processo.risco_dias').origem, 'empresa');
  // empresa trava: vale para todas e a unidade não muda.
  await naCentral({ 'processo.risco_dias': { valor: 3, travado: true } });
  aj = await emA1('/api/ajustes');
  assert.equal(ajuste(aj, 'processo.risco_dias').valor, 3);
  assert.equal(ajuste(aj, 'processo.risco_dias').travado, true);
  assert.equal((await api('/api/ajustes', { method: 'PATCH', body: { 'processo.risco_dias': 9 }, headers: na(A1) })).status, 409);
  assert.equal(ajuste(await emB1('/api/ajustes'), 'processo.risco_dias').valor, 2, 'outra empresa não é afetada');
  assert.equal((await api(`/api/rede/regras/${empA.empresa.id}`, { method: 'PATCH', body: { 'processo.risco_dias': { valor: null, travado: true } } })).status, 400, 'travar sem valor');
  assert.equal((await api('/api/ajustes', { method: 'PATCH', body: { 'aviso.atraso': 'talvez' }, headers: na(A1) })).status, 400);
  assert.equal((await api('/api/ajustes', { method: 'PATCH', body: { 'nao.existe': 1 }, headers: na(A1) })).status, 400);
  // destravar e tirar o valor da empresa: volta o da unidade.
  await naCentral({ 'processo.risco_dias': { valor: null, travado: false } });
  assert.equal(ajuste(await emA1('/api/ajustes'), 'processo.risco_dias').valor, 5);

  // ── Transferência: a unidade mais perto ─────────────────────────────
  const cli = await emA1('/api/contacts', { method: 'POST', body: { name: 'Paciente Paulista', phone: '5511988887777' } });
  await emA1(`/api/contacts/${cli.id}/notas`, { method: 'POST', body: { texto: 'Prefere atendimento à tarde.' } });
  const op = await emA1(`/api/contacts/${cli.id}/transferir`);
  assert.equal(op.permitido, true);
  assert.equal(op.maisPerto, A2, 'telefone de SP: a unidade de SP é a mais perto');
  assert.equal(op.unidades[0].id, A2);
  assert.ok(op.unidades.find((u) => u.id === B1 && !u.mesmaEmpresa), 'o dono vê a outra empresa, marcada');
  assert.equal((await api(`/api/contacts/${cli.id}/transferir`, { method: 'POST', body: { unidade_id: A2 }, headers: na(A1) })).status, 400, 'motivo obrigatório');
  const tr = await emA1(`/api/contacts/${cli.id}/transferir`, { method: 'POST', body: { unidade_id: A2, motivo: 'Mora em São Paulo' } });
  assert.equal(tr.destino.nome, 'SP Paulista');
  assert.equal(tr.notas, 1);
  // origem: marcado, nada some.
  const naOrigem = (await emA1('/api/bootstrap')).contacts.find((c) => c.id === cli.id);
  assert.ok(naOrigem, 'continua na origem');
  assert.equal(naOrigem.transferido_para_nome, 'SP Paulista');
  assert.equal((await api(`/api/contacts/${cli.id}/transferir`, { method: 'POST', body: { unidade_id: A2, motivo: 'de novo' }, headers: na(A1) })).status, 409);
  const tlA1 = (await emA1(`/api/contacts/${cli.id}/linha-do-tempo`)).itens;
  assert.ok(tlA1.some((e) => e.tipo === 'cliente.transferido' && e.motivo === 'Mora em São Paulo'));
  // destino: cliente novo com nota, evento e aviso.
  const noDestino = (await emA2('/api/bootstrap')).contacts.find((c) => c.phone === '5511988887777');
  assert.ok(noDestino);
  assert.equal(noDestino.id, tr.clienteNoDestino);
  assert.equal(noDestino.recebido_de_nome, 'BH Centro');
  const msgsA2 = await emA2(`/api/contacts/${noDestino.id}/messages?notas=1`);
  const notasA2 = (Array.isArray(msgsA2) ? msgsA2 : msgsA2.messages).map((m) => m.body);
  assert.ok(notasA2.some((n) => /Recebido de BH Centro/.test(n)));
  assert.ok(notasA2.includes('Prefere atendimento à tarde.'));
  assert.ok((await emA2(`/api/contacts/${noDestino.id}/linha-do-tempo`)).itens.some((e) => e.tipo === 'cliente.recebido'));
  const avA2 = await emA2('/api/avisos');
  assert.ok(avA2.avisos.some((a) => a.tipo === 'transferencia' && a.clienteId === noDestino.id));
  assert.ok(!(await emB1('/api/bootstrap')).contacts.some((c) => c.phone === '5511988887777'), 'a outra empresa não recebe');

  // telefone que o destino já tem: junta, não duplica.
  const dup = await emA1('/api/contacts', { method: 'POST', body: { name: 'Ana', phone: '5531977776666' } });
  const jaEra = await emA2('/api/contacts', { method: 'POST', body: { name: 'Ana Souza', phone: '5531977776666' } });
  const tr2 = await emA1(`/api/contacts/${dup.id}/transferir`, { method: 'POST', body: { unidade_id: A2, motivo: 'Já é paciente de lá' } });
  assert.equal(tr2.juntou, true);
  assert.equal(tr2.clienteNoDestino, jaEra.id);
  assert.equal((await emA2('/api/bootstrap')).contacts.filter((c) => c.phone === '5531977776666').length, 1);

  // ajuste desliga a transferência.
  await emA1('/api/ajustes', { method: 'PATCH', body: { 'transferencia.permitida': false } });
  const outro = await emA1('/api/contacts', { method: 'POST', body: { name: 'Outro', phone: '5531966665555' } });
  assert.equal((await api(`/api/contacts/${outro.id}/transferir`, { method: 'POST', body: { unidade_id: A2, motivo: 'x' }, headers: na(A1) })).status, 403);
  await emA1('/api/ajustes', { method: 'PATCH', body: { 'transferencia.permitida': null } });

  // ── Permissões ───────────────────────────────────────────────────────
  const cargos = (await ok('/api/rede/cargos')).cargos;
  const entra = async (email, cargoNome) => {
    const cargoId = cargos.find((c) => c.nome === cargoNome).id;
    const p = await ok('/api/rede/pessoas', { method: 'POST', body: { nome: cargoNome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A1, cargoId }] } });
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return { api: (path, init = {}) => c(path, { ...init, headers: { ...(init.headers || {}), ...na(A1) } }), id: p.pessoa.id };
  };
  const gestor = await entra('gestor@t.local', 'Gestor de unidade');
  const atendente = await entra('at@t.local', 'Atendente');
  assert.equal((await gestor.api(`/api/contacts/${outro.id}/transferir`, { method: 'POST', body: { unidade_id: B1, motivo: 'x' } })).status, 403, 'gestor não manda para outra empresa');
  const opG = (await gestor.api(`/api/contacts/${outro.id}/transferir`)).json;
  assert.ok(!opG.unidades.some((u) => u.id === B1), 'nem vê a outra empresa');
  assert.equal((await atendente.api(`/api/contacts/${outro.id}/transferir`, { method: 'POST', body: { unidade_id: A2, motivo: 'x' } })).status, 403, 'Atendente não transfere');
  assert.equal((await gestor.api('/api/ajustes')).json.podeEmpresa, false, 'gestor de unidade não define pela empresa');
  assert.equal((await gestor.api('/api/ajustes/empresa', { method: 'PATCH', body: { 'aviso.atraso': { valor: false, travado: true } } })).status, 403);
  assert.equal((await gestor.api('/api/ajustes', { method: 'PATCH', body: { 'aviso.trava_dias': 0 } })).status, 200, 'mas ajusta a unidade');
  assert.equal((await atendente.api('/api/ajustes')).status, 403, 'Atendente não vê configurações');

  // ── Avisos ───────────────────────────────────────────────────────────
  const modelo = await emA1('/api/processos/modelos', { method: 'POST', body: { nome: 'Tratamento', dias_uteis: false, etapas: [{ nome: 'Avaliação', duracao_dias: 2 }, { nome: 'Execução', duracao_dias: 5 }] } });
  const p1 = await emA1('/api/processos', { method: 'POST', body: { cliente_id: outro.id, modelo_id: modelo.id, inicio: soma(hoje, -10), responsavel_id: atendente.id } });
  const p2 = await emA1('/api/processos', { method: 'POST', body: { cliente_id: outro.id, modelo_id: modelo.id, inicio: soma(hoje, -10) } });
  await emA1(`/api/processos/${p2.id}/etapas/${p2.etapas[1].id}/acao`, { method: 'POST', body: { acao: 'bloquear', tipo: 'fornecedor', motivo: 'Material não chegou' } });
  let av = (await gestor.api('/api/avisos')).json;
  const deP1 = av.avisos.filter((a) => a.processoId === p1.id);
  assert.ok(deP1.some((a) => a.tipo === 'atraso'), 'etapa atrasada avisa');
  assert.ok(av.avisos.some((a) => a.processoId === p2.id && a.tipo === 'trava'), 'trava avisa (0 dias = na hora)');
  const total = av.avisos.length;
  av = (await gestor.api('/api/avisos')).json;
  assert.equal(av.avisos.length, total, 'não repete o mesmo aviso');
  const doAt = (await atendente.api('/api/avisos')).json;
  assert.ok(doAt.avisos.length > 0 && doAt.avisos.every((a) => a.processoId === p1.id), 'responsável vê só os dele');
  // lido é por pessoa
  await gestor.api('/api/avisos/lidos', { method: 'POST', body: {} });
  assert.equal((await gestor.api('/api/avisos')).json.naoLidos, 0);
  assert.ok((await atendente.api('/api/avisos')).json.naoLidos > 0, 'o lido de um não apaga o do outro');
  // desligar o aviso de atraso: processo novo atrasado não avisa
  await emA1('/api/ajustes', { method: 'PATCH', body: { 'aviso.atraso': false } });
  const p3 = await emA1('/api/processos', { method: 'POST', body: { cliente_id: outro.id, modelo_id: modelo.id, inicio: soma(hoje, -10) } });
  av = await emA1('/api/avisos');
  assert.ok(!av.avisos.some((a) => a.processoId === p3.id && a.tipo === 'atraso'));
  // outra unidade não vê os avisos daqui
  assert.ok(!(await emA2('/api/avisos')).avisos.some((a) => a.processoId === p1.id));

  console.log('✅ Ajustes em 2 camadas (empresa trava), transferência para a unidade mais perto (origem marcada, destino junta), avisos por pessoa.');
} finally {
  stop();
}
