/**
 * Chat interno da rede: salas certas para cada um, mensagem direta privada,
 * recados só do dono, texto cifrado e fora da auditoria.
 *   node scripts/test-chat-interno.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
const { cifraDoChat } = await import('../server/chat-interno.mjs');

// Cifra: o texto gravado não tem nada legível e volta igual.
const gravado = cifraDoChat.cifrar('Senha do cofre é 4321');
assert.ok(!gravado.includes('cofre') && gravado.startsWith('c1:'));
assert.equal(cifraDoChat.decifrar(gravado), 'Senha do cofre é 4321');

const { api, stop, novoCliente } = await startTestServer();
try {
  const rede = (await api('/api/rede')).json;
  const empA = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId: empA, nome: 'Filial Sul' } })).json.unidade.id;
  const outra = (await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Pampa Café', cor: '#ea580c' } })).json;
  const empC = outra.empresa.id;
  const C = outra.unidade.id;

  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const atendente = cargos.find((c) => c.nome === 'Atendente').id;
  async function pessoa(nome, email, unidade) {
    const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: atendente }] } });
    assert.equal(r.status, 200, r.text);
    const cli = novoCliente();
    assert.equal((await cli.entrar(email, 'SenhaForte123')).status, 200);
    return { id: r.json.pessoa?.id || r.json.id, cli };
  }
  const ana = await pessoa('Ana Matriz', 'ana@t.local', A);
  const bia = await pessoa('Bia Filial', 'bia@t.local', B);
  const caio = await pessoa('Caio Pampa', 'caio@t.local', C);

  const salas = async (cli) => (await cli('/api/rede/chat/salas')).json.salas.map((s) => s.id);
  const enc = encodeURIComponent;
  const manda = (cli, sala, texto) => cli(`/api/rede/chat/salas/${enc(sala)}/mensagens`, { method: 'POST', body: { texto } });
  const le = async (cli, sala) => (await cli(`/api/rede/chat/salas/${enc(sala)}/mensagens`)).json;

  // Cada um nas salas certas.
  const doDono = await salas(api);
  for (const s of ['rede', `uni:${A}`, `uni:${B}`, `uni:${C}`, `emp:${empA}`, `emp:${empC}`]) assert.ok(doDono.includes(s), `dono vê ${s}`);
  const daAna = await salas(ana.cli);
  assert.ok(daAna.includes('rede') && daAna.includes(`uni:${A}`) && daAna.includes(`emp:${empA}`));
  assert.ok(!daAna.includes(`uni:${B}`) && !daAna.includes(`uni:${C}`) && !daAna.includes(`emp:${empC}`), 'Ana não vê sala de unidade alheia');

  // Equipe da unidade: a Ana fala, a Bia (outra unidade) não lê nem escreve.
  assert.equal((await manda(ana.cli, `uni:${A}`, 'Bom dia, equipe!')).status, 200);
  assert.equal((await bia.cli(`/api/rede/chat/salas/${enc(`uni:${A}`)}/mensagens`)).status, 403);
  assert.equal((await manda(bia.cli, `uni:${A}`, 'entrei?')).status, 403);
  // Empresa: Ana e Bia (mesma empresa) conversam; Caio (outra empresa) fica de fora.
  assert.equal((await manda(bia.cli, `emp:${empA}`, 'Filial Sul na área')).status, 200);
  assert.equal((await le(ana.cli, `emp:${empA}`)).mensagens.at(-1).texto, 'Filial Sul na área');
  assert.equal((await le(ana.cli, `emp:${empA}`)).mensagens.at(-1).local, 'Filial Sul', 'mostra de qual unidade a pessoa fala');
  assert.equal((await caio.cli(`/api/rede/chat/salas/${enc(`emp:${empA}`)}/mensagens`)).status, 403);

  // Recados da rede: só o dono escreve; todos leem.
  assert.equal((await manda(ana.cli, 'rede', 'posso?')).status, 403);
  assert.equal((await manda(api, 'rede', 'Reunião geral sexta às 9h')).status, 200);
  assert.equal((await le(caio.cli, 'rede')).mensagens.at(-1).texto, 'Reunião geral sexta às 9h');

  // Unidade com unidade de outra empresa: a Ana abre com a Pampa e o Caio responde.
  // Falar com outra unidade é permissão do cargo: sem ela, 403.
  assert.equal((await ana.cli('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'unidade', de: A, com: C } })).status, 403, 'sem "chat com outras unidades" no cargo, não abre');
  const at = cargos.find((c) => c.nome === 'Atendente');
  assert.equal((await api(`/api/rede/cargos/${at.id}`, { method: 'PATCH', body: { permissoes: { ...at.permissoes, especiais: [...at.permissoes.especiais, 'chat_entre_unidades'] } } })).status, 200);
  const aberta = await ana.cli('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'unidade', de: A, com: C } });
  assert.equal(aberta.status, 200, aberta.text);
  const uu = aberta.json.sala.id;
  assert.equal((await manda(ana.cli, uu, 'Vocês têm o fornecedor de copos?')).status, 200);
  assert.ok((await salas(caio.cli)).includes(uu), 'a sala aparece para a outra unidade');
  const doCaio = (await caio.cli('/api/rede/chat/salas')).json.salas.find((s) => s.id === uu);
  assert.equal(doCaio.naoLidas, 1, 'conta como não lida');
  assert.equal((await manda(caio.cli, uu, 'Temos! Te passo o contato.')).status, 200);
  assert.equal((await bia.cli(`/api/rede/chat/salas/${enc(uu)}/mensagens`)).status, 403, 'Bia não é dessas unidades');
  // Ninguém fala em nome de unidade que não é dele.
  assert.equal((await bia.cli('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'unidade', de: A, com: C } })).status, 403);
  // Empresa com empresa.
  const ee = (await ana.cli('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'empresa', de: empA, com: empC } })).json.sala.id;
  assert.equal((await manda(ana.cli, ee, 'Bora fazer uma ação juntos?')).status, 200);
  assert.ok((await salas(caio.cli)).includes(ee));

  // Mensagem direta: só as duas pessoas, nem o dono lê.
  const contatosAna = (await ana.cli('/api/rede/chat/contatos')).json.pessoas.map((p) => p.nome);
  assert.ok(!contatosAna.includes('Caio Pampa'), 'pessoa de fora das suas unidades não aparece para conversa direta');
  const pessoasDono = (await api('/api/rede/chat/contatos')).json.pessoas;
  const anaId = pessoasDono.find((p) => p.nome === 'Ana Matriz').id;
  const dm = (await api('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'pessoa', com: anaId } })).json.sala.id;
  assert.equal((await manda(api, dm, 'Ana, me liga depois?')).status, 200);
  assert.equal((await le(ana.cli, dm)).mensagens[0].texto, 'Ana, me liga depois?');
  assert.equal((await bia.cli(`/api/rede/chat/salas/${enc(dm)}/mensagens`)).status, 403, 'terceiro não lê conversa direta');
  const caioId = (await api('/api/rede/chat/contatos')).json.pessoas.find((p) => p.nome === 'Caio Pampa').id;
  const dmAlheia = `dm:${[anaId, caioId].sort().join(':')}`;
  assert.equal((await api(`/api/rede/chat/salas/${enc(dmAlheia)}/mensagens`)).status, 403, 'nem o dono lê conversa direta dos outros');
  assert.equal((await ana.cli('/api/rede/chat/abrir', { method: 'POST', body: { tipo: 'pessoa', com: caioId } })).status, 403);

  // Dentro da unidade, o chat só mostra o que é dela; a rede inteira fica na Central.
  const naUnidade = async (u) => (await api('/api/rede/chat/salas?escopo=unidade', { headers: { 'x-zapflow-unidade': u } })).json.salas.map((s) => s.id);
  const emA = await naUnidade(A);
  for (const s of ['rede', `uni:${A}`, `emp:${empA}`, uu, ee, dm]) assert.ok(emA.includes(s), `dentro da Matriz aparece ${s}`);
  for (const s of [`uni:${B}`, `uni:${C}`, `emp:${empC}`]) assert.ok(!emA.includes(s), `dentro da Matriz não aparece ${s}`);
  const emB = await naUnidade(B);
  assert.ok(!emB.includes(uu) && emB.includes(ee), 'a Filial não vê a conversa Matriz↔Pampa, mas vê a da empresa');
  const contatosEmB = (await api('/api/rede/chat/contatos?escopo=unidade', { headers: { 'x-zapflow-unidade': B } })).json;
  assert.deepEqual(contatosEmB.minhasUnidades.map((u) => u.id), [B], 'dentro da Filial, fala em nome da Filial');
  assert.deepEqual(contatosEmB.pessoas.map((p) => p.nome), ['Bia Filial'], 'só quem trabalha na Filial');

  // A mesma regra vale para a Equipe: dentro da unidade, só quem trabalha nela.
  const equipeEmB = (await api('/api/rede/pessoas?escopo=unidade', { headers: { 'x-zapflow-unidade': B } })).json.pessoas;
  assert.deepEqual(equipeEmB.filter((p) => !p.dono).map((p) => p.nome), ['Bia Filial'], 'Equipe da Filial: só a Bia');
  assert.ok(equipeEmB.find((p) => p.nome === 'Bia Filial').acessos.every((x) => x.alvoId === B || x.alvoId === empA));
  const equipeRede = (await api('/api/rede/pessoas')).json.pessoas.map((p) => p.nome);
  for (const n of ['Ana Matriz', 'Bia Filial', 'Caio Pampa']) assert.ok(equipeRede.includes(n), 'na Central, a rede inteira');

  // Lida: depois de abrir, zera.
  assert.equal((await ana.cli('/api/rede/chat/nao-lidas')).json.total, 2, 'Ana tem os recados e a resposta do Caio para ler');
  await le(ana.cli, 'rede');
  await le(ana.cli, uu);
  assert.equal((await ana.cli('/api/rede/chat/nao-lidas')).json.total, 0);
  // Só o que chegou depois.
  const ult = (await le(ana.cli, uu)).mensagens.at(-1).em;
  await manda(caio.cli, uu, 'Contato: Seu Jorge');
  const novas = (await ana.cli(`/api/rede/chat/salas/${enc(uu)}/mensagens?depois=${enc(ult)}`)).json.mensagens;
  assert.deepEqual(novas.map((m) => m.texto), ['Contato: Seu Jorge']);

  // Mensagem vazia, longa demais e sala inventada.
  assert.equal((await manda(ana.cli, `uni:${A}`, '   ')).status, 400);
  assert.equal((await manda(ana.cli, `uni:${A}`, 'x'.repeat(4001))).status, 400);
  assert.equal((await manda(ana.cli, 'qualquer:coisa', 'oi')).status, 403);

  // A auditoria registra o envio, mas não o texto.
  const aud = JSON.stringify((await api('/api/rede/auditoria?limite=500')).json.itens);
  assert.ok(aud.includes('/api/rede/chat/salas/'), 'envio fica na auditoria');
  for (const t of ['fornecedor de copos', 'me liga depois', 'Reunião geral']) assert.ok(!aud.includes(t), `texto "${t}" fora da auditoria`);

  // Apagar a própria mensagem: o texto some para todos; só o autor apaga.
  const minha = (await manda(ana.cli, `uni:${A}`, 'mandei errado')).json.mensagem;
  assert.equal(minha.podeApagar, true);
  assert.equal((await api(`/api/rede/chat/salas/${enc(`uni:${A}`)}/mensagens/${minha.id}/apagar`, { method: 'POST' })).status, 403, 'nem o dono apaga a mensagem dos outros');
  assert.equal((await ana.cli(`/api/rede/chat/salas/${enc(`uni:${A}`)}/mensagens/${minha.id}/apagar`, { method: 'POST' })).status, 200);
  const depois = (await le(api, `uni:${A}`)).mensagens.find((m) => m.id === minha.id);
  assert.equal(depois.apagada, true);
  assert.equal(depois.texto, '');
  // Limite de envio: no máximo 30 por minuto por pessoa.
  let bloqueou = 0;
  for (let i = 0; i < 32; i++) if ((await manda(bia.cli, `uni:${B}`, `msg ${i}`)).status === 429) bloqueou++;
  assert.ok(bloqueou >= 1, 'manda demais em seguida: 429');

  console.log('✅ Chat interno: cada um nas próprias salas, conversa direta privada, recados do dono e texto cifrado fora da auditoria.');
} finally {
  stop();
}
