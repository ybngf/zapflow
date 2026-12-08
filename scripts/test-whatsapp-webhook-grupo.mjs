/**
 * Webhook genérico (Evolution, Z-API, UAZAPI): mensagem de grupo, de status ou enviada pelo próprio
 * número não vira atendimento. E, sem chave de IA, o cliente não recebe o lembrete interno de configuração.
 *   node scripts/test-whatsapp-webhook-grupo.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, base, stop } = await startTestServer();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const { token } = (await api('/api/whatsapp/webhook-info')).json;
  const post = async (body) => {
    const r = await fetch(`${base}/api/whatsapp/webhook?token=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(r.status, 200);
  };
  const contato = async (phone) => (await api('/api/contacts')).json.find((c) => c.phone === phone);

  const cfg = (await api('/api/settings/auto-reply')).json;
  await api('/api/settings/auto-reply', { method: 'POST', body: { ...cfg, aiDebounceSec: 0, welcome: { ...cfg.welcome, enabled: false }, keywords: [] } });

  // Evolution: grupo e mensagem do próprio número
  await post({ data: { key: { remoteJid: '120363000000000001@g.us', fromMe: false, id: 'E1' }, message: { conversation: 'oi grupo' }, pushName: 'Alguém' } });
  await post({ data: { key: { remoteJid: '5566900000201@s.whatsapp.net', fromMe: true, id: 'E2' }, message: { conversation: 'eu mesmo' } } });
  await post({ data: { key: { remoteJid: 'status@broadcast', fromMe: false, id: 'E3' }, message: { conversation: 'status' } } });
  // Z-API: grupo e próprio número
  await post({ phone: '120363000000000002-group', isGroup: true, fromMe: false, text: { message: 'oi grupo' }, senderName: 'Alguém' });
  await post({ phone: '5566900000202', isGroup: false, fromMe: true, text: { message: 'eu mesmo' } });
  assert.equal(await contato('120363000000000001'), undefined, 'grupo da Evolution ignorado');
  assert.equal(await contato('5566900000201'), undefined, 'fromMe da Evolution ignorado');
  assert.equal(await contato('120363000000000002'), undefined, 'grupo da Z-API ignorado');
  assert.equal(await contato('5566900000202'), undefined, 'fromMe da Z-API ignorado');

  // Conversa normal entra, e a resposta reserva (sem chave de IA) não leva aviso interno.
  await post({ phone: '5566900000203', isGroup: false, fromMe: false, text: { message: 'bom dia, tudo bem?' }, senderName: 'Cliente Real' });
  const c = await contato('5566900000203');
  assert.ok(c, 'conversa normal entra');
  let msgs = [];
  for (let i = 0; i < 30 && !msgs.some((m) => m.sender !== 'client'); i++) {
    await espera(100);
    msgs = (await api(`/api/contacts/${c.id}/messages`)).json;
  }
  // Sem chave de IA nada vai para o cliente: fica um aviso na conversa, marcado "não enviada", para a equipe.
  const respostas = msgs.filter((m) => m.sender !== 'client');
  assert.ok(respostas.length > 0, 'a conversa registrou o que aconteceu');
  const meta = (m) => (typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') : m.meta || {});
  const aviso = respostas.find((m) => meta(m).aiFailed);
  assert.ok(aviso, 'aviso de que a IA não respondeu');
  assert.equal(meta(aviso).sent, false, 'o aviso não foi enviado ao cliente');
  for (const m of respostas.filter((x) => meta(x).sent !== false)) {
    assert.doesNotMatch(m.body, /BYOK|Conexões|chave de IA|A IA não respondeu/, `aviso interno chegou ao cliente: ${m.body}`);
  }

  console.log('✅ Webhook ignora grupo e próprio número; cliente não recebe aviso interno.');
} finally {
  stop();
}
