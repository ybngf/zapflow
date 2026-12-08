/**
 * Fase 5 (R14): desligar uma pessoa passa antes tudo que está na mão dela.
 * - "Desativar" direto recusa quem tem carteira, conversa ou processo em aberto.
 * - O resumo mostra o que ela tem em cada unidade e para quem pode ir.
 * - Sem destino, destino inválido ou motivo vazio: recusa sem mexer em nada.
 * - Desligando: carteira, conversas (ou fila) e processos/etapas mudam de dono, o acesso cai na
 *   hora e a auditoria guarda o antes e o depois.
 *   node scripts/test-desligamento.mjs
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
  const A = (await api('/api/rede')).json.unidadeAtual.id;
  await ok('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const pessoa = async (nome, email, cargo) => {
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === cargo).id }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    return { id: r.pessoa.id, c };
  };
  // Atendente: tem carteira e pega conversa da fila (vendedor não pega a fila).
  const vera = await pessoa('Vera Saindo', 'vera@desl.local', 'Atendente');
  const davi = await pessoa('Davi Fica', 'davi@desl.local', 'Vendedor');
  const gil = await pessoa('Gil Gestor', 'gil@desl.local', 'Gestor de unidade');

  // O que fica na mão da Vera: 1 cliente da carteira, 1 conversa e 1 processo com etapa.
  const cli = (await api('/api/contacts', { method: 'POST', body: { name: 'Cliente da Vera', phone: '5531966660001' } })).json;
  await ok(`/api/contacts/${cli.id}/vendedor`, { method: 'POST', body: { vendedor_id: vera.id } });
  const conv = (await api('/api/contacts', { method: 'POST', body: { name: 'Conversa da Vera', phone: '5531966660002' } })).json;
  await ok(`/api/contacts/${conv.id}/send`, { method: 'POST', body: { text: 'Oi, aqui é a Vera.' } }, vera.c);
  const modelo = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Entrega', dias_uteis: false, etapas: [{ nome: 'Separar', duracao_dias: 2, responsavel_id: vera.id }] } });
  const proc = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: modelo.id, inicio: hoje, responsavel_id: vera.id } });

  // Desativar direto: recusa.
  const direto = await api(`/api/rede/pessoas/${vera.id}/desativar`, { method: 'POST' });
  assert.equal(direto.status, 409, direto.text);

  // O resumo.
  const r = await ok(`/api/rede/pessoas/${vera.id}/desligamento`, undefined, gil.c);
  const un = r.unidades.find((u) => u.id === A);
  assert.ok(un, JSON.stringify(r));
  assert.equal(un.carteira, 1);
  assert.equal(un.conversas, 1);
  assert.ok(un.processos >= 2, `processo + etapa: ${JSON.stringify(un.detalhe)}`);
  assert.ok(un.podeMexer);
  assert.ok(un.destinos.carteira.some((d) => d.id === davi.id), 'o Davi pode receber a carteira');
  assert.ok(!un.destinos.carteira.some((d) => d.id === vera.id), 'ela mesma não é destino');

  // Recusas: sem motivo, sem destino, destino que não pode.
  const url = `/api/rede/pessoas/${vera.id}/desligar`;
  assert.equal((await gil.c(url, { method: 'POST', body: { destinos: {} } })).status, 400, 'sem motivo');
  const sem = await gil.c(url, { method: 'POST', body: { motivo: 'Pediu demissão', destinos: {} } });
  assert.equal(sem.status, 400);
  assert.equal(sem.json.code, 'FALTA_DESTINO');
  const invalido = await gil.c(url, { method: 'POST', body: { motivo: 'Pediu demissão', destinos: { [A]: { carteira: vera.id, conversas: 'fila', processos: davi.id } } } });
  assert.equal(invalido.json.code, 'DESTINO_INVALIDO');
  assert.equal((await ok('/api/contacts', undefined)).find((c) => c.id === cli.id).vendedor_id, vera.id, 'recusa não mexe em nada');
  // O gestor não desliga o dono.
  const eu = (await api('/api/auth/status')).json.user;
  assert.equal((await gil.c(`/api/rede/pessoas/${eu.id}/desligamento`)).status, 403);

  // Desliga.
  const feito = await ok(url, { method: 'POST', body: { motivo: 'Pediu demissão', destinos: { [A]: { carteira: davi.id, conversas: 'fila', processos: davi.id } } } }, gil.c);
  const f = feito.feito.find((x) => x.unidadeId === A);
  assert.equal(f.carteira, 1);
  assert.equal(f.conversas, 1);
  assert.ok(f.processos >= 2);

  const contatos = await ok('/api/contacts');
  assert.equal(contatos.find((c) => c.id === cli.id).vendedor_id, davi.id, 'carteira com o Davi');
  assert.equal(contatos.find((c) => c.id === conv.id).atendente_id ?? null, null, 'conversa voltou para a fila');
  const p = await ok(`/api/processos/${proc.id}`);
  const proc2 = p.processo || p;
  assert.equal(proc2.responsavelId ?? proc2.responsavel_id, davi.id, 'processo com o Davi');
  assert.ok((proc2.etapas || []).every((e) => (e.responsavelId ?? e.responsavel_id) !== vera.id), 'nenhuma etapa com ela');

  // O acesso caiu na hora.
  const st = (await vera.c('/api/auth/status')).json;
  assert.equal(st.authenticated, false, 'sessão derrubada');
  assert.equal((await vera.c('/api/mesa')).status >= 400, true);
  const pessoas = (await ok('/api/rede/pessoas')).pessoas;
  assert.equal(pessoas.find((x) => x.id === vera.id).ativo, false);
  assert.equal((await gil.c(url, { method: 'POST', body: { motivo: 'de novo', destinos: {} } })).status, 409, 'já desligada');

  // Auditoria: um registro só, com antes e depois.
  const aud = (await ok(`/api/rede/auditoria?busca=${encodeURIComponent(`/api/rede/pessoas/${vera.id}/desligar`)}`)).itens;
  // As tentativas recusadas entram como qualquer escrita; o desligamento em si, uma vez só.
  const ok200 = aud.filter((a) => a.status === 200);
  assert.equal(ok200.length, 1, JSON.stringify(aud.map((a) => [a.status, a.acao])));
  assert.equal(ok200[0].acao, 'desligar');
  assert.ok(ok200[0].unidade_id, 'com a unidade, para o gestor achar');
  const txt = JSON.stringify(ok200[0]);
  assert.match(txt, /Davi Fica/);
  assert.match(txt, /Pediu demissão/);
  assert.match(txt, /"ativo":false/);

  console.log('ok — desligamento: passa carteira, conversas e processos, derruba o acesso e audita');
} finally {
  await stop();
}
