/**
 * Cargos 2.0: alcance (meus / equipe / unidade), valores em R$ e hierarquia, aplicados na API.
 * - "Só os meus": a lista de clientes traz os dela + os sem dono; a ficha de outro dá 403.
 * - "Minha equipe": vê o dela e o de quem está abaixo na hierarquia, não o de quem está acima.
 * - Sem valores: deal_value e amount saem zerados (lista, bootstrap e ficha).
 * - Hierarquia: o gestor não cria nem dá cargo do nível dele; não cria cargo com alcance maior que o seu.
 *   node scripts/test-cargos-alcance.mjs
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
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const modelo = (n) => cargos.find((c) => c.nome === n);
  assert.equal(modelo('Gestor de unidade').permissoes.nivel, 1, 'modelo Gestor no topo');
  assert.equal(modelo('Recepcionista').permissoes.verValores, false, 'Recepcionista nasce sem R$');

  // Cargos de teste, criados pelo dono.
  const base = modelo('Vendedor').permissoes;
  const criarCargo = async (nome, extra) =>
    (await ok('/api/rede/cargos', { method: 'POST', body: { nome, icone: 'handshake', cor: '#2563eb', permissoes: { ...base, ...extra } } })).cargo;
  const vendMeus = await criarCargo('Vendedor só meus', { nivel: 4, alcance: { clientes: 'meus', propostas: 'meus', processos: 'meus', contratos: 'meus', funil: 'meus' } });
  assert.equal(vendMeus.permissoes.alcance.clientes, 'meus');
  const lider = await criarCargo('Líder de vendas', { nivel: 3, alcance: { clientes: 'equipe', propostas: 'equipe' } });
  const semRs = await criarCargo('Vendedor sem R$', { nivel: 4, verValores: false });

  const pessoa = async (nome, email, cargoId) => {
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    c.id = r.pessoa?.id || r.id || (await c('/api/auth/status')).json.user.id;
    return c;
  };
  const vera = await pessoa('Vera', 'vera@alc.local', vendMeus.id);
  const davi = await pessoa('Davi', 'davi@alc.local', vendMeus.id);
  const lia = await pessoa('Lia Líder', 'lia@alc.local', lider.id);
  const sol = await pessoa('Sol', 'sol@alc.local', semRs.id);
  const gestor = await pessoa('Gil Gestor', 'gil@alc.local', modelo('Gestor de unidade').id);

  // Clientes: um da Vera, um do Davi, um da Lia, um sem dono.
  const cli = async (nome, dono) => {
    const c = await ok('/api/contacts', { method: 'POST', body: { name: nome, phone: `55319${Math.floor(Math.random() * 1e8)}`, deal_value: 1500 } });
    if (dono) await ok(`/api/contacts/${c.id}/vendedor`, { method: 'POST', body: { vendedor_id: dono.id, motivo: 'teste' } });
    return c;
  };
  const daVera = await cli('Cliente da Vera', vera);
  const doDavi = await cli('Cliente do Davi', davi);
  const daLia = await cli('Cliente da Lia', lia);
  const livre = await cli('Lead sem dono', null);
  await ok('/api/proposals', { method: 'POST', body: { contact_id: doDavi.id, title: 'Proposta do Davi', content_md: 'x', amount: 900 } });

  // ── Só os meus ──
  // (o servidor de teste já vem com um cliente de exemplo sem dono: fica de fora da comparação)
  const nomes = async (c) => (await ok('/api/contacts', undefined, c)).map((x) => x.name).filter((n) => !/Exemplo/.test(n)).sort();
  // Vendedor não atende a fila: lead sem dono fica com quem atende (atendente, recepção, gestor).
  assert.deepEqual(await nomes(vera), ['Cliente da Vera'], 'Vera vê só os dela');
  assert.equal((await vera(`/api/contacts/${doDavi.id}/carteira`)).status, 403, 'ficha do cliente do Davi: fora do alcance');
  assert.equal((await vera(`/api/contacts/${daVera.id}/carteira`)).status, 200);
  assert.equal((await vera(`/api/contacts/${livre.id}/carteira`)).status, 403, 'lead sem dono é da fila, não do vendedor');
  assert.equal((await vera(`/api/contacts/${doDavi.id}/messages`)).status, 403, 'nem as mensagens do cliente do Davi');
  assert.equal((await vera(`/api/contacts/${livre.id}/messages`)).status, 403, 'nem a conversa da fila');
  assert.equal((await vera(`/api/contacts/${livre.id}/send`, { method: 'POST', body: { text: 'oi' } })).status, 403, 'nem pegar a fila');
  // Com "atender a fila", o lead sem dono e a conversa dele aparecem.
  const comFila = await criarCargo('Atendente da fila', { nivel: 4, especiais: ['atender_fila'], alcance: { clientes: 'meus' } });
  const tom = await pessoa('Tom', 'tom@alc.local', comFila.id);
  assert.deepEqual(await nomes(tom), ['Lead sem dono'], 'quem atende a fila vê o lead sem dono');
  assert.equal((await tom(`/api/contacts/${livre.id}/messages`)).status, 200, 'e a conversa dele');
  // O vendedor que cadastra um contato fica dono dele (senão o contato sumiria da tela dele).
  const proprio = await ok('/api/contacts', { method: 'POST', body: { name: 'Cadastrado pela Vera', phone: '5531900001111' } }, vera);
  assert.equal(proprio.vendedor_id, vera.id, 'quem cadastra é o dono');
  assert.ok((await nomes(vera)).includes('Cadastrado pela Vera'));
  const boot = (await ok('/api/bootstrap', undefined, vera));
  assert.ok(!boot.contacts.some((c) => c.id === doDavi.id), 'bootstrap não traz cliente de fora');
  assert.ok(!boot.proposals.some((p) => p.contact_id === doDavi.id), 'nem a proposta dele');
  const lado = boot.unifiedMetrics?.sidebar;
  if (lado) assert.equal(lado.customers, boot.contacts.length, 'a contagem do menu é a do alcance');
  const eu = (await ok('/api/rede/eu', undefined, vera));
  assert.equal(eu.alcance.clientes, 'meus');
  assert.equal(eu.alcance.conversas, 'meus', 'sem "ver as conversas de todos" = só as suas');

  // ── Minha equipe: Lia (nível 3) vê o dela + Vera e Davi (nível 4); o Gestor (nível 1) vê tudo ──
  assert.deepEqual(await nomes(lia), ['Cadastrado pela Vera', 'Cliente da Lia', 'Cliente da Vera', 'Cliente do Davi']);
  const vendaDoGestor = await cli('Cliente do Gil', gestor);
  assert.equal((await lia(`/api/contacts/${vendaDoGestor.id}/carteira`)).status, 403, 'quem está acima não entra na equipe');
  assert.equal((await gestor('/api/contacts')).json.length >= 5, true);

  // ── Sem valores em R$ ──
  const listaSol = await ok('/api/contacts', undefined, sol);
  assert.ok(listaSol.length >= 4);
  assert.ok(listaSol.every((c) => c.deal_value === 0), 'deal_value zerado para quem não vê R$');
  assert.ok((await ok('/api/bootstrap', undefined, sol)).proposals.every((p) => p.amount === 0), 'amount zerado no bootstrap');
  assert.ok((await ok('/api/contacts', undefined, vera)).some((c) => c.deal_value === 1500), 'quem vê R$ continua vendo');

  // ── Hierarquia ──
  const corpo = (nome, extra) => ({ method: 'POST', body: { nome, icone: 'star', cor: '#475569', permissoes: { modulos: { painel: ['ver'], clientes: ['ver'] }, especiais: [], cards: [], ...extra } } });
  let r = await gestor('/api/rede/cargos', corpo('Igual ao gestor', { nivel: 1 }));
  assert.equal(r.status, 403, 'gestor não cria cargo no próprio nível');
  assert.equal(r.json.code, 'ACIMA_DO_SEU_NIVEL');
  const abaixo = await ok('/api/rede/cargos', corpo('Abaixo do gestor', { nivel: 6, alcance: { clientes: 'meus' } }), gestor);
  assert.equal(abaixo.cargo.permissoes.nivel, 6);
  // Dar a alguém o cargo de Gestor (nível dele) não pode.
  r = await gestor('/api/rede/pessoas', { method: 'POST', body: { nome: 'Outro gestor', email: 'og@alc.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: modelo('Gestor de unidade').id }] } });
  assert.equal(r.status >= 400, true, 'gestor não dá cargo do próprio nível');
  // Lia (alcance "equipe" em clientes) não cria cargo que vê a unidade toda em clientes.
  // (Ela não gerencia equipe; o teste do "contida" é direto no gestor com alcance menor.)
  const gestorMeus = await criarCargo('Gestor restrito', { ...modelo('Gestor de unidade').permissoes, nivel: 2, alcance: { clientes: 'meus' }, especiais: ['gerenciar_equipe'] });
  const gr = await pessoa('Gestor Restrito', 'gr@alc.local', gestorMeus.id);
  r = await gr('/api/rede/cargos', corpo('Vê tudo', { nivel: 5 }));
  assert.equal(r.status, 403, 'não cria cargo com alcance maior que o seu');
  assert.equal(r.json.code, 'ACIMA_DO_SEU_PODER');
  await ok('/api/rede/cargos', corpo('Vê só os seus', { nivel: 5, alcance: { clientes: 'meus' } }), gr);

  // ── Gestão no alcance: Vera ("só os meus" em processos) não vê processos dos outros ──
  const gVera = await vera('/api/gestao');
  if (gVera.status === 200 && gVera.json.operacional) {
    const todos = [...gVera.json.operacional.listas.atrasados, ...gVera.json.operacional.listas.emRisco];
    assert.ok(todos.every((x) => !x.responsavel || x.responsavel === 'Vera'), 'gestão só com os processos dela');
  }

  // ── Ver como (só leitura) ──
  const contarComo = async (c) => (await ok('/api/contacts', undefined, c)).length;
  const totalDono = await contarComo(api);
  const vc = await ok('/api/rede/ver-como', { method: 'POST', body: { userId: vera.id } });
  assert.equal(vc.verComo.id, vera.id);
  assert.equal(await contarComo(api), (await ok('/api/contacts', undefined, vera)).length, 'o dono vê exatamente o que a Vera vê');
  const euComo = await ok('/api/rede/eu');
  assert.equal(euComo.verComo.id, vera.id);
  assert.equal(euComo.verComo.por.id !== vera.id, true);
  assert.equal(euComo.dono, false, 'no modo, a tela é a de quem não é dono');
  r = await api('/api/contacts', { method: 'POST', body: { name: 'Não pode', phone: '5531900001111' } });
  assert.equal(r.status, 403, 'ver como é só leitura');
  assert.equal(r.json.code, 'VER_COMO_SO_LEITURA');
  await ok('/api/rede/ver-como', { method: 'DELETE' });
  assert.equal(await contarComo(api), totalDono, 'saiu do modo: volta a ver tudo');
  assert.ok(/ver_como_inicio/.test((await api('/api/rede/auditoria')).text), 'a auditoria registra quem ligou o modo');
  // Quem gerencia equipe vê como quem está abaixo; não como quem está no nível dele ou acima.
  await ok('/api/rede/ver-como', { method: 'POST', body: { userId: vera.id } }, gestor);
  await ok('/api/rede/ver-como', { method: 'DELETE' }, gestor);
  assert.equal((await gr('/api/rede/ver-como', { method: 'POST', body: { userId: gestor.id } })).status, 403, 'não vê como quem está acima');
  assert.equal((await vera('/api/rede/ver-como', { method: 'POST', body: { userId: davi.id } })).status, 403, 'sem gerenciar equipe, não vê como ninguém');

  console.log('ok — cargos 2.0: alcance, valores, hierarquia e "ver como" valem na API');
} finally {
  await stop();
}
