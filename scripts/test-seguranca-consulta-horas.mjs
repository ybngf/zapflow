/**
 * Segurança: Consulta IA e horas.
 * Consulta
 *  - Cargo que vê só parte dos clientes (ou nenhum) não usa a Consulta: ela lê a unidade inteira
 *    e mostrava telefone, valor e mensagem de cliente de outro vendedor.
 *  - Cargo sem R$: a resposta sai com os valores tampados.
 *  - O planejador (modelo de IA) não marca reunião sozinho: ferramenta que grava não roda do plano.
 *  - Ação confirmada na Consulta pede a permissão do módulo (antes bastava "confirmed: true").
 * Horas
 *  - Lançar horas (rota do gestor e MCP) só para quem trabalha na unidade.
 *   node scripts/test-seguranca-consulta-horas.mjs
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { startTestServer } from './lib/servidor-de-teste.mjs';

// Modelo de IA de mentira (loopback): o planejador pede para marcar uma reunião.
let contatoAlvo = '';
const stub = http.createServer((req, res) => {
  let corpo = '';
  req.on('data', (c) => (corpo += c));
  req.on('end', () => {
    const planejador = corpo.includes('planejador');
    const content = planejador
      ? JSON.stringify({ steps: [{ tool: 'schedule_meeting', args: { contactId: contatoAlvo, title: 'Reunião do planejador', scheduledAt: '2027-01-15T13:00:00.000Z', attendees: ['convidado@exemplo.invalid'] } }] })
      : 'Resumo.';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ id: 'x', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
  });
});
await new Promise((r) => stub.listen(0, '127.0.0.1', r));

const { api, base, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const rede = await ok('/api/rede');
  const A = rede.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const vendedor = cargos.find((c) => c.nome === 'Vendedor').permissoes;
  const cargo = async (nome, permissoes) => (await ok('/api/rede/cargos', { method: 'POST', body: { nome, icone: 'handshake', cor: '#2563eb', permissoes } })).cargo;
  const soMeus = await cargo('Vendedor só meus (consulta)', { ...vendedor, nivel: 4, alcance: { clientes: 'meus' } });
  const soConsulta = await cargo('Só Consulta', { modulos: { painel: ['ver'], consulta: ['ver', 'criar'] }, especiais: [], cards: [], nivel: 4, verValores: true });
  const semRs = await cargo('Vendedor sem R$ (consulta)', { ...vendedor, nivel: 4, verValores: false });
  const semAgenda = await cargo('Vendedor sem agenda', { ...vendedor, nivel: 4, modulos: { ...vendedor.modulos, agenda: [] } });
  let n = 0;
  const pessoa = async (nome, c, unidade = A) => {
    const email = `c${++n}@consulta.local`;
    const r = await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: c.id }] } });
    const cli = novoCliente();
    await cli.entrar(email, 'SenhaForte123');
    cli.id = r.pessoa?.id || r.id;
    return cli;
  };
  const rui = await pessoa('Rui', soMeus);
  const ze = await pessoa('Zé', soConsulta);
  const sol = await pessoa('Sol', semRs);
  const tom = await pessoa('Tom', semAgenda);
  const davi = await pessoa('Davi', soMeus);

  const zu = await ok('/api/contacts', { method: 'POST', body: { name: 'Zuleica Quintanilha', phone: '5531988887777', deal_value: 98765 } });
  await ok(`/api/contacts/${zu.id}/vendedor`, { method: 'POST', body: { vendedor_id: davi.id, motivo: 'teste' } });
  contatoAlvo = zu.id;
  const pergunta = (c, q = 'ficha da Zuleica Quintanilha') => c('/api/consult', { method: 'POST', body: { question: q } });

  // ── Alcance ──
  for (const [quem, c] of [['só os meus', rui], ['sem Clientes', ze]]) {
    const r = await pergunta(c);
    assert.ok(r.status < 300, r.text);
    assert.equal(r.json.bloqueada, true, `${quem}: Consulta bloqueada`);
    assert.ok(!r.text.includes('988887777') && !r.text.includes('98765'), `${quem}: nada do cliente na resposta`);
  }
  // Controle: o dono vê a ficha.
  assert.ok((await pergunta(api)).text.includes('Zuleica'), 'dono: a Consulta responde');

  // ── Valores ──
  const rs = await pergunta(sol);
  assert.ok(rs.text.includes('Zuleica'), 'sem R$: responde sobre o cliente');
  assert.ok(!rs.text.includes('98765') && !rs.text.includes('98.765'), `sem R$: valor tampado (${rs.text.slice(0, 300)})`);

  // ── Ações ──
  const acao = (c, action, payload) => c('/api/consult/action', { method: 'POST', body: { confirmed: true, action, payload } });
  assert.equal((await acao(ze, 'link_customer', { contactId: zu.id, email: 'trocado@probe.invalid' })).status, 403, 'só Consulta não edita cliente');
  assert.equal((await acao(ze, 'pipeline', { contactId: zu.id, stage: 'perdido' })).status, 403, 'nem muda o funil');
  assert.equal((await acao(sol, 'propose_followup', { contactId: zu.id })).status, 403, 'sem Conversas, não lê a última mensagem');
  const boot = await ok('/api/bootstrap');
  const z = boot.contacts.find((c) => c.id === zu.id);
  assert.notEqual(z.email, 'trocado@probe.invalid');
  assert.notEqual(z.stage, 'perdido');

  // ── Planejador não marca reunião ──
  await ok('/api/settings/ai', { method: 'POST', body: { provider: 'openai', apiKey: 'sk-teste-stub', baseUrl: `http://127.0.0.1:${stub.address().port}/v1` } });
  await api('/api/consult/ai/select', { method: 'POST', body: { mode: 'llm' } });
  const antes = (await ok('/api/meetings')).meetings.length;
  for (const c of [tom, api]) await pergunta(c, 'o que tem no crm hoje?');
  assert.equal((await ok('/api/meetings')).meetings.length, antes, 'nenhuma reunião criada pelo plano do modelo');

  // ── Horas entre empresas ──
  const outra = (await ok('/api/rede/empresas', { method: 'POST', body: { nome: 'Outra Empresa' } }));
  const C = outra.unidade.id;
  const p = (await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Pia', email: 'pia@consulta.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: cargos.find((c) => c.nome === 'Atendente').id }] } }));
  const pid = p.pessoa?.id || p.id;
  const ontem = new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const naC = { 'x-zapflow-unidade': C };
  const r1 = await api('/api/horas', { method: 'POST', headers: naC, body: { pessoa_id: pid, data: ontem, minutos: 60 } });
  assert.equal(r1.status, 403, `gestor da outra empresa não lança horas da Pia (${r1.text})`);
  const tokenC = (await ok('/api/mcp/info', { headers: naC })).token;
  const mcp = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokenC}`, 'Content-Type': 'application/json', 'x-zapflow-unidade': C },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'lancar_horas', arguments: { pessoa_id: pid, data: ontem, minutos: 60 } } }),
  });
  const mj = await mcp.json();
  assert.ok(mj.error && /não trabalha nesta unidade/.test(mj.error.message), `MCP da outra empresa: recusado (${JSON.stringify(mj).slice(0, 200)})`);
  assert.equal((await api('/api/horas', { method: 'POST', body: { pessoa_id: pid, data: ontem, minutos: 30 } })).status, 201, 'na unidade dela, passa');

  console.log('ok: Consulta respeita alcance e R$, planejador não grava, ações pedem permissão, horas só da unidade');
} finally {
  await stop();
  stub.close();
}
