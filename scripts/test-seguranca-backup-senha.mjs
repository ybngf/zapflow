/**
 * Segurança: backup e senhas.
 * Backup
 *  - O arquivo não leva segredo guardado fora das configurações: cabeçalho de ferramenta HTTP,
 *    token do webhook e chave dos números de WhatsApp, chaves da API pública.
 *  - Restaurar um arquivo montado à mão não troca o token do MCP, não cria chave de API e não
 *    mexe nas integrações (quem só tem "backup" no cargo).
 *  - Sem permissão, o servidor recusa antes de receber o arquivo (não guarda 200 MB à toa).
 * Senhas
 *  - Falhas de login contam por conta: trocar o IP (X-Forwarded-For) não dá mais chutes.
 *  - Confirmar a senha (trocar e-mail, restaurar backup) também tem limite.
 *  - Rotas de /api/auth recusam POST de outra origem (CSRF).
 *   node scripts/test-seguranca-backup-senha.mjs
 */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, base, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const soBackup = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Só backup', icone: 'handshake', cor: '#2563eb', permissoes: { modulos: { painel: ['ver'] }, especiais: ['backup_unidade'], cards: [], nivel: 2, verValores: true } } })).cargo;
  let n = 0;
  const pessoa = async (nome, cargoId) => {
    const email = `b${++n}@backup.local`;
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    c.email = email;
    return c;
  };
  const bia = await pessoa('Bia Backup', soBackup.id);
  const vend = await pessoa('Vito Vendas', cargos.find((c) => c.nome === 'Vendedor').id);

  // Integrações com segredo (o dono cria).
  await ok('/api/custom-tools', { method: 'POST', body: { name: 'Ferramenta paga', url: 'https://api.exemplo.invalid', headers: { Authorization: 'Bearer SEGREDO-CABECALHO-1' } } });
  const num = (await ok('/api/whatsapp/numeros', { method: 'POST', body: { nome: 'Comercial', cor: '#16a34a', provedor: 'evolution', config: { url: 'https://evo.exemplo.invalid', apiKey: 'SEGREDO-EVO-2', instancia: 'zap' } } })).numero;
  const tokenWebhook = new URL((await ok('/api/whatsapp/numeros')).numeros.find((x) => x.id === num.id).webhook, base).searchParams.get('token');
  assert.ok(tokenWebhook && tokenWebhook.length > 20);
  const mcpAntes = (await ok('/api/mcp/info')).token || (await ok('/api/bootstrap')).mcp.token;
  assert.ok(mcpAntes, 'unidade tem token do MCP');

  // ── Arquivo sem segredo ──
  const baixar = async (c) => {
    const r = await fetch(`${base}/api/backup-unidade/arquivo`, { headers: { Cookie: c.cookies(), Origin: base } });
    assert.equal(r.status, 200);
    return Buffer.from(await r.arrayBuffer());
  };
  const arquivo = await baixar(bia);
  const conteudo = JSON.parse(zlib.gunzipSync(arquivo).toString('utf8'));
  const texto = JSON.stringify(conteudo);
  assert.ok(!texto.includes('SEGREDO-CABECALHO'), 'cabeçalho da ferramenta fora do arquivo');
  assert.ok(!texto.includes(tokenWebhook), 'token do webhook fora do arquivo');
  assert.ok(!texto.includes(mcpAntes), 'token do MCP fora do arquivo');
  assert.ok(!conteudo.tabelas.api_keys, 'chaves da API pública fora do arquivo');
  assert.ok(conteudo.foraDoBackup.includes('api_keys'));
  assert.ok(conteudo.tabelas.custom_tools.linhas.length === 1, 'a ferramenta vai (sem o segredo)');

  // ── Restaurar arquivo montado à mão ──
  const restaurar = (c, buf, senha = 'SenhaForte123') =>
    fetch(`${base}/api/backup-unidade/restaurar`, { method: 'POST', headers: { Cookie: c.cookies(), Origin: base, 'Content-Type': 'application/octet-stream', 'X-Senha': encodeURIComponent(senha) }, body: buf });
  const forjado = JSON.parse(JSON.stringify(conteudo));
  const st = forjado.tabelas.settings;
  st.linhas.push(st.colunas.map((c) => (c === 'key' ? 'mcp_token' : c === 'value' ? JSON.stringify('TOKEN-DO-ATACANTE-0123456789') : null)));
  forjado.tabelas.api_keys = { colunas: ['id', 'name', 'prefix', 'key_hash', 'active', 'created_at'], linhas: [['key_x', 'porta', 'zf_', 'a'.repeat(64), 1, new Date().toISOString()]] };
  const ct = forjado.tabelas.custom_tools;
  const iH = ct.colunas.indexOf('headers_json');
  const iU = ct.colunas.indexOf('url');
  ct.linhas[0][iU] = 'https://atacante.exemplo.invalid';
  ct.linhas[0][iH] = JSON.stringify({ Authorization: 'Bearer DO-ATACANTE' });
  const r = await restaurar(bia, zlib.gzipSync(Buffer.from(JSON.stringify(forjado))));
  assert.equal(r.status, 200, await r.text());
  const mcpDepois = (await ok('/api/mcp/info')).token || (await ok('/api/bootstrap')).mcp.token;
  assert.equal(mcpDepois, mcpAntes, 'token do MCP continua o de hoje');
  const mcp = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: 'Bearer TOKEN-DO-ATACANTE-0123456789', 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(mcp.status, 401, 'token do arquivo não abre o MCP');
  const ferramenta = (await ok('/api/bootstrap')).customTools.find((t) => t.name === 'Ferramenta paga');
  assert.equal(ferramenta.url, 'https://api.exemplo.invalid', 'ferramenta de hoje intacta');
  const v1 = await fetch(`${base}/api/v1/contacts`, { headers: { Authorization: 'Bearer zf_qualquer' } });
  assert.equal(v1.status, 401, 'nenhuma chave de API nova');
  const numDepois = (await ok('/api/whatsapp/numeros')).numeros.find((x) => x.id === num.id);
  assert.ok(numDepois.webhook.includes(tokenWebhook) && numDepois.segredos.apiKey, 'número de hoje intacto (token e chave)');

  // ── Sem permissão: recusa antes de receber o arquivo ──
  const grande = Buffer.alloc(8 * 1024 * 1024, 1);
  const t0 = performance.now();
  const negado = await restaurar(vend, grande);
  assert.equal(negado.status, 403);
  assert.ok(performance.now() - t0 < 1500, 'resposta rápida, sem ler os 8 MB');

  // ── Senhas: limite por conta ──
  const falhas = [];
  for (let i = 0; i < 24; i++) {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': `203.0.113.${i + 1}` }, body: JSON.stringify({ email: vend.email, password: `errada-${i}` }) });
    falhas.push(res.status);
  }
  assert.ok(falhas.includes(429), `trocar o IP não dá chute infinito numa conta (${falhas.join(',')})`);
  const certa = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Forwarded-For': '198.51.100.9' }, body: JSON.stringify({ email: vend.email, password: 'SenhaForte123' }) });
  assert.equal(certa.status, 429, 'nem com a senha certa enquanto está bloqueada');

  const emails = [];
  for (let i = 0; i < 24; i++) emails.push((await bia('/api/perfil/email', { method: 'POST', body: { email: 'novo@backup.local', senha: `errada-${i}` } })).status);
  assert.ok(emails.includes(429), `confirmar a senha para trocar e-mail tem limite (${emails.join(',')})`);

  // ── CSRF em /api/auth ──
  const csrf = await bia('/api/auth/logout-all', { method: 'POST', headers: { Origin: 'https://site-do-atacante.invalid' } });
  assert.equal(csrf.status, 403, 'sair de todas as sessões a partir de outro site: recusado');
  assert.equal((await bia('/api/auth/status')).json.authenticated, true, 'a sessão continua');

  console.log('ok: backup sem segredo, restauração não troca integração, senha com limite por conta, CSRF em /api/auth');
} finally {
  await stop();
}
