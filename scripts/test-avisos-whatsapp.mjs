/**
 * Avisos também no WhatsApp: cada pessoa liga para si; o responsável recebe; quem vê todos recebe
 * se marcar "todos"; quem não pediu não recebe; limite por hora; desligar na empresa.
 *   node scripts/test-avisos-whatsapp.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer({ env: { ZAPFLOW_AVISO_ENVIO_FALSO: '1', ZAPFLOW_AVISO_SEM_SILENCIO: '1' } });
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const espera = () => new Promise((r) => setTimeout(r, 120));
try {
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Vera', email: 'vd@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === 'Vendedor').id }] } });
  const vd = novoCliente();
  await vd.entrar('vd@t.local', 'SenhaForte123');
  const vera = (await vd('/api/auth/status')).json.user.id;

  // Vera liga o aviso no WhatsApp dela. Telefone inválido não passa.
  assert.equal((await vd('/api/avisos/whatsapp', { method: 'PUT', body: { ativo: true, telefone: '123' } })).status, 400);
  const pref = await ok('/api/avisos/whatsapp', { method: 'PUT', body: { ativo: true, telefone: '(31) 98888-7777' } }, vd);
  assert.equal(pref.telefone, '5531988887777');
  assert.equal(pref.podeTodos, false);

  // Aviso de um cliente da Vera (pacote acabando → responsável = vendedora).
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Rui', phone: '5531944443333' } });
  await ok(`/api/contacts/${cli.id}/vendedor`, { method: 'POST', body: { vendedor_id: vera, motivo: 'teste' } });
  const pk = (await ok(`/api/contacts/${cli.id}/pacotes`, { method: 'POST', body: { nome: '2 aulas', total: 2 } })).pacote;
  await ok(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} });
  await espera();
  let envios = (await ok('/api/avisos/whatsapp', undefined, vd)).envios;
  assert.equal(envios.length, 1, 'a responsável recebeu no WhatsApp');
  assert.equal(envios[0].status, 'enviado');
  assert.match(envios[0].titulo, /1 sessão restante/);

  // O dono não pediu: não recebe. Pedindo "todos", recebe o próximo.
  assert.equal((await ok('/api/avisos/whatsapp')).envios.length, 0);
  await ok('/api/avisos/whatsapp', { method: 'PUT', body: { ativo: true, telefone: '31977776666', todos: true } });
  await ok(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} });
  await espera();
  assert.equal((await ok('/api/avisos/whatsapp')).envios.length, 1, 'dono com "todos" recebe o aviso de esgotado');
  envios = (await ok('/api/avisos/whatsapp', undefined, vd)).envios;
  assert.equal(envios.length, 2, 'a vendedora também (é a responsável)');

  // Limite por hora.
  await ok('/api/ajustes', { method: 'PATCH', body: { 'aviso.whatsapp_por_hora': 2 } });
  const pk2 = (await ok(`/api/contacts/${cli.id}/pacotes`, { method: 'POST', body: { nome: '1 aula', total: 1 } })).pacote;
  await ok(`/api/pacotes/${pk2.id}/usar`, { method: 'POST', body: {} });
  await espera();
  envios = (await ok('/api/avisos/whatsapp', undefined, vd)).envios;
  assert.equal(envios[0].status, 'limite', 'passou do limite: fica só no sino');

  // Desligado na empresa: ninguém recebe.
  await ok('/api/ajustes', { method: 'PATCH', body: { 'aviso.whatsapp': false, 'aviso.whatsapp_por_hora': 0 } });
  const pk3 = (await ok(`/api/contacts/${cli.id}/pacotes`, { method: 'POST', body: { nome: 'Outra', total: 1 } })).pacote;
  await ok(`/api/pacotes/${pk3.id}/usar`, { method: 'POST', body: {} });
  await espera();
  assert.equal((await ok('/api/avisos/whatsapp', undefined, vd)).envios.length, 3, 'nada novo');

  console.log('✅ Avisos no WhatsApp: opt-in por pessoa, responsável recebe, "todos" para quem vê tudo, limite por hora, chave geral.');
} finally {
  stop();
}
