/**
 * Mensagens seguidas do cliente: a IA responde uma vez só, lendo a sequência inteira,
 * e não responde se o atendente assumir a conversa durante a espera.
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-ia-sequencia.mjs
 */
import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute com NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 para usar o banco isolado em memória.');
}

const { db } = await import('../server/db.mjs');
const { handleInboundMessage, saveAutoReplyConfig, pauseAutomation } = await import('../server/inbound.mjs');
const { ligarIaSimulada } = await import('./lib/ia-simulada.mjs');
const ia = ligarIaSimulada();

// Sem regras (boas-vindas desligada), só a IA, esperando 1 s de silêncio.
saveAutoReplyConfig({ enabled: true, aiFallback: true, aiDebounceSec: 1, welcome: { enabled: false }, away: { enabled: false }, keywords: [] });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const contato = (phone) => db.prepare('SELECT * FROM contacts WHERE phone = ?').get(phone);
const respostasIa = (cid) => db.prepare("SELECT body FROM messages WHERE contact_id = ? AND sender = 'ai'").all(cid);

// 1) Três mensagens seguidas: uma resposta, e a pergunta de preço da 2ª mensagem não se perde.
const enviados = [];
const send = async (t) => {
  enviados.push(t);
  return { sent: true };
};
for (const [i, text] of ['oi', 'quanto custa?', 'é pra amanhã'].entries()) {
  await handleInboundMessage({ phone: '5566900000301', name: 'Ana', text, waId: `wamid.SEQ${i}`, send });
  await wait(200);
}
assert.equal(enviados.length, 0, 'não responde enquanto o cliente ainda está mandando');
await wait(1500);
const ana = contato('5566900000301');
assert.equal(enviados.length, 1, 'uma resposta só para a sequência');
assert.equal(respostasIa(ana.id).length, 1);
assert.match(ia.chamadas.at(-1).messages.at(-1).content, /quanto custa\?/, 'a IA recebeu o "quanto custa?" do meio da sequência');

// 2) Atendente assume durante a espera: a IA não responde por cima.
const enviados2 = [];
await handleInboundMessage({ phone: '5566900000302', name: 'Bia', text: 'quanto custa?', waId: 'wamid.SEQ9', send: async (t) => { enviados2.push(t); return { sent: true }; } });
pauseAutomation(contato('5566900000302').id, 12);
await wait(1500);
assert.equal(enviados2.length, 0, 'IA não responde depois que o atendente assumiu');

console.log('✅ IA responde uma vez a sequência inteira e respeita o atendente.');
process.exit(0);
