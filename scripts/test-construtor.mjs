/**
 * V2 Fase 2 (Construtor): calendário da empresa/unidade, campos próprios,
 * regras "quando → então" e salvar processo como modelo.
 *   node scripts/test-construtor.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const soma = (d, n) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const drenar = () => ok('/api/construtor/regras-rodar', { method: 'POST', body: {} });
try {
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Joana Prado', phone: '5531944443333' } });

  // ── Calendário ───────────────────────────────────────────────────────
  const m5 = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Cinco dias', dias_uteis: true, etapas: [{ nome: 'Trabalho', duracao_dias: 5 }] } });
  const proc = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: m5.id, inicio: '2027-03-01' } });
  const prevista = async () => (await ok(`/api/processos/${proc.id}`)).etapas[0];
  assert.equal((await prevista()).data_prevista, '2027-03-08', 'seg a sex, sem feriado');
  let cal = await ok('/api/calendario');
  assert.deepEqual(cal.empresa.semana, [1, 2, 3, 4, 5]);
  assert.ok(cal.proximas.length > 0, 'mostra os próximos feriados');
  assert.equal((await api('/api/calendario/unidade', { method: 'PUT', body: { folgas: [{ de: '2027-03-03' }] } })).status, 400, 'folga sem nome');
  cal = await ok('/api/calendario/unidade', { method: 'PUT', body: { folgas: [{ de: '2027-03-03', nome: 'Aniversário da cidade' }] } });
  assert.equal(cal.processosRecalculados, 1);
  assert.equal((await prevista()).data_prevista, '2027-03-09', 'feriado da cidade empurra');
  assert.equal((await api('/api/calendario/empresa', { method: 'PUT', body: { semana: [], folgas: [] } })).status, 400, 'sem dia de trabalho');
  await ok('/api/calendario/empresa', { method: 'PUT', body: { semana: [1, 2, 3, 4, 5, 6], nacionais: true, folgas: [] } });
  assert.equal((await prevista()).data_prevista, '2027-03-08', 'sábado conta: volta um dia');
  await ok('/api/calendario/empresa', { method: 'PUT', body: { semana: [1, 2, 3, 4, 5, 6], folgas: [{ de: '2027-03-08', ate: '2027-03-10', nome: 'Recesso' }] } });
  let e = await prevista();
  assert.equal(e.data_prevista, '2027-03-11', 'recesso da empresa empurra');
  assert.equal(e.data_planejada, '2027-03-08', 'a planejada nunca muda');
  await ok('/api/calendario/empresa', { method: 'PUT', body: { semana: [1, 2, 3, 4, 5], folgas: [] } });
  await ok('/api/calendario/unidade', { method: 'PUT', body: { folgas: [] } });
  assert.equal((await prevista()).data_prevista, '2027-03-08');

  // ── Campos próprios ──────────────────────────────────────────────────
  const plano = await ok('/api/construtor/campos', { method: 'POST', body: { entidade: 'cliente', nome: 'Plano', tipo: 'lista', opcoes: ['Básico', 'Premium'] } });
  await ok('/api/construtor/campos', { method: 'POST', body: { entidade: 'cliente', nome: 'Quem aprova', tipo: 'texto' } });
  const aniversario = await ok('/api/construtor/campos', { method: 'POST', body: { entidade: 'cliente', nome: 'Aniversário', tipo: 'data' } });
  const area = await ok('/api/construtor/campos', { method: 'POST', body: { entidade: 'processo', nome: 'Metragem', tipo: 'numero', obrigatorio: true } });
  assert.equal((await api('/api/construtor/campos', { method: 'POST', body: { entidade: 'cliente', nome: 'plano', tipo: 'texto' } })).status, 409, 'nome repetido');
  assert.equal((await api('/api/construtor/campos', { method: 'POST', body: { entidade: 'cliente', nome: 'Cor', tipo: 'lista', opcoes: [] } })).status, 400, 'lista sem opções');
  assert.equal((await api('/api/construtor/campos', { method: 'POST', body: { entidade: 'pedido', nome: 'X', tipo: 'texto' } })).status, 400);
  let v = await ok(`/api/campos/cliente/${cli.id}`);
  assert.equal(v.campos.length, 3);
  assert.equal((await api(`/api/campos/cliente/${cli.id}`, { method: 'PUT', body: { valores: { [plano.id]: 'Ouro' } } })).status, 400, 'fora da lista');
  assert.equal((await api(`/api/campos/cliente/${cli.id}`, { method: 'PUT', body: { valores: { [aniversario.id]: '31/02/2027' } } })).status, 400);
  v = await ok(`/api/campos/cliente/${cli.id}`, { method: 'PUT', body: { valores: { [plano.id]: 'Básico', [aniversario.id]: '1990-05-12' } } });
  assert.equal(v.valores[plano.id], 'Básico');
  const pv = await ok(`/api/campos/processo/${proc.id}`);
  assert.deepEqual(pv.faltam, ['Metragem'], 'avisa obrigatório vazio');
  await ok(`/api/campos/processo/${proc.id}`, { method: 'PUT', body: { valores: { [area.id]: '42,5' } } });
  assert.equal((await ok(`/api/campos/processo/${proc.id}`)).valores[area.id], '42.5');
  let tl = (await ok(`/api/contacts/${cli.id}/linha-do-tempo?limite=200`)).itens;
  assert.ok(tl.some((x) => x.tipo === 'campo.alterado' && /Plano: — → Básico/.test(x.resumo)));
  assert.ok(tl.some((x) => x.tipo === 'campo.alterado' && /Metragem/.test(x.resumo)), 'campo do processo cai na linha do tempo do cliente');
  await ok(`/api/construtor/campos/${aniversario.id}`, { method: 'PUT', body: { arquivado: true } });
  assert.equal((await ok(`/api/campos/cliente/${cli.id}`)).campos.length, 2, 'arquivado sai do formulário');

  // ── Regras ───────────────────────────────────────────────────────────
  const site = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Site', dias_uteis: false, etapas: [{ nome: 'Briefing', duracao_dias: 3 }, { nome: 'Layout', duracao_dias: 5 }] } });
  const reg = (await ok('/api/construtor/regras')).funil.map((f) => f.id);
  assert.equal((await api('/api/construtor/regras', { method: 'POST', body: { nome: 'x', gatilho: { tipo: 'etapa.concluida' }, acoes: [] } })).status, 400, 'precisa de ação');
  assert.equal((await api('/api/construtor/regras', { method: 'POST', body: { nome: 'x', gatilho: { tipo: 'nada' }, acoes: [{ tipo: 'avisar' }] } })).status, 400);
  const r1 = await ok('/api/construtor/regras', {
    method: 'POST',
    body: {
      nome: 'Briefing pronto',
      gatilho: { tipo: 'etapa.concluida', modelo_id: site.id, etapa: 'brief' },
      acoes: [
        { tipo: 'avisar', para: 'gestores', texto: '{cliente} terminou {etapa} em {processo}' },
        { tipo: 'atividade', texto: 'Ligar para {primeiro_nome} sobre o layout' },
        { tipo: 'funil', etapa: reg[2] },
        { tipo: 'mensagem', texto: 'Oi {primeiro_nome}! O briefing do {processo} ficou pronto.' },
      ],
    },
  });
  const pSite = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: site.id, inicio: hoje } });
  const pOutro = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: m5.id, inicio: hoje } });
  await ok(`/api/processos/${pOutro.id}/etapas/${pOutro.etapas[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await drenar();
  assert.equal((await ok(`/api/construtor/regras/${r1.id}/execucoes`)).execucoes.length, 0, 'outro modelo não dispara');
  await ok(`/api/processos/${pSite.id}/etapas/${pSite.etapas[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await drenar();
  const ex = (await ok(`/api/construtor/regras/${r1.id}/execucoes`)).execucoes;
  assert.equal(ex.length, 1);
  assert.ok(ex[0].resultado.every((x) => x.ok), JSON.stringify(ex[0].resultado));
  const boot = await ok('/api/bootstrap');
  const c2 = boot.contacts.find((c) => c.id === cli.id);
  assert.equal(c2.stage, reg[2], 'mudou no funil');
  assert.ok(JSON.parse(c2.dossier_json).checklist.some((t) => t.text === 'Ligar para Joana sobre o layout'), 'atividade com variáveis');
  const msgs = await ok(`/api/contacts/${cli.id}/messages`);
  assert.ok(msgs.some((m) => m.agent_name === 'Regra: Briefing pronto' && /Oi Joana! O briefing do PR-\d+ · Site ficou pronto\./.test(m.body)));
  const av = await ok('/api/avisos');
  assert.ok(av.avisos.some((a) => a.tipo === 'regra' && /Joana Prado terminou Briefing em PR-/.test(a.texto)));
  assert.ok((await ok(`/api/contacts/${cli.id}/linha-do-tempo?limite=200`)).itens.some((x) => x.tipo === 'regra.executada'));

  // Campo mudou → abre processo; regra não dispara regra.
  const r2 = await ok('/api/construtor/regras', { method: 'POST', body: { nome: 'Premium ganha onboarding', gatilho: { tipo: 'campo.alterado', campo_id: plano.id, valor: 'Premium' }, acoes: [{ tipo: 'processo', modelo_id: site.id }] } });
  const r3 = await ok('/api/construtor/regras', { method: 'POST', body: { nome: 'Processo novo', gatilho: { tipo: 'processo.criado' }, acoes: [{ tipo: 'atividade', texto: 'Conferir {processo}' }] } });
  const antes = (await ok(`/api/processos?cliente=${cli.id}`)).processos.length;
  await ok(`/api/campos/cliente/${cli.id}`, { method: 'PUT', body: { valores: { [plano.id]: 'Premium' } } });
  await drenar();
  assert.equal((await ok(`/api/processos?cliente=${cli.id}`)).processos.length, antes + 1, 'Premium abriu o processo');
  assert.equal((await ok(`/api/construtor/regras/${r3.id}/execucoes`)).execucoes.length, 0, 'o processo aberto pela regra não dispara outra regra');
  await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, titulo: 'Avulso', inicio: hoje } });
  await drenar();
  assert.equal((await ok(`/api/construtor/regras/${r3.id}/execucoes`)).execucoes.length, 1, 'processo aberto por pessoa dispara');
  assert.equal((await ok(`/api/construtor/regras/${r2.id}/execucoes`)).execucoes.length, 1);

  // Tempo: prazo chegando em 3 dias. Roda uma vez só.
  const r4 = await ok('/api/construtor/regras', { method: 'POST', body: { nome: 'Lembrete de prazo', gatilho: { tipo: 'prazo.chegando', modelo_id: site.id, dias: 3 }, acoes: [{ tipo: 'avisar', para: 'responsavel', texto: '{etapa} vence {data}' }] } });
  const pTempo = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: site.id, inicio: hoje } });
  assert.equal(pTempo.etapas[0].data_prevista, soma(hoje, 3));
  assert.ok((await drenar()).disparos >= 1);
  assert.equal((await drenar()).disparos, 0, 'não repete');
  assert.ok((await ok(`/api/construtor/regras/${r4.id}/execucoes`)).execucoes.some((x) => x.resumo.includes('Briefing')));

  // Mensagem respeita o atendente que assumiu.
  await ok(`/api/contacts/${cli.id}/send`, { method: 'POST', body: { text: 'Oi, aqui é a Bia da equipe.' } });
  const pPausa = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: site.id, inicio: hoje } });
  await ok(`/api/processos/${pPausa.id}/etapas/${pPausa.etapas[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await drenar();
  const ult = (await ok(`/api/construtor/regras/${r1.id}/execucoes`)).execucoes[0];
  assert.match(ult.resultado.find((x) => x.acao === 'mensagem').detalhe, /atendente assumiu/);
  // Desligar a regra.
  await ok(`/api/construtor/regras/${r1.id}`, { method: 'PUT', body: { ...r1, ativa: false } });
  const pDesl = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: site.id, inicio: hoje } });
  await ok(`/api/processos/${pDesl.id}/etapas/${pDesl.etapas[0].id}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  await drenar();
  assert.equal((await ok(`/api/construtor/regras/${r1.id}/execucoes`)).execucoes.length, 2, 'desligada não roda');

  // ── Salvar como modelo ───────────────────────────────────────────────
  await ok(`/api/processos/${pTempo.id}/etapas`, { method: 'POST', body: { nome: 'Fotos do cliente', duracao_dias: 2, depois_de: pTempo.etapas[0].id } });
  const novo = await ok(`/api/processos/${pTempo.id}/salvar-como-modelo`, { method: 'POST', body: { modo: 'novo', nome: 'Site com fotos' } });
  assert.deepEqual(novo.etapas.map((x) => x.nome), ['Briefing', 'Fotos do cliente', 'Layout']);
  assert.equal(novo.dias_uteis, false);
  const atualizado = await ok(`/api/processos/${pTempo.id}/salvar-como-modelo`, { method: 'POST', body: { modo: 'atualizar' } });
  assert.equal(atualizado.id, site.id);
  assert.equal(atualizado.versao, 2);
  assert.equal((await api(`/api/processos/${proc.id}/salvar-como-modelo`, { method: 'POST', body: { modo: 'atualizar' } })).status, 200);

  // ── Permissões ───────────────────────────────────────────────────────
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const entra = async (email, cargoNome) => {
    const cargoId = cargos.find((c) => c.nome === cargoNome).id;
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome: cargoNome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } });
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return c;
  };
  const at = await entra('at@t.local', 'Atendente');
  assert.equal((await at('/api/construtor/campos', { method: 'POST', body: { entidade: 'cliente', nome: 'Y', tipo: 'texto' } })).status, 403, 'Atendente não cria campo');
  assert.equal((await at('/api/construtor/regras')).status, 403, 'nem vê as regras');
  assert.equal((await at('/api/calendario/unidade', { method: 'PUT', body: { folgas: [] } })).status, 403);
  assert.equal((await at(`/api/processos/${pTempo.id}/salvar-como-modelo`, { method: 'POST', body: { modo: 'novo' } })).status, 403, 'nem cria modelo pelo processo');
  assert.equal((await at(`/api/campos/processo/${proc.id}`)).status, 200, 'mas vê os campos do processo');
  const fin = await entra('fin@t.local', 'Financeiro');
  assert.equal((await fin(`/api/campos/processo/${proc.id}`, { method: 'PUT', body: { valores: { [area.id]: 10 } } })).status, 403, 'Financeiro só vê processo');
  assert.equal((await api('/api/campos/pedido/x')).status, 404, 'entidade desconhecida não tem rota');

  console.log('✅ Construtor: calendário (cidade, sábado, recesso), campos próprios com histórico, regras de evento e de tempo sem laço, salvar como modelo, permissões.');
} finally {
  stop();
}
