/**
 * Segurança: hierarquia nos cargos.
 * 1. Mexer nos acessos de alguém: só de quem está abaixo (antes, o supervisor rebaixava o gestor).
 * 2. Ver como: só quem não enxerga mais do que você (antes, lia o financeiro pelo subordinado).
 * 3. Editar cargo: vale o seu poder em cada unidade onde o cargo está em uso, não a soma.
 * 4. Aceite de negociação pela equipe: nova data prometida pede "mudar prazo prometido".
 * 5. Comissão: só de quem está abaixo; nunca a própria nem a do dono.
 *   node scripts/test-seguranca-cargos.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
try {
  const na = (u) => ({ 'x-zapflow-unidade': u });
  const rede = await ok('/api/rede');
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial 2' } })).unidade.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const modelo = (n) => cargos.find((c) => c.nome === n);
  const gestorP = modelo('Gestor de unidade').permissoes;
  const criarCargo = async (nome, permissoes) => (await ok('/api/rede/cargos', { method: 'POST', body: { nome, icone: 'handshake', cor: '#2563eb', permissoes } })).cargo;
  const { financeiro: _f, ...semFin } = gestorP.modulos;
  const supervisor = await criarCargo('Supervisor', { ...gestorP, nivel: 2, modulos: semFin, especiais: ['gerenciar_equipe', 'atender_fila'] });
  const finJr = await criarCargo('Financeiro júnior', { ...modelo('Financeiro').permissoes, nivel: 3 });

  let n = 0;
  const pessoa = async (nome, acessos) => {
    const email = `p${++n}@cargos.local`;
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    c.id = r.pessoa?.id || r.id;
    return c;
  };
  const em = (unidade, cargo) => ({ tipo: 'unidade', alvoId: unidade, cargoId: cargo.id });
  const sup = await pessoa('Sup', [em(A, supervisor)]);
  const gil = await pessoa('Gil Gestor', [em(A, modelo('Gestor de unidade'))]);
  const par = await pessoa('Par', [em(A, supervisor)]);
  const vend = await pessoa('Vend', [em(A, modelo('Vendedor'))]);
  const fjr = await pessoa('Fin Jr', [em(A, finJr)]);
  const fin = await pessoa('Fin', [em(A, modelo('Financeiro'))]);

  // ── 1. Acessos: só de quem está abaixo ──
  const rebaixar = (alvo) => sup(`/api/rede/pessoas/${alvo.id}/acessos`, { method: 'PUT', body: { acessos: [em(A, modelo('Atendente'))] } });
  assert.equal((await rebaixar(gil)).status, 403, 'supervisor não rebaixa o gestor');
  assert.equal((await rebaixar(par)).status, 403, 'nem o colega do mesmo nível');
  assert.equal((await rebaixar(vend)).status, 200, 'mas mexe no vendedor (abaixo dele)');
  const pessoas = (await ok('/api/rede/pessoas')).pessoas;
  assert.equal(pessoas.find((p) => p.id === gil.id).acessos[0].cargoId, modelo('Gestor de unidade').id, 'gestor intacto');

  // ── 2. Ver como: não dá poder ──
  let r = await sup('/api/rede/ver-como', { method: 'POST', body: { userId: fjr.id } });
  assert.equal(r.status, 403, `supervisor sem financeiro não vê como o financeiro (${r.text})`);
  assert.equal((await sup('/api/finance/v3/entries')).status, 403, 'e segue sem o financeiro');
  await ok('/api/rede/ver-como', { method: 'POST', body: { userId: vend.id } }, sup);
  assert.equal((await sup('/api/mcp/info')).status, 403, 'durante o "ver como", nada de token');
  await ok('/api/rede/ver-como', { method: 'DELETE' }, sup);

  // ── 3. Cargo: poder unidade por unidade ──
  // Duo é gestor na A e supervisor (sem financeiro) na B.
  const duo = await pessoa('Duo', [em(A, modelo('Gestor de unidade')), em(B, supervisor)]);
  const base = { ...modelo('Vendedor').permissoes, nivel: 3 };
  const x = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Cargo da Filial', icone: 'handshake', cor: '#2563eb', empresaId: E, permissoes: base } }, duo)).cargo;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Zeca', email: 'zeca@cargos.local', senha: 'SenhaForte123', acessos: [em(B, x)] } }, duo);
  r = await duo(`/api/rede/cargos/${x.id}`, { method: 'PATCH', body: { permissoes: { ...base, modulos: { ...base.modulos, financeiro: ['ver', 'criar', 'editar', 'excluir'] }, especiais: ['backup_unidade'] } } });
  assert.equal(r.status, 403, `na Filial 2 o Duo não tem financeiro nem backup (${r.text})`);
  r = await duo(`/api/rede/cargos/${x.id}`, { method: 'PATCH', body: { descricao: 'Vendas da filial', permissoes: { ...base, nivel: 4 } } });
  assert.equal(r.status, 200, `mudança dentro do poder dele na Filial 2 passa (${r.text})`);

  // ── 4. Negociação aceita pela equipe ──
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente Prazo', phone: '5531955550001' } });
  const mod = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Projeto', dias_uteis: false, etapas: [{ nome: 'Fazer', duracao_dias: 5, entregaveis: [{ nome: 'Coisa', obrigatorio: true }] }] } });
  const proc = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: mod.id, inicio: hoje, prometido: '2027-12-01' } });
  const neg = async (c, extra) => {
    const j = await ok('/api/negociacoes', { method: 'POST', body: { cliente_id: cli.id, processo_id: proc.id, tipo: 'outro', titulo: 'Adiar', ...extra } }, c);
    return j.negociacao || j;
  };
  const ng = await neg(fin, { novo_prometido: '2028-03-01' });
  assert.ok(ng.id, 'negociação criada');
  r = await fin(`/api/negociacoes/${ng.id}/decidir`, { method: 'POST', body: { decisao: 'aceita' } });
  assert.equal(r.status, 403, `financeiro sem "mudar prazo prometido" não aceita nova data (${r.text})`);
  const p1 = (await ok(`/api/processos/${proc.id}`)).processo || (await ok(`/api/processos/${proc.id}`));
  assert.ok(!JSON.stringify(p1).includes('2028-03-01'), 'data prometida intacta');
  const ngValor = await neg(fin, { valor_cents: 5000 });
  assert.equal((await fin(`/api/negociacoes/${ngValor.id}/decidir`, { method: 'POST', body: { decisao: 'aceita' } })).status, 200, 'negociação só de valor: o financeiro aceita');
  assert.equal((await api(`/api/negociacoes/${ng.id}/decidir`, { method: 'POST', body: { decisao: 'aceita' } })).status, 200, 'o dono aceita a nova data');

  // ── 5. Comissão ──
  const pct = (c, alvo) => c(`/api/comissoes/pessoa/${alvo}`, { method: 'PUT', body: { pct: 100 } });
  const dono = (await ok('/api/auth/status')).user.id;
  assert.equal((await pct(sup, sup.id)).status, 403, 'a própria comissão, não');
  assert.equal((await pct(sup, dono)).status, 403, 'a do dono, não');
  assert.equal((await pct(sup, gil.id)).status, 403, 'a de quem está acima, não');
  assert.equal((await pct(sup, duo.id)).status, 403, 'a de quem trabalha em unidade que ele não gerencia, não');
  assert.equal((await pct(sup, vend.id)).status, 200, 'a de quem está abaixo, sim');
  const lista = (await ok('/api/comissoes', undefined, sup)).equipe;
  assert.ok(!lista.some((p) => p.id === dono || p.id === gil.id), 'a lista não mostra quem ele não mexe');
  assert.equal((await pct(api, sup.id)).status, 200, 'o dono define a de qualquer um');

  console.log('ok: acessos, ver como, cargo por unidade, aceite de negociação e comissão respeitam a hierarquia');
} finally {
  await stop();
}
