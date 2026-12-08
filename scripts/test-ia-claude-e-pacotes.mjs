/**
 * IA no WhatsApp com Claude 5.x: falha não vira resposta pronta, conversa no formato que a API aceita,
 * espaço para o raciocínio, data e hora no prompt e ferramenta de nicho só com o pacote ligado.
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-ia-claude-e-pacotes.mjs
 */
import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db, setSetting } = await import('../server/db.mjs');
const { handleInboundMessage, saveAutoReplyConfig } = await import('../server/inbound.mjs');
const { toAnthropicConversation } = await import('../server/ai.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const contato = (phone) => db.prepare('SELECT * FROM contacts WHERE phone = ?').get(phone);
const msgs = (cid) => db.prepare('SELECT sender, body, meta_json FROM messages WHERE contact_id = ? ORDER BY created_at, rowid').all(cid);

// 1. Formato da conversa para a Anthropic: começa e termina com o cliente, lados alternados, nada se perde.
{
  const r = toAnthropicConversation('SYS', [
    { role: 'assistant', content: 'Promoção de Natal!' },
    { role: 'user', content: 'oi' },
    { role: 'user', content: 'quanto custa?' },
    { role: 'assistant', content: 'Olá! Seja bem-vindo.' },
  ]);
  assert.equal(r.messages[0].role, 'user');
  assert.equal(r.messages.at(-1).role, 'user');
  for (let i = 1; i < r.messages.length; i++) assert.notEqual(r.messages[i].role, r.messages[i - 1].role, 'lados alternados');
  assert.match(r.messages.at(-1).content, /oi\nquanto custa\?/);
  assert.match(r.system, /já enviou[\s\S]*Seja bem-vindo/, 'boas-vindas vai para o system como já enviada');
  assert.ok(r.messages.some((m) => m.content === 'Promoção de Natal!'), 'promoção puxada pela empresa continua na conversa');
}

// 2. Boas-vindas ligada (o padrão): a primeira resposta da IA sai, e o pedido ao Claude é válido.
const ia = ligarIaSimulada({ resposta: 'Oi! Cortamos de terça a sábado.' });
saveAutoReplyConfig({ enabled: true, aiFallback: true, aiDebounceSec: 0, welcome: { enabled: true }, away: { enabled: false }, keywords: [] });
const enviados = [];
const send = async (t) => (enviados.push(t), { sent: true });
await handleInboundMessage({ phone: '5566900000401', name: 'Bruno', text: 'vocês abrem hoje?', waId: 'wamid.CL1', send });
await wait(300);
const pedido = ia.chamadas.at(-1);
assert.ok(pedido, 'a IA foi chamada');
assert.equal(pedido.messages.at(-1).role, 'user', 'não termina com a boas-vindas (seria erro 400)');
assert.ok(pedido.max_tokens >= 4096, 'espaço para o raciocínio do Claude 5.x');
assert.match(pedido.system, /Data e hora agora: .*\d{4}/, 'a IA sabe a data e a hora');
assert.ok(enviados.includes('Oi! Cortamos de terça a sábado.'), 'a resposta da IA chegou ao cliente');

// 3. Ferramenta de nicho só com o pacote ligado.
setSetting('active_packs', ['loja']);
const antes = ia.chamadas.length;
await handleInboundMessage({ phone: '5566900000402', name: 'Carla', text: 'segue o pix 00020101021226870014br.gov.bcb.pix0136a1b2c3', waId: 'wamid.CL2', send });
await handleInboundMessage({ phone: '5566900000403', name: 'Davi', text: 'meu site é http://127.0.0.1:9/', waId: 'wamid.CL3', send });
await wait(300);
for (const c of ia.chamadas.slice(antes)) {
  assert.doesNotMatch(c.system, /DataJud|Auditoria de Site/, 'sem pacote, nada de DataJud nem auditoria de site');
}
// Pix copia e cola não vira processo nem com o pacote de advogado ligado.
setSetting('active_packs', ['advogado', 'agencia']);
const antes2 = ia.chamadas.length;
await handleInboundMessage({ phone: '5566900000404', name: 'Eva', text: '00020101021226870014br.gov.bcb.pix0136a1b2c3', waId: 'wamid.CL4', send });
await wait(300);
assert.doesNotMatch(ia.chamadas.at(-1).system, /DataJud/, 'Pix não é número de processo');
assert.ok(ia.chamadas.length > antes2);

// 4. A IA falha no WhatsApp real: nada vai para o cliente, a equipe vê o aviso na conversa.
ia.desligar();
setSetting('ai_config', { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: '', autoReply: true });
saveAutoReplyConfig({ welcome: { enabled: false } });
const enviados2 = [];
await handleInboundMessage({ phone: '5566900000405', name: 'Fábio', text: 'qual o valor do corte?', waId: 'wamid.CL5', send: async (t) => (enviados2.push(t), { sent: true }) });
await wait(300);
assert.equal(enviados2.length, 0, 'sem resposta pronta para o cliente');
const fabio = msgs(contato('5566900000405').id);
const aviso = fabio.find((m) => JSON.parse(m.meta_json || '{}').aiFailed);
assert.ok(aviso, 'aviso na conversa');
assert.equal(JSON.parse(aviso.meta_json).sent, false, 'marcado como não enviada');
assert.ok(!fabio.some((m) => /Perfeito|melhor encaixa/.test(m.body)), 'nenhum produto oferecido no chute');

console.log('✅ Claude 5.x, data e hora, pacotes de nicho e falha da IA sem resposta pronta.');
