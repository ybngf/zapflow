/**
 * Fase 1 da V2: processos do cliente pelas rotas (modelo, cronograma com dias
 * úteis e feriado, 4 datas, impacto de prazo, cronograma próprio do cliente,
 * entregáveis, contrato que abre processo, cabine e permissões).
 *   node scripts/test-processos.mjs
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
  const cliente = await ok('/api/contacts', { method: 'POST', body: { name: 'Clínica Sorriso', phone: '5531966665555' } });

  // ── Modelo da empresa (nome e etapas dela) ───────────────────────────
  const modelo = await ok('/api/processos/modelos', {
    method: 'POST',
    body: {
      nome: 'Projeto de site',
      dias_uteis: true,
      etapas: [
        { nome: 'Briefing', duracao_dias: 3, entregaveis: [{ nome: 'Briefing aprovado', obrigatorio: true }] },
        { nome: 'Layout', duracao_dias: 5 },
        { nome: 'Desenvolvimento', duracao_dias: 10 },
        { nome: 'Fotos', duracao_dias: 4, paralela: true },
        { nome: 'Revisão', duracao_dias: 2 },
      ],
    },
  });
  assert.equal(modelo.versao, 1);
  assert.equal((await api('/api/processos/modelos', { method: 'POST', body: { nome: '', etapas: [] } })).status, 400);

  // ── Processo do cliente: segunda, 01/03/2027, dias úteis ─────────────
  const proc = await ok('/api/processos', {
    method: 'POST',
    body: { cliente_id: cliente.id, modelo_id: modelo.id, inicio: '2027-03-01', prometido: '2027-04-05' },
  });
  assert.equal(proc.numero, 'PR-00001');
  assert.equal(proc.titulo, 'Projeto de site');
  const data = (pr, nome, campo = 'data_prevista') => pr.etapas.find((e) => e.nome === nome)[campo];
  assert.equal(data(proc, 'Briefing'), '2027-03-04');
  assert.equal(data(proc, 'Layout'), '2027-03-11');
  assert.equal(data(proc, 'Desenvolvimento'), '2027-03-25');
  assert.equal(data(proc, 'Fotos', 'data_inicio_prevista'), '2027-03-11', 'paralela começa junto com a anterior');
  assert.equal(data(proc, 'Fotos'), '2027-03-17');
  assert.equal(data(proc, 'Revisão'), '2027-03-30', 'pula a Sexta-feira Santa (26/03) e o fim de semana');
  assert.equal(data(proc, 'Revisão', 'data_planejada'), '2027-03-30');
  assert.equal(data(proc, 'Revisão', 'data_comprometida'), '2027-04-05', 'o prometido fica na última etapa');
  assert.equal(proc.resumo.saude, 'em_dia');
  assert.equal(proc.resumo.falta.etapas, 5);

  // ── Mudar a previsão: impacto antes, motivo obrigatório ──────────────
  const layout = proc.etapas.find((e) => e.nome === 'Layout');
  const url = (etapa) => `/api/processos/${proc.id}/etapas/${etapa.id}`;
  const sim = await ok(`${url(layout)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-03-16', simular: true } });
  const imp = Object.fromEntries(sim.impacto.map((x) => [x.nome, x.para]));
  assert.equal(imp.Layout, '2027-03-16');
  assert.equal(imp.Desenvolvimento, '2027-03-31');
  assert.equal(imp.Revisão, '2027-04-02');
  assert.equal(sim.estouraPromessa.length, 0);
  assert.equal(data(await ok(`/api/processos/${proc.id}`), 'Layout'), '2027-03-11', 'simular não grava');
  assert.equal((await api(`${url(layout)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-03-16' } })).status, 400, 'sem motivo, não muda');
  assert.equal((await api(`${url(layout)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-02-01', motivo: 'x' } })).status, 400, 'antes do início da etapa');
  let r = await ok(`${url(layout)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-03-16', motivo: 'Cliente pediu outra paleta' } });
  assert.equal(data(r.processo, 'Revisão'), '2027-04-02');
  assert.equal(data(r.processo, 'Revisão', 'data_planejada'), '2027-03-30', 'a planejada nunca muda');

  // Passar da promessa: em risco.
  const sim2 = await ok(`${url(layout)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-03-25', simular: true } });
  assert.equal(sim2.estouraPromessa.length, 1, 'avisa que estoura o prometido');
  r = await ok(`${url(layout)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-03-25', motivo: 'Fornecedor de fontes atrasou' } });
  assert.equal(r.processo.resumo.saude, 'em_risco');
  // Duração nova solta a data fixada.
  r = await ok(url(layout), { method: 'PATCH', body: { duracao_dias: 6 } });
  assert.equal(data(r, 'Layout'), '2027-03-12');
  r = await ok(url(layout), { method: 'PATCH', body: { duracao_dias: 5 } });
  assert.equal(data(r, 'Layout'), '2027-03-11');
  assert.equal(r.resumo.saude, 'em_dia');

  // ── Cronograma próprio deste cliente (o modelo não muda) ─────────────
  r = await ok(`/api/processos/${proc.id}/etapas`, { method: 'POST', body: { nome: 'Tradução EN', duracao_dias: 3, depois_de: layout.id } });
  assert.equal(r.etapas[2].nome, 'Tradução EN');
  assert.equal(data(r, 'Tradução EN'), '2027-03-16');
  assert.equal(data(r, 'Desenvolvimento'), '2027-03-31', 'as seguintes andam');
  assert.equal(data(r, 'Tradução EN', 'data_planejada'), '2027-03-16');
  const modeloDepois = await ok(`/api/processos/modelos/${modelo.id}`);
  assert.equal(modeloDepois.etapas.length, 5, 'o modelo continua igual');
  assert.equal(modeloDepois.emUso, 1);
  r = await ok(url(layout), { method: 'PATCH', body: { nome: 'Layout e paleta' } });
  assert.equal((await ok(`/api/processos/modelos/${modelo.id}`)).etapas[1].nome, 'Layout');
  const traducao = r.etapas.find((e) => e.nome === 'Tradução EN');
  assert.equal((await api(`${url(traducao)}/acao`, { method: 'POST', body: { acao: 'pular' } })).status, 400, 'pular exige motivo');
  r = await ok(`${url(traducao)}/acao`, { method: 'POST', body: { acao: 'pular', motivo: 'Cliente desistiu da versão em inglês' } });
  assert.equal(data(r, 'Desenvolvimento'), '2027-03-25');

  // Reordenar: as concluídas não saem do lugar.
  const ids = r.etapas.map((e) => e.id);
  r = await ok(`/api/processos/${proc.id}/reordenar`, { method: 'POST', body: { ordem: [ids[0], ids[2], ids[1], ...ids.slice(3)] } });
  assert.equal(r.etapas[1].id, ids[2]);
  r = await ok(`/api/processos/${proc.id}/reordenar`, { method: 'POST', body: { ordem: ids } });

  // ── Andar as etapas ──────────────────────────────────────────────────
  const briefing = r.etapas[0];
  const ent = briefing.entregaveis[0];
  r = await ok(`${url(briefing)}/acao`, { method: 'POST', body: { acao: 'iniciar' } });
  assert.equal(r.status, 'execucao');
  r = await api(`${url(briefing)}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Briefing aprovado/, 'não conclui com entregável obrigatório pendente');
  await ok(`/api/processos/${proc.id}/entregaveis/${ent.id}`, { method: 'POST', body: { entregue: true, evidencia: 'https://drive/briefing.pdf' } });
  r = await ok(`${url(briefing)}/acao`, { method: 'POST', body: { acao: 'concluir' } });
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  assert.equal(r.etapas[0].data_realizada, hoje);
  assert.equal(data(r, 'Layout e paleta', 'data_inicio_prevista'), hoje, 'terminou cedo: a próxima pode começar já');
  assert.equal((await api(`/api/processos/${proc.id}/entregaveis/${ent.id}`, { method: 'POST', body: { entregue: false } })).status, 409, 'etapa concluída não reabre entregável');

  // Bloquear: tipo e motivo obrigatórios; aparece como trava na cabine.
  const lay = r.etapas.find((e) => e.nome === 'Layout e paleta');
  assert.equal((await api(`${url(lay)}/acao`, { method: 'POST', body: { acao: 'bloquear', tipo: 'cliente' } })).status, 400);
  await ok(`${url(lay)}/acao`, { method: 'POST', body: { acao: 'bloquear', tipo: 'cliente', motivo: 'Esperando o logo em alta' } });
  let cab = await ok(`/api/contacts/${cliente.id}/cabine`);
  assert.equal(cab.travado.etapa, 'Layout e paleta');
  assert.equal(cab.travado.tipo, 'cliente');
  assert.match(cab.travado.motivo, /logo/);
  assert.equal((await api(`${url(lay)}/acao`, { method: 'POST', body: { acao: 'concluir' } })).status, 409, 'bloqueada não conclui');
  await ok(`${url(lay)}/acao`, { method: 'POST', body: { acao: 'desbloquear' } });

  // Pausar o processo: quem causou e por quê.
  assert.equal((await api(`/api/processos/${proc.id}/acao`, { method: 'POST', body: { acao: 'pausar', motivo: 'Férias do cliente' } })).status, 400);
  r = await ok(`/api/processos/${proc.id}/acao`, { method: 'POST', body: { acao: 'pausar', tipo: 'cliente', motivo: 'Férias do cliente' } });
  assert.equal(r.resumo.saude, 'pausado');
  assert.equal((await api(`${url(lay)}/acao`, { method: 'POST', body: { acao: 'iniciar' } })).status, 409, 'pausado: etapas param');
  r = await ok(`/api/processos/${proc.id}/acao`, { method: 'POST', body: { acao: 'retomar' } });
  assert.equal(r.status, 'execucao');

  // ── Contrato com item que tem modelo abre o processo sozinho ─────────
  const prod = await ok('/api/products', { method: 'POST', body: { name: 'Site institucional', price: 4500, item_type: 'service' } });
  const prodId = (prod.product || prod).id;
  await ok(`/api/processos/modelos/${modelo.id}`, { method: 'PUT', body: { ...modeloDepois, produtos: [prodId] } });
  assert.equal((await ok(`/api/processos/modelos/${modelo.id}`)).versao, 2);
  assert.equal((await ok(`/api/processos/modelos/${modelo.id}`)).versaoAntiga, 1, 'avisa quantos processos usam a versão antiga');
  const prop = (await ok('/api/proposals', { method: 'POST', body: { contact_id: cliente.id, title: 'Site novo', content_md: 'Proposta', amount: 0 } })).proposal;
  await ok(`/api/proposals/${prop.id}/itens`, { method: 'PUT', body: { itens: [{ product_id: prodId }] } });
  await ok(`/api/proposals/${prop.id}/condicoes`, { method: 'PATCH', body: { prazo_entrega: '2027-12-20' } });
  const aceite = await ok(`/api/proposals/${prop.id}/aceitar`, { method: 'POST', body: { canal: 'presencial', quem: 'Dra. Ana' } });
  const doContrato = (await ok(`/api/processos?cliente=${cliente.id}`)).processos.find((p) => p.contratoId === aceite.contrato.id);
  assert.ok(doContrato, 'o contrato abriu o processo');
  assert.equal(doContrato.titulo, 'Site institucional');
  assert.equal(doContrato.prometido, '2027-12-20', 'o prazo do contrato vira a promessa');
  const rastro = await ok(`/api/rastro/contrato/${aceite.contrato.id}`);
  assert.ok(rastro.gerou.some((g) => g.tipo === 'processo'), 'contrato → processo no rastro');

  cab = await ok(`/api/contacts/${cliente.id}/cabine`);
  assert.equal(cab.processos.length, 2);
  assert.equal(cab.dinheiro.contratadoCents, 450000);
  assert.equal(cab.jornada.etapa, 'execucao', 'com processo aberto, a jornada está na execução');
  const passos = cab.jornada.etapas.map((e) => e.id);
  assert.ok(passos.indexOf('fechado') < passos.indexOf('execucao'), 'as etapas de venda ficam antes, já feitas');
  assert.ok(cab.falta.etapas >= 5);
  const tl = (await ok(`/api/contacts/${cliente.id}/linha-do-tempo?limite=200`)).itens.map((e) => e.tipo);
  for (const t of ['processo.criado', 'prazo.previsto', 'etapa.adicionada', 'etapa.pulada', 'etapa.concluida', 'etapa.bloqueada', 'processo.pausado', 'processo.retomado']) {
    assert.ok(tl.includes(t), `linha do tempo tem ${t}`);
  }

  // ── Permissões ───────────────────────────────────────────────────────
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const entra = async (email, cargoNome) => {
    const cargoId = cargos.find((c) => c.nome === cargoNome).id;
    assert.equal((await api('/api/rede/pessoas', { method: 'POST', body: { nome: cargoNome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } })).status, 200);
    const c = novoCliente();
    assert.equal((await c.entrar(email, 'SenhaForte123')).status, 200);
    return c;
  };
  const atendente = await entra('at@t.local', 'Atendente');
  const dev = (await ok(`/api/processos/${proc.id}`)).etapas.find((e) => e.nome === 'Desenvolvimento');
  assert.equal((await atendente(`/api/processos/${proc.id}`)).status, 200, 'Atendente vê');
  assert.equal((await atendente(`${url(dev)}/prazo`, { method: 'POST', body: { campo: 'prevista', data: '2027-04-01', motivo: 'Equipe reduzida' } })).status, 200, 'e anda o trabalho (editar)');
  assert.equal((await atendente('/api/processos', { method: 'POST', body: { cliente_id: cliente.id, titulo: 'x' } })).status, 403, 'mas não abre processo');
  const prometida = await atendente(`${url(dev)}/prazo`, { method: 'POST', body: { campo: 'comprometida', data: '2027-05-01', motivo: 'x' } });
  assert.equal(prometida.status, 403, 'nem mexe no prometido ao cliente');
  assert.equal((await atendente('/api/processos/modelos', { method: 'POST', body: { nome: 'x', etapas: [] } })).status, 403, 'nem cria modelo');
  const cabAt = (await atendente(`/api/contacts/${cliente.id}/cabine`)).json;
  assert.equal(cabAt.dinheiro, null, 'Atendente não vê dinheiro na cabine');
  assert.ok(Array.isArray(cabAt.processos));
  const fin = await entra('fin@t.local', 'Financeiro');
  assert.equal((await fin(`${url(dev)}/acao`, { method: 'POST', body: { acao: 'iniciar' } })).status, 403, 'Financeiro só vê');
  await ok(`${url(dev)}/prazo`, { method: 'POST', body: { campo: 'comprometida', data: '2027-05-01', motivo: 'Renegociado com a Dra. Ana' } });

  console.log('✅ Processos: modelo, cronograma em dias úteis com feriado, 4 datas, impacto de prazo, cronograma do cliente, entregáveis, travas, pausa, contrato que abre processo, cabine e permissões.');
} finally {
  stop();
}
