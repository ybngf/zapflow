/**
 * Ementai Zap: webhook assinado (HMAC) entra na conversa, assinatura errada ou velha é recusada,
 * eventos sem mensagem / do próprio número / de grupo são ignorados, o teste de conexão lê /v1/status
 * e a resposta sai por POST /v1/send com a API key.
 *   node scripts/test-whatsapp-ementaizap.mjs
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const API_KEY = 'ez_test_key_123';
const SECRET = 'segredo-do-webhook-de-teste-123456';

// Gateway falso do Ementai Zap
const enviados = [];
const gateway = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    if (req.headers['x-api-key'] !== API_KEY) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ success: false, error: { code: 'API_KEY_INVALID', message: 'API key inválida.' } }));
    }
    if (req.method === 'GET' && req.url === '/api/v1/status') {
      return res.end(JSON.stringify({ success: true, connection: 'connected', plan: 'PRO', usage: { month: 7, monthlyLimit: 1000 } }));
    }
    if (req.method === 'POST' && req.url === '/api/v1/send') {
      enviados.push(JSON.parse(raw));
      return res.end(JSON.stringify({ success: true, messageId: `msg_${enviados.length}` }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
});
await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`;

const { api, base, stop } = await startTestServer();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const contato = async (phone) => (await api('/api/bootstrap')).json.contacts.find((c) => c.phone === phone);

function envelope(info, message, event = 'Message') {
  return { event, instanceId: 'inst_1', createdAt: new Date().toISOString(), data: { event, data: { Info: info, Message: message } } };
}
async function postAssinado(body, { secret = SECRET, ts = Math.floor(Date.now() / 1000) } = {}) {
  const raw = JSON.stringify(body);
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
  return fetch(`${base}/api/whatsapp/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-ementai-event': body.event, 'x-ementai-timestamp': String(ts), 'x-ementai-signature': sig },
    body: raw,
  });
}

try {
  // Só o domínio, sem /api: o ZapFlow completa o prefixo do gateway.
  const salvo = await api('/api/system/connections/whatsapp/ementaizap', {
    method: 'POST',
    body: { fields: { url: gatewayUrl, apiKey: API_KEY, webhookSecret: SECRET } },
  });
  assert.equal(salvo.status, 200, salvo.text);

  const teste = await api('/api/system/connections/whatsapp/ementaizap/test', { method: 'POST' });
  assert.equal(teste.json.ok, true, teste.text);
  assert.match(teste.json.message, /conectado/i);

  const cfg = (await api('/api/settings/auto-reply')).json;
  await api('/api/settings/auto-reply', { method: 'POST', body: { ...cfg, aiDebounceSec: 0, welcome: { ...cfg.welcome, enabled: true, message: 'Olá! Já vamos te atender.' }, keywords: [] } });

  // Assinatura com segredo errado e assinatura velha: recusadas, mesmo sem token na URL.
  const msgOk = envelope(
    { ID: 'EZ1', Chat: '5566900000401@s.whatsapp.net', Sender: '99887766554433@lid', SenderAlt: '5566900000401@s.whatsapp.net', IsFromMe: false, IsGroup: false, PushName: 'Dra. Ana' },
    { conversation: 'Olá, quero agendar uma consulta' },
  );
  assert.equal((await postAssinado(msgOk, { secret: 'outro-segredo-qualquer-123' })).status, 401);
  assert.equal((await postAssinado(msgOk, { ts: Math.floor(Date.now() / 1000) - 3600 })).status, 401);
  assert.equal(await contato('5566900000401'), undefined, 'nada entra com assinatura inválida');

  // Ignorados: do próprio número, de grupo e evento sem mensagem (recibo).
  await postAssinado(envelope({ ID: 'EZ2', Chat: '5566900000402@s.whatsapp.net', Sender: '5566900000402@s.whatsapp.net', IsFromMe: true }, { conversation: 'eu mesmo' }));
  await postAssinado(envelope({ ID: 'EZ3', Chat: '120363000000000009@g.us', Sender: '5566900000403@s.whatsapp.net', IsGroup: true }, { conversation: 'grupo' }));
  const recibo = await postAssinado({ event: 'Receipt', instanceId: 'inst_1', createdAt: new Date().toISOString(), data: { event: 'Receipt', data: { Type: 'read' } } });
  assert.equal(recibo.status, 200, 'recibo não é erro');
  for (const p of ['5566900000402', '120363000000000009', '5566900000403']) assert.equal(await contato(p), undefined, `ignora ${p}`);

  // Mensagem válida: telefone vem do SenderAlt (o Sender é @lid).
  assert.equal((await postAssinado(msgOk)).status, 200);
  const ana = await contato('5566900000401');
  assert.ok(ana, 'contato criado pelo webhook do Ementai Zap');
  assert.equal(ana.name, 'Dra. Ana');

  // Resposta automática sai pelo gateway com a API key.
  for (let i = 0; i < 50 && !enviados.length; i++) await espera(100);
  assert.ok(enviados.length > 0, 'a resposta foi enviada pelo Ementai Zap');
  assert.equal(enviados[0].recipient, '5566900000401');
  assert.ok(enviados[0].text);

  // Vários números: o mesmo gateway cadastrado como número da unidade.
  const novo = await api('/api/whatsapp/numeros', {
    method: 'POST',
    body: { nome: 'Escritório', cor: '#16a34a', provedor: 'ementaizap', config: { url: gatewayUrl, apiKey: API_KEY, webhookSecret: SECRET } },
  });
  assert.ok(novo.status < 300, novo.text);
  const antes = enviados.length;
  const msgNumero = envelope(
    { ID: 'EZ9', Chat: '5566900000409@s.whatsapp.net', Sender: '5566900000409@s.whatsapp.net', IsFromMe: false, PushName: 'Bruno' },
    { conversation: 'oi' },
  );
  assert.equal((await postAssinado(msgNumero, { secret: 'outro-segredo-qualquer-123' })).status, 401, 'assinatura errada recusada também com números');
  assert.equal((await postAssinado(msgNumero)).status, 200, 'a assinatura identifica o número');
  assert.ok(await contato('5566900000409'));
  for (let i = 0; i < 50 && enviados.length === antes; i++) await espera(100);
  assert.equal(enviados.at(-1).recipient, '5566900000409');

  console.log('✅ Ementai Zap: webhook assinado, filtros, teste de conexão e envio funcionando.');
} finally {
  stop();
  gateway.close();
}
