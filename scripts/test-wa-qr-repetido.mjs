/**
 * Issue #56: clicar várias vezes em "Gerar QR Code" não pode abrir conexões paralelas
 * (cada uma grava chaves diferentes na mesma sessão e depois tudo falha com "Bad MAC").
 * O número fica num processo só, mesmo com o QR na tela esperando a leitura.
 *   node scripts/test-wa-qr-repetido.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const FALSO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'wa-worker-falso.mjs');
const { api, stop } = await startTestServer({ env: { ZAPFLOW_WA_WORKER: FALSO, ZAPFLOW_FALSO_SO_QR: '1', ZAPFLOW_LIMITE_API: '5000' } });
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // Cinco cliques ao mesmo tempo, logo de cara.
  const respostas = await Promise.all(Array.from({ length: 5 }, () => api('/api/whatsapp/connect', { method: 'POST' })));
  for (const r of respostas) assert.equal(r.status, 200, r.text);

  const numeros = (await api('/api/whatsapp/numeros')).json.numeros;
  assert.equal(numeros.length, 1, 'os cliques criaram um número só');
  const id = numeros[0].id;
  const estado = async () => (await api(`/api/_teste/wa/${id}`, { method: 'POST', body: { tipo: 'teste_envios' } })).json;

  let antes;
  for (let i = 0; i < 50; i += 1) {
    antes = await estado();
    if (antes.estado?.status === 'qr') break;
    await dorme(40);
  }
  assert.equal(antes.estado?.status, 'qr', 'o QR apareceu');
  assert.ok(antes.pid, 'o processo do número responde');

  // Mais cliques com o QR na tela (o caso da issue): devolvem o QR pendente, não abrem outro processo.
  for (let i = 0; i < 4; i += 1) {
    const r = await api('/api/whatsapp/connect', { method: 'POST' });
    assert.equal(r.json.status, 'qr', 'o clique devolve o estado atual');
    assert.ok(r.json.qrDataUrl, 'com o QR pendente');
  }
  await dorme(150);
  const depois = await estado();
  assert.equal(depois.pid, antes.pid, 'continua o mesmo processo');
  assert.equal(depois.estado.reinicios, 0, 'nada foi reaberto');
  console.log('OK: cliques repetidos em "Gerar QR Code" mantêm uma conexão só (issue #56).');
} finally {
  stop();
}
