/**
 * Pacotes de sessões: item do catálogo vira pacote; vender cria o pacote do cliente; usar sessão;
 * aviso de "1 sessão restante" para o vendedor + tarefa de oferecer novo pacote; esgotado;
 * desfazer com motivo; pacote à mão.
 *   node scripts/test-pacotes.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const espera = () => new Promise((r) => setTimeout(r, 80));
try {
  const rp = await ok('/api/products', { method: 'POST', body: { name: 'Fisioterapia', price: 100, item_type: 'service', track_stock: false } });
  const prod = rp.product || rp;
  assert.equal((await api(`/api/catalog/pacote/${prod.id}`, { method: 'PUT', body: { sessoes: 0.5 } })).status, 400);
  await ok(`/api/catalog/pacote/${prod.id}`, { method: 'PUT', body: { sessoes: 2, validade_dias: 90 } });
  assert.equal((await ok(`/api/catalog/pacote/${prod.id}`)).sessoes, 2);

  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Rita', phone: '5531955554444' } });
  const prop = await ok('/api/proposals', { method: 'POST', body: { contact_id: cli.id, title: 'Fisio', content_md: 'x', amount: 300 } });
  const P = prop.proposal?.id || prop.id;
  await ok(`/api/proposals/${P}/itens`, { method: 'PUT', body: { itens: [{ product_id: prod.id, quantidade: 2 }] } });
  await ok(`/api/proposals/${P}/aceitar`, { method: 'POST', body: { canal: 'presencial' } });
  await espera();

  let pacotes = (await ok(`/api/contacts/${cli.id}/pacotes`)).pacotes;
  assert.equal(pacotes.length, 1, 'vender cria o pacote');
  let pk = pacotes[0];
  assert.equal(pk.total, 4, '2 unidades × 2 sessões');
  assert.ok(pk.validade, 'com validade');
  assert.equal((await ok(`/api/contacts/${cli.id}/pacotes`)).pacotes.length, 1);

  pk = (await ok(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: { nota: '1ª' } })).pacote;
  pk = (await ok(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} })).pacote;
  assert.ok(!(await ok('/api/avisos')).avisos.some((a) => a.tipo === 'pacote_acabando'), 'ainda não');
  pk = (await ok(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} })).pacote;
  assert.equal(pk.restantes, 1);
  const av = (await ok('/api/avisos')).avisos.find((a) => a.tipo === 'pacote_acabando');
  assert.ok(av, 'aviso de 1 sessão restante');
  assert.match(av.titulo, /1 sessão restante/);
  const pv = await ok(`/api/contacts/${cli.id}/carteira`);
  assert.ok(JSON.stringify(pv).includes('Oferecer novo pacote'), 'tarefa de oferecer novo pacote');

  pk = (await ok(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} })).pacote;
  assert.equal(pk.status, 'esgotado');
  assert.equal((await api(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} })).status, 409);
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'pacote_esgotado'));

  // Desfazer com motivo devolve a sessão.
  assert.equal((await api(`/api/pacotes/usos/${pk.usos[0].id}/desfazer`, { method: 'POST', body: {} })).status, 400);
  pk = (await ok(`/api/pacotes/usos/${pk.usos[0].id}/desfazer`, { method: 'POST', body: { motivo: 'cliente faltou, não conta' } })).pacote;
  assert.equal(pk.restantes, 1);
  assert.equal(pk.usos.find((u) => u.status === 'desfeito').desfeitoMotivo, 'cliente faltou, não conta');

  // Pacote à mão.
  const m = (await ok(`/api/contacts/${cli.id}/pacotes`, { method: 'POST', body: { nome: '5 aulas', total: 5 } })).pacote;
  assert.equal(m.restantes, 5);
  assert.equal((await api(`/api/contacts/${cli.id}/pacotes`, { method: 'POST', body: { nome: 'x', total: 0 } })).status, 400);
  await ok(`/api/pacotes/${m.id}/cancelar`, { method: 'POST', body: { motivo: 'desistiu' } });
  assert.equal((await api(`/api/pacotes/${m.id}/usar`, { method: 'POST', body: {} })).status, 409);

  console.log('✅ Pacotes: item vira pacote, venda cria, sessões, aviso de 1 restante + tarefa, esgotado, desfazer, pacote à mão.');
} finally {
  stop();
}
