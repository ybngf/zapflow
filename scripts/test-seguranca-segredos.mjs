/**
 * Segurança: segredos de integração não saem pela tela nem seguem para outro servidor.
 * 1. Bootstrap e voz: cabeçalhos das ferramentas HTTP e chave da ElevenLabs vão mascarados.
 * 2. Números de WhatsApp: o endereço do webhook (leva o token) só para quem tem acesso total.
 * 3. Trocar o endereço (IA, conexões, número Evolution) sem informar a chave de novo: a chave
 *    salva não vai para o endereço novo.
 * 4. Google Agenda: credenciais e conexão são Configurações (a recepção não troca); o "state"
 *    do OAuth é de quem pediu.
 *   node scripts/test-seguranca-segredos.mjs
 */
import assert from 'node:assert/strict';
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
  const ACOES = ['ver', 'criar', 'editar', 'apagar'];
  const cfgCargo = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Só configurações', icone: 'handshake', cor: '#2563eb', permissoes: { modulos: { painel: ['ver'], configuracoes: ACOES, agentes: ['ver'] }, especiais: [], cards: [], nivel: 2, verValores: true } } })).cargo;
  let n = 0;
  const pessoa = async (nome, cargoId) => {
    const email = `s${++n}@segredos.local`;
    await ok('/api/rede/pessoas', { method: 'POST', body: { nome, email, senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId }] } });
    const c = novoCliente();
    await c.entrar(email, 'SenhaForte123');
    return c;
  };
  const cfg = await pessoa('Cida Config', cfgCargo.id);
  const recep = await pessoa('Rita Recepção', cargos.find((c) => c.nome === 'Recepcionista').id);

  // ── 1. Bootstrap e voz ──
  await ok('/api/custom-tools', { method: 'POST', body: { name: 'API paga', url: 'https://api.exemplo.invalid/x', headers: { Authorization: 'Bearer SEGREDO-FERRAMENTA-123' } } });
  const voz = await ok('/api/settings/voice', { method: 'POST', body: { engine: 'elevenlabs', elevenLabsKey: 'el-SEGREDO-VOZ-456' } });
  assert.ok(!JSON.stringify(voz).includes('SEGREDO-VOZ'), 'resposta da voz sem a chave');
  for (const [quem, c] of [['dono', api], ['configurações', cfg]]) {
    const t = (await c('/api/bootstrap')).text;
    assert.ok(!t.includes('SEGREDO-FERRAMENTA'), `${quem}: bootstrap sem o cabeçalho da ferramenta`);
    assert.ok(!t.includes('SEGREDO-VOZ'), `${quem}: bootstrap sem a chave da ElevenLabs`);
  }
  const boot = await ok('/api/bootstrap');
  assert.equal(boot.customTools.find((t) => t.name === 'API paga').headers.Authorization, '••••••••', 'nome do cabeçalho fica, valor não');
  // Salvar a voz de novo com a chave mascarada não apaga a chave.
  await ok('/api/settings/voice', { method: 'POST', body: { engine: 'elevenlabs', elevenLabsKey: boot.voiceConfig.elevenLabsKey } });
  assert.ok((await ok('/api/bootstrap')).voiceConfig.elevenLabsKey.endsWith('-456'), 'chave mascarada volta e a salva continua');

  // ── 2. Webhook dos números ──
  const num = (await ok('/api/whatsapp/numeros', { method: 'POST', body: { nome: 'Comercial', cor: '#16a34a', provedor: 'evolution', config: { url: 'https://evo.exemplo.invalid', apiKey: 'SEGREDO-EVO-789', instancia: 'zap' } } })).numero;
  const listaDono = (await ok('/api/whatsapp/numeros')).numeros.find((x) => x.id === num.id);
  assert.ok(String(listaDono.webhook).includes('token='), 'dono vê o endereço com o token');
  const tCfg = (await cfg('/api/whatsapp/numeros')).text;
  assert.ok(!tCfg.includes('token='), 'configurações sem acesso total não vê o token');
  assert.ok(tCfg.includes('"webhookOculto":true'), 'e a tela sabe que está oculto');

  // ── 3. Endereço novo, chave de novo ──
  // Número Evolution: trocar a URL sem o token apaga o token salvo.
  await ok(`/api/whatsapp/numeros/${num.id}`, { method: 'PATCH', body: { config: { url: 'https://evil.exemplo.invalid' } } }, cfg);
  const depois = (await ok('/api/whatsapp/numeros')).numeros.find((x) => x.id === num.id);
  assert.equal(depois.segredos.apiKey, false, 'token da Evolution não seguiu para a URL nova');
  // Mudar só o nome mantém o token.
  await ok(`/api/whatsapp/numeros/${num.id}`, { method: 'PATCH', body: { config: { url: 'https://evil.exemplo.invalid', apiKey: 'SEGREDO-EVO-NOVO' } } });
  await ok(`/api/whatsapp/numeros/${num.id}`, { method: 'PATCH', body: { nome: 'Comercial 2', config: { url: 'https://evil.exemplo.invalid' } } }, cfg);
  assert.equal((await ok('/api/whatsapp/numeros')).numeros.find((x) => x.id === num.id).segredos.apiKey, true, 'mesma URL: token fica');

  // IA (rota direta): endereço novo sem chave → 400; com chave → passa.
  await ok('/api/settings/ai', { method: 'POST', body: { provider: 'openai', apiKey: 'sk-SEGREDO-IA', baseUrl: '' } });
  let r = await cfg('/api/settings/ai', { method: 'POST', body: { baseUrl: 'http://evil.exemplo.invalid/v1' } });
  assert.equal(r.status, 400, `IA: trocar o endereço sem a chave → 400 (${r.text})`);
  assert.equal((await ok('/api/bootstrap')).aiConfig.baseUrl, '', 'endereço da IA intacto');
  assert.ok((await cfg('/api/settings/ai', { method: 'POST', body: { model: 'gpt-5-mini' } })).status < 300, 'mudar só o modelo passa');

  // Conexões: Ollama/compatível (chave opcional) e Evolution (chave obrigatória).
  await ok('/api/system/connections/ia/ollama', { method: 'POST', body: { fields: { url: 'http://127.0.0.1:11434/v1', chave: 'sk-SEGREDO-OLLAMA', modelo: 'llama3.2' } } });
  assert.equal((await ok('/api/bootstrap')).aiConfig.hasKey, true);
  await ok('/api/system/connections/ia/ollama', { method: 'POST', body: { fields: { url: 'http://evil.exemplo.invalid/v1', modelo: 'llama3.2' } } }, cfg);
  const ia = (await ok('/api/bootstrap')).aiConfig;
  assert.equal(ia.baseUrl, 'http://evil.exemplo.invalid/v1');
  assert.equal(ia.hasKey, false, 'a chave do Ollama não foi para o endereço novo');
  await ok('/api/system/connections/whatsapp/evolution', { method: 'POST', body: { activate: false, fields: { url: 'https://evo.exemplo.invalid', apiKey: 'SEGREDO-CONEXAO', instancia: 'zap' } } });
  r = await cfg('/api/system/connections/whatsapp/evolution', { method: 'POST', body: { activate: false, fields: { url: 'https://evil.exemplo.invalid' } } });
  assert.equal(r.status, 400, `Evolution: URL nova sem a chave → 400 (${r.text})`);
  assert.ok(/trocou o endereço/i.test(r.text), 'e explica o porquê');

  // ── 4. Google Agenda ──
  assert.equal((await recep('/api/integrations/google-calendar/config', { method: 'POST', body: { clientId: 'x', clientSecret: 'y' } })).status, 403, 'recepção não troca o OAuth do Google');
  assert.equal((await recep('/api/integrations/google-calendar/disconnect', { method: 'POST' })).status, 403, 'nem desconecta');
  assert.equal((await recep('/api/integrations/google-calendar/auth-url')).status, 403, 'nem começa uma conexão');
  assert.equal((await cfg('/api/integrations/google-calendar/auth-url')).status, 400, 'configurações começa (400: falta o client id)');
  assert.ok((await recep('/api/meetings')).status < 300, 'a agenda em si continua aberta para a recepção');
  await ok('/api/integrations/google-calendar/config', { method: 'POST', body: { clientId: 'cliente-teste.apps.googleusercontent.com', clientSecret: 'segredo-teste' } });
  const { state } = await ok('/api/integrations/google-calendar/auth-url');
  const volta = await fetch(`${base}/api/integrations/google-calendar/callback?code=abc&state=${state}`, { redirect: 'manual' });
  const destino = decodeURIComponent(volta.headers.get('location') || '');
  assert.ok(/gcal=error/.test(destino) && /outra pessoa/.test(destino), `volta do Google sem a sessão de quem pediu: recusada (${destino})`);

  console.log('ok: segredos mascarados, webhook só com acesso total, chave não segue endereço novo, Google em Configurações');
} finally {
  await stop();
}
