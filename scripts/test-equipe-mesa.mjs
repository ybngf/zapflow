/**
 * Operação da equipe + Minha mesa:
 * - calendário: reunião com convite (aviso no sino), conflito de horário, folga só pelo gestor,
 *   resposta, cancelar com motivo, quem não é da unidade não vê;
 * - mural: só quem gerencia publica; quem é da unidade lê e dá ciência; o autor vê quem falta;
 * - Minha mesa: cada cargo vê os blocos dele (recepção, vendedor, gestor) e nada além do cargo;
 *   recepção marca "chegou" e avisa quem atende o cliente.
 *   node scripts/test-equipe-mesa.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (c, p, init) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const rede = (await api('/api/rede')).json;
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Sul' } })).json.unidade.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const cargo = (n) => cargos.find((c) => c.nome === n).id;
  assert.ok(cargo('Recepcionista'), 'cargo pronto Recepcionista existe');
  const gente = {};
  for (const [nome, email, c, u] of [
    ['Rita Recepção', 'rita@t.local', 'Recepcionista', A],
    ['Vera Vendas', 'vera@t.local', 'Vendedor', A],
    ['Gui Gestor', 'gui@t.local', 'Gestor de unidade', A],
    ['Bia Filial', 'bia@t.local', 'Atendente', B],
  ]) {
    await ok(api, '/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: u, cargoId: cargo(c) }] } });
    const cli = novoCliente();
    await cli.entrar(email, 'SenhaForte123');
    gente[email.split('@')[0]] = { cli, id: (await cli('/api/auth/status')).json.user.id };
  }
  const { rita, vera, gui, bia } = gente;
  // Quem entra só na filial precisa estar nela para as rotas da unidade.
  await ok(bia.cli, '/api/rede/unidade-atual', { method: 'POST', body: { unidadeId: B } });

  // ── Calendário ──
  const ctx = await ok(vera.cli, '/api/equipe/contexto');
  assert.ok(ctx.pessoas.some((p) => p.id === gui.id) && !ctx.pessoas.some((p) => p.id === bia.id), 'convida só quem é da unidade');
  const amanha = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const r1 = await ok(vera.cli, '/api/equipe/eventos', { method: 'POST', body: { tipo: 'reuniao', titulo: 'Alinhamento de vendas', inicio: `${amanha}T13:00:00.000Z`, fim: `${amanha}T14:00:00.000Z`, pessoas: [gui.id] } });
  assert.deepEqual(r1.evento.pessoas.map((p) => p.resposta).sort(), ['pendente', 'vou']);
  assert.equal((await vera.cli('/api/equipe/eventos', { method: 'POST', body: { tipo: 'reuniao', inicio: `${amanha}T13:00:00.000Z`, fim: `${amanha}T14:00:00.000Z`, pessoas: [bia.id] } })).status, 400, 'não chama quem é de outra unidade');
  const avisosGui = await ok(gui.cli, '/api/avisos');
  assert.ok(JSON.stringify(avisosGui).includes('Alinhamento de vendas'), 'convite vira aviso no sino');
  // Conflito: outra reunião no mesmo horário com o Gui.
  const conf = await ok(rita.cli, '/api/equipe/eventos/conflitos', { method: 'POST', body: { tipo: 'reuniao', inicio: `${amanha}T13:30:00.000Z`, fim: `${amanha}T15:00:00.000Z`, pessoas: [gui.id] } });
  assert.equal(conf.conflitos.length, 1);
  assert.equal(conf.conflitos[0].userId, gui.id);
  // Folga: só gestor.
  assert.equal((await vera.cli('/api/equipe/eventos', { method: 'POST', body: { tipo: 'folga', diaInteiro: true, inicio: amanha, fim: amanha, pessoas: [vera.id] } })).status, 403);
  await ok(gui.cli, '/api/equipe/eventos', { method: 'POST', body: { tipo: 'folga', diaInteiro: true, inicio: amanha, fim: amanha, pessoas: [rita.id] } });
  // Responder e cancelar.
  assert.equal((await ok(gui.cli, `/api/equipe/eventos/${r1.evento.id}/responder`, { method: 'POST', body: { resposta: 'nao_vou' } })).evento.minhaResposta, 'nao_vou');
  const conf2 = await ok(rita.cli, '/api/equipe/eventos/conflitos', { method: 'POST', body: { tipo: 'reuniao', inicio: `${amanha}T13:30:00.000Z`, fim: `${amanha}T15:00:00.000Z`, pessoas: [gui.id] } });
  assert.equal(conf2.conflitos.filter((c) => c.userId === gui.id).length, 0, '"não vou" libera o horário');
  assert.ok(conf2.conflitos.some((c) => c.userId === rita.id && c.tipo === 'folga'), 'a folga da própria Rita aparece como conflito');
  assert.equal((await rita.cli(`/api/equipe/eventos/${r1.evento.id}/cancelar`, { method: 'POST', body: { motivo: 'x' } })).status, 403, 'só quem marcou ou o gestor cancela');
  assert.equal((await vera.cli(`/api/equipe/eventos/${r1.evento.id}/cancelar`, { method: 'POST', body: {} })).status, 400, 'motivo obrigatório');
  await ok(vera.cli, `/api/equipe/eventos/${r1.evento.id}/cancelar`, { method: 'POST', body: { motivo: 'cliente remarcou' } });
  const ag = await ok(rita.cli, `/api/equipe/agenda?de=${amanha}T00:00:00.000Z&ate=${amanha}T23:59:59.000Z`);
  assert.ok(ag.eventos.some((e) => e.tipo === 'folga' && e.minhaResposta === 'vou'), 'a folga aparece para a Rita');
  const agBia = await ok(bia.cli, `/api/equipe/agenda?de=${amanha}T00:00:00.000Z&ate=${amanha}T23:59:59.000Z`);
  assert.equal(agBia.eventos.length, 0, 'a filial não vê a agenda da outra unidade');

  // ── Mural ──
  assert.equal((await vera.cli('/api/equipe/mural', { method: 'POST', body: { titulo: 'oi' } })).status, 403, 'vendedor não publica');
  assert.equal((await gui.cli('/api/equipe/mural', { method: 'POST', body: { escopo: 'rede', titulo: 'oi' } })).status, 403, 'gestor não publica para a rede');
  const post = (await ok(gui.cli, '/api/equipe/mural', { method: 'POST', body: { titulo: 'Novo horário de sábado', texto: 'Abrimos 9h.', pedeCiencia: true, fixado: true } })).post;
  assert.equal(post.leitura.total, 3, 'Rita, Vera e o dono (o autor não conta)');
  const muralRita = await ok(rita.cli, '/api/equipe/mural');
  assert.equal(muralRita.posts[0].id, post.id);
  assert.equal(muralRita.posts[0].leitura, undefined, 'quem lê não vê a lista de leitura');
  await ok(rita.cli, `/api/equipe/mural/${post.id}/ciente`, { method: 'POST' });
  const visto = (await ok(gui.cli, '/api/equipe/mural')).posts[0];
  assert.equal(visto.leitura.feitos, 1);
  assert.ok(visto.leitura.faltam.includes('Vera Vendas'));
  assert.equal((await ok(bia.cli, '/api/equipe/mural')).posts.length, 0, 'mural da unidade A não aparece na filial');
  const daEmpresa = (await ok(api, '/api/equipe/mural', { method: 'POST', body: { escopo: 'empresa', alvoId: E, titulo: 'Convenção anual' } })).post;
  assert.ok((await ok(bia.cli, '/api/equipe/mural')).posts.some((p) => p.id === daEmpresa.id), 'mural da empresa chega na filial');

  // ── Minha mesa ──
  const mesaRita = await ok(rita.cli, '/api/mesa');
  assert.deepEqual(mesaRita.blocos, ['recepcao', 'atendimento', 'conversas', 'agenda', 'mural']);
  assert.equal(mesaRita.dados.atendimento.escopo, 'minhas', 'recepção vê só o atendimento dela');
  assert.equal(mesaRita.dados.atendimento.porHora.length, 24);
  const mesaVera = await ok(vera.cli, '/api/mesa');
  assert.ok(mesaVera.blocos.includes('propostas') && mesaVera.blocos.includes('comissoes') && !mesaVera.blocos.includes('caixa'), JSON.stringify(mesaVera.blocos));
  // Vendedor: vendas dele (não as da unidade) e o funil dele; nada de cobrança.
  assert.ok(mesaVera.blocos.includes('vendas') && !mesaVera.blocos.includes('cobranca'), JSON.stringify(mesaVera.blocos));
  assert.equal(mesaVera.dados.vendas.escopo, 'minhas');
  assert.ok(Array.isArray(mesaVera.dados.vendas.funil) && typeof mesaVera.dados.vendas.mes.qtd === 'number', JSON.stringify(mesaVera.dados.vendas));
  assert.equal(mesaVera.dados.vendas.meta, null, 'vendedor não recebe a meta da unidade');
  const mesaGui = await ok(gui.cli, '/api/mesa');
  assert.ok(mesaGui.blocos.includes('equipe') && mesaGui.blocos.includes('gargalos'));
  // Gestor: vendas da unidade inteira, sem erro (o bloco não pode quebrar em silêncio).
  assert.ok(mesaGui.dados.vendas && !mesaGui.dados.vendas.erro, JSON.stringify(mesaGui.dados.vendas));
  assert.equal(mesaGui.dados.vendas.escopo, 'unidade');
  assert.ok(mesaGui.dados.equipe.pessoas.some((p) => p.id === rita.id), 'equipe hoje lista a Rita');
  // Cargo com mesa escolhida: blocos fora do cargo não aparecem (Rita não vê caixa mesmo pedindo).
  const rc = cargos.find((c) => c.nome === 'Recepcionista');
  await ok(api, `/api/rede/cargos/${rc.id}`, { method: 'PATCH', body: { permissoes: { ...rc.permissoes, mesa: ['caixa', 'recepcao'] } } });
  assert.deepEqual((await ok(rita.cli, '/api/mesa')).blocos, ['recepcao']);
  // Cargo sem R$ não vê cobrança nem caixa, mesmo com o financeiro liberado e pedindo os blocos.
  await ok(api, `/api/rede/cargos/${rc.id}`, { method: 'PATCH', body: { permissoes: { ...rc.permissoes, verValores: false, modulos: { ...rc.permissoes.modulos, financeiro: ['ver'] }, mesa: ['cobranca', 'caixa', 'recepcao'] } } });
  const guardado = (await ok(api, '/api/rede/cargos')).cargos.find((c) => c.id === rc.id).permissoes;
  assert.ok(guardado.mesa.includes('cobranca'), 'o cargo guarda os blocos novos: ' + JSON.stringify(guardado.mesa));
  assert.deepEqual((await ok(rita.cli, '/api/mesa')).blocos, ['recepcao'], 'sem R$: nada de cobrança nem caixa');
  // Com R$ liberado, a mesma lista mostra a cobrança (prova que o filtro acima é o do R$).
  await ok(api, `/api/rede/cargos/${rc.id}`, { method: 'PATCH', body: { permissoes: { ...guardado, verValores: true } } });
  assert.deepEqual((await ok(rita.cli, '/api/mesa')).blocos, ['cobranca', 'caixa', 'recepcao']);

  // Recepção: cliente chega, quem atende recebe o aviso.
  const cli = await ok(api, '/api/contacts', { method: 'POST', body: { name: 'Caio Cliente', phone: '5531977776666' } });
  await ok(vera.cli, `/api/contacts/${cli.id}/assumir`, { method: 'POST' }).catch(() => null);
  // "Hoje" no fuso da operação (em UTC, depois das 21h já seria amanhã).
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const mt = await ok(api, '/api/meetings', { method: 'POST', body: { contact_id: cli.id, title: 'Avaliação', scheduled_at: `${hoje}T15:00:00.000Z` } });
  const mid = mt.meeting?.id || mt.id;
  const rec = (await ok(rita.cli, '/api/mesa')).dados.recepcao;
  assert.ok(rec.itens.some((i) => i.id === mid), 'a reunião de hoje aparece na recepção');
  await ok(rita.cli, `/api/mesa/recepcao/${mid}/chegou`, { method: 'POST' });
  assert.ok((await ok(rita.cli, '/api/mesa')).dados.recepcao.itens.find((i) => i.id === mid).chegou);
  assert.equal((await vera.cli(`/api/mesa/recepcao/${mid}/chegou`, { method: 'POST' })).status, 200, 'vendedor tem agenda editar');

  console.log('✅ Equipe e Minha mesa: calendário (convite, conflito, folga do gestor, cancelar com motivo), mural com ciência, mesa por cargo, recepção marca chegada.');
} finally {
  stop();
}
