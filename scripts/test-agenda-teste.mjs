/**
 * O botão "Testar" de Conexões → Agenda & Meet usa o cadastro do Google Agenda, não o genérico.
 *   node scripts/test-agenda-teste.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const testar = async () => (await api('/api/system/connections/agenda/google_calendar/test', { method: 'POST', body: {} })).json;
try {
  assert.match((await testar()).error, /Client ID e Client Secret não configurados/);
  const salvo = await api('/api/integrations/google-calendar/config', { method: 'POST', body: { clientId: '123.apps.googleusercontent.com', clientSecret: 'segredo-de-teste' } });
  assert.equal(salvo.status, 200, salvo.text);
  const depois = await testar();
  assert.equal(depois.ok, false);
  assert.match(depois.error, /ainda não autorizada/);
  console.log('✅ Teste da Agenda lê as credenciais do Google Agenda.');
} finally {
  stop();
}
