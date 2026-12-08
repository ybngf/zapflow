/**
 * O filtro de login ignora maiúsculas: /API/bootstrap não responde sem sessão.
 * E o roteador casa só o caminho exato: /API/health não é a rota pública /api/health.
 *   node scripts/test-seguranca-maiusculas.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { base, stop } = await startTestServer();
try {
  for (const p of ['/api/bootstrap', '/API/bootstrap', '/Api/Bootstrap', '/api/CONTACTS', '/aPi/whatsapp/webhook-info']) {
    assert.equal((await fetch(base + p)).status, 401, `${p} precisa de login`);
  }
  assert.equal((await fetch(base + '/api/health')).status, 200, 'rota pública continua pública');
  assert.equal((await fetch(base + '/API/health')).status, 404, 'variante de maiúscula não é outra porta para a mesma rota');
  console.log('✅ Rotas da API exigem login com qualquer combinação de maiúsculas.');
} finally {
  stop();
}
