/**
 * Correções da auditoria de segurança (06/12/2026):
 * 1. Segredos de integração (token do MCP, chaves de API, token do webhook) abrem
 *    a unidade inteira sem passar pelo cargo: só o dono ou quem tem acesso total pega.
 * 2. O gestor não edita um cargo que outro gestor ligou numa unidade que ele não gerencia.
 * 3. A fila da rede respeita os setores, igual à tela da unidade.
 *   node scripts/test-auditoria-seguranca.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente, base } = await startTestServer();
try {
  const rede = (await api('/api/rede')).json;
  const E = rede.empresaAtual.id;
  const A = rede.unidadeAtual.id;
  const B = (await api('/api/rede/unidades', { method: 'POST', body: { empresaId: E, nome: 'Filial Sul' } })).json.unidade.id;
  const senha = 'SenhaForte123';
  const entra = async (email) => {
    const c = novoCliente();
    assert.equal((await c.entrar(email, senha)).status, 200);
    return c;
  };
  const pessoa = async (email, acessos) => {
    const r = await api('/api/rede/pessoas', { method: 'POST', body: { nome: email.split('@')[0], email, senha, acessos } });
    assert.equal(r.status, 200, r.text);
    return r.json.pessoa.id;
  };
  const cargoNovo = async (cli, nome, permissoes, empresaId = E) => {
    const r = await cli('/api/rede/cargos', { method: 'POST', body: { nome, icone: 'briefcase', cor: '#2563eb', empresaId, permissoes } });
    assert.equal(r.status, 200, r.text);
    return r.json.cargo.id;
  };

  // ── 1. Segredos de integração ─────────────────────────────────────────
  const soConfig = await cargoNovo(api, 'Suporte técnico', { modulos: { painel: ['ver'], configuracoes: ['ver', 'criar'] }, especiais: [], cards: [] });
  await pessoa('tec@t.local', [{ tipo: 'unidade', alvoId: A, cargoId: soConfig }]);
  const tec = await entra('tec@t.local');
  assert.equal((await tec('/api/mcp/info')).status, 403, 'cargo parcial não pega o token do MCP');
  assert.equal((await tec('/api/mcp/rotate-token', { method: 'POST' })).status, 403);
  assert.equal((await tec('/api/system/keys', { method: 'POST', body: { name: 'minha' } })).status, 403, 'nem cria chave de API');
  assert.equal((await tec('/api/whatsapp/webhook-info')).status, 403);
  const boot = (await tec('/api/bootstrap')).json;
  assert.equal(boot.mcp?.token || '', '', 'o token também não vem no carregamento da tela');
  // O que o cargo dá continua funcionando.
  assert.equal((await tec('/api/settings/auto-reply')).status === 403, false, 'as configurações comuns seguem abertas para o cargo');
  // Dono e gestor (acesso total) continuam pegando.
  assert.equal((await api('/api/mcp/info')).status, 200);
  assert.ok((await api('/api/bootstrap')).json.mcp.token, 'o dono vê o token');
  const gestorCargo = (await api('/api/rede/cargos')).json.cargos.find((c) => c.nome === 'Gestor de unidade').id;
  await pessoa('gil@t.local', [{ tipo: 'unidade', alvoId: A, cargoId: gestorCargo }]);
  const gil = await entra('gil@t.local');
  assert.equal((await gil('/api/mcp/info')).status, 200, 'gestor com acesso total pega');

  // ── 2. Cargo usado fora das unidades do gestor ────────────────────────
  await pessoa('hugo@t.local', [{ tipo: 'unidade', alvoId: B, cargoId: gestorCargo }]);
  const hugo = await entra('hugo@t.local');
  const recepcao = await cargoNovo(gil, 'Recepção', { modulos: { painel: ['ver'] }, especiais: [], cards: [] });
  const editar = (cli) => cli(`/api/rede/cargos/${recepcao}`, { method: 'PATCH', body: { permissoes: { modulos: { painel: ['ver'], conversas: ['ver'] }, especiais: [], cards: [] } } });
  assert.equal((await editar(gil)).status, 200, 'enquanto só ele usa, edita');
  // O Hugo (gestor da Filial) usa o cargo do Gil na unidade dele.
  const r = await hugo('/api/rede/pessoas', { method: 'POST', body: { nome: 'Ivo', email: 'ivo@t.local', senha, acessos: [{ tipo: 'unidade', alvoId: B, cargoId: recepcao }] } });
  assert.equal(r.status, 200, r.text);
  const bloqueado = await editar(gil);
  assert.equal(bloqueado.status, 403, 'agora mudaria o poder de gente da Filial');
  assert.match(bloqueado.json.error, /não gerencia/);
  assert.equal((await editar(api)).status, 200, 'o dono continua editando');

  // ── 3. Fila da rede respeita setores ──────────────────────────────────
  const atendente = (await api('/api/rede/cargos')).json.cargos.find((c) => c.nome === 'Atendente').id;
  const anaId = await pessoa('ana@t.local', [{ tipo: 'unidade', alvoId: A, cargoId: atendente }]);
  const biaId = await pessoa('bia@t.local', [{ tipo: 'unidade', alvoId: A, cargoId: atendente }]);
  const ana = await entra('ana@t.local');
  const fin = (await api('/api/conversas/setores', { method: 'POST', body: { nome: 'Financeiro', membros: [biaId] } })).json.setor;
  void anaId;
  // A mensagem chega pelo webhook, como de um cliente de verdade, e fica esperando resposta.
  await api('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const info = (await api('/api/whatsapp/webhook-info')).json;
  const tel = '5531977771111';
  const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
  const chegou = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: tel, profile: { name: 'Cliente Boleto' } }], messages: [{ from: tel, id: 'wamid.aud1', text: { body: 'Quero pagar o boleto' } }] } }] }] }) });
  assert.equal(chegou.status, 200, await chegou.text());
  const contato = (await api('/api/contacts')).json.find((x) => x.phone === tel);
  assert.equal((await api(`/api/conversas/${contato.id}/atendimento`, { method: 'POST', body: { acao: 'setor', setorId: fin.id } })).status, 200);
  const naFila = async (cli) => (await cli('/api/rede/operacao/fila')).json.itens.some((i) => i.contatoId === contato.id);
  assert.equal(await naFila(ana), false, 'a Ana não está no Financeiro: não vê');
  const bia = await entra('bia@t.local');
  assert.equal(await naFila(bia), true, 'a Bia está: vê');
  assert.equal(await naFila(api), true, 'o dono vê tudo');

  console.log('✅ Auditoria: segredos só com acesso total, cargo compartilhado protegido, fila da rede respeita setores.');
} finally {
  stop();
}
