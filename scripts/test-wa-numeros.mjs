/**
 * ZapFlow Rede, Fase 2: vários números por unidade, cada um blindado.
 * Usa um WhatsApp de mentira (scripts/lib/wa-worker-falso.mjs) no lugar do Baileys.
 *   node scripts/test-wa-numeros.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const FALSO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'lib', 'wa-worker-falso.mjs');
const { api, base, stop } = await startTestServer({ env: { ZAPFLOW_WA_WORKER: FALSO, ZAPFLOW_LIMITE_API: '5000' } });
const na = (u) => ({ 'x-zapflow-unidade': u });
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperar(fn, msg, ms = 8000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const v = await fn();
    if (v) return v;
    await dorme(60);
  }
  assert.fail(`esperou demais: ${msg}`);
}

try {
  const principal = (await api('/api/rede')).json.unidadeAtual.id;
  const U1 = (await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Loja Um', unidade: { nome: 'Centro' } } })).json.unidade.id;
  const U2 = (await api('/api/rede/empresas', { method: 'POST', body: { nome: 'Loja Dois', unidade: { nome: 'Norte' } } })).json.unidade.id;

  const criar = async (u, corpo) => {
    const r = await api('/api/whatsapp/numeros', { method: 'POST', headers: na(u), body: corpo });
    assert.equal(r.status, 200, r.text);
    return r.json.numero;
  };
  const numeros = async (u) => (await api('/api/whatsapp/numeros', { headers: na(u) })).json.numeros;
  const numero = async (u, id) => (await numeros(u)).find((n) => n.id === id);
  const cmd = async (u, id, corpo) => (await api(`/api/_teste/wa/${id}`, { method: 'POST', headers: na(u), body: corpo })).json;
  const envios = async (u, id) => (await cmd(u, id, { tipo: 'teste_envios' })).envios || [];

  // ─── 1. Quantos números quiser, cada um do seu jeito ─────────────────
  const comercial = await criar(U1, { nome: 'Comercial', cor: '#2563eb', provedor: 'baileys', assinar: true });
  const suporte = await criar(U1, { nome: 'Suporte', cor: '#9333ea', provedor: 'baileys', respostaAutomatica: false });
  const oficial = await criar(U1, { nome: 'Oficial', cor: '#16a34a', provedor: 'meta', config: { phoneNumberId: '123', token: 'TOKEN_SECRETO_META', verifyToken: 'verifica-u1' } });
  const waha = await criar(U1, { nome: 'Waha', cor: '#ea580c', provedor: 'waha', config: { url: 'http://127.0.0.1:9', session: 'default' } });
  const vendas = await criar(U2, { nome: 'Vendas', cor: '#db2777', provedor: 'baileys' });
  assert.equal(comercial.padrao, true, 'o primeiro número da unidade é o padrão');
  assert.equal((await numeros(U1)).length, 4);
  assert.equal((await numeros(U2)).length, 1, 'a outra unidade vê só os números dela');
  assert.equal((await numeros(principal)).length, 0);

  const listaU1 = (await api('/api/whatsapp/numeros', { headers: na(U1) })).text;
  assert.ok(!listaU1.includes('TOKEN_SECRETO_META'), 'o token da Meta nunca vai para a tela');
  assert.equal((await numero(U1, oficial.id)).segredos.token, true, 'a tela só sabe que o token está preenchido');
  // Editar sem mandar o segredo de novo mantém o segredo.
  await api(`/api/whatsapp/numeros/${oficial.id}`, { method: 'PATCH', headers: na(U1), body: { nome: 'Oficial Meta', config: { phoneNumberId: '456', token: '' } } });
  assert.equal((await numero(U1, oficial.id)).segredos.token, true, 'segredo mantido ao editar');
  assert.equal((await numero(U1, oficial.id)).config.phoneNumberId, '456');

  // ─── 2. Cada número por QR no próprio processo ───────────────────────
  for (const [u, n] of [[U1, comercial], [U1, suporte], [U2, vendas]]) {
    assert.equal((await api(`/api/whatsapp/numeros/${n.id}/conectar`, { method: 'POST', headers: na(u) })).status, 200);
  }
  for (const [u, n] of [[U1, comercial], [U1, suporte], [U2, vendas]]) await esperar(async () => (await numero(u, n.id)).status === 'connected', `${n.nome} conectar`);
  const pids = {};
  for (const [u, n] of [[U1, comercial], [U1, suporte], [U2, vendas]]) pids[n.id] = (await cmd(u, n.id, { tipo: 'teste_envios' })).pid;
  assert.equal(new Set(Object.values(pids)).size, 3, 'um processo por número');

  // ─── 3. A conversa fica no número por onde o cliente escreveu ────────
  await cmd(U1, comercial.id, { tipo: 'teste_receber', telefone: '5531911110001', texto: 'oi, quero comprar', nome: 'Carla' });
  await cmd(U1, suporte.id, { tipo: 'teste_receber', telefone: '5531911110002', texto: 'meu pedido atrasou', nome: 'Davi' });
  const contatoU1 = (tel) => esperar(async () => (await api('/api/contacts', { headers: na(U1) })).json.find((c) => c.phone === tel), `contato ${tel}`);
  const carla = await contatoU1('5531911110001');
  const davi = await contatoU1('5531911110002');
  assert.equal(carla.wa_numero_id, comercial.id);
  assert.equal(davi.wa_numero_id, suporte.id);
  for (const u of [U2, principal]) assert.ok(!(await api('/api/contacts', { headers: na(u) })).json.some((c) => c.phone === '5531911110001'), 'o cliente não aparece em outra unidade');
  // Boas-vindas saiu pelo Comercial. O Suporte está com a resposta automática desligada: nada saiu.
  await esperar(async () => (await envios(U1, comercial.id)).length >= 1, 'boas-vindas pelo Comercial');
  assert.equal((await envios(U1, suporte.id)).length, 0, 'número com resposta automática desligada não responde sozinho');

  // O atendente responde: sai pelo número da conversa, com o nome dele em cima (Comercial assina).
  const r1 = await api(`/api/contacts/${carla.id}/send`, { method: 'POST', headers: na(U1), body: { text: 'Oi Carla! Te mando o catálogo.' } });
  assert.equal(r1.json.sent, true, r1.text);
  const saidasComercial = await envios(U1, comercial.id);
  assert.ok(saidasComercial.some((e) => e.texto === '*Admin:*\nOi Carla! Te mando o catálogo.' || /^\*.+:\*\nOi Carla!/.test(e.texto || '')), 'saiu assinada pelo Comercial');
  const r2 = await api(`/api/contacts/${davi.id}/send`, { method: 'POST', headers: na(U1), body: { text: 'Vou verificar seu pedido.' } });
  assert.equal(r2.json.sent, true, r2.text);
  assert.ok((await envios(U1, suporte.id)).some((e) => e.texto === 'Vou verificar seu pedido.'), 'saiu pelo Suporte, sem assinatura');
  assert.ok(!(await envios(U1, comercial.id)).some((e) => e.texto === 'Vou verificar seu pedido.'), 'não vazou para o Comercial');

  // ─── 4. Um número banido não derruba os outros ───────────────────────
  await cmd(U1, comercial.id, { tipo: 'teste_banir' });
  const banido = await esperar(async () => {
    const n = await numero(U1, comercial.id);
    return n.status === 'disconnected' && n.erro ? n : null;
  }, 'Comercial cair');
  assert.match(banido.erro, /403|recusou/);
  assert.equal(banido.sessaoSalva, false, 'a sessão recusada é apagada');
  await dorme(300);
  assert.equal((await numero(U1, comercial.id)).status, 'disconnected', 'número recusado não fica tentando reconectar');
  assert.equal((await numero(U1, suporte.id)).status, 'connected', 'o Suporte continua no ar');
  assert.equal((await numero(U2, vendas.id)).status, 'connected', 'a outra unidade continua no ar');
  const r3 = await api(`/api/contacts/${davi.id}/send`, { method: 'POST', headers: na(U1), body: { text: 'Ainda estou aqui.' } });
  assert.equal(r3.json.sent, true, 'o Suporte continua mandando');
  const r4 = await api(`/api/contacts/${carla.id}/send`, { method: 'POST', headers: na(U1), body: { text: 'Alô?' } });
  assert.equal(r4.json.sent, false, 'pelo número caído não sai');
  assert.match(r4.json.reason, /Comercial/);
  const msgsCarla = (await api(`/api/contacts/${carla.id}/messages`, { headers: na(U1) })).json;
  assert.ok(msgsCarla.some((m) => m.body === 'Alô?'), 'a mensagem fica salva na conversa');

  // ─── 5. Um processo que morre volta sozinho, sem afetar os outros ────
  await cmd(U1, suporte.id, { tipo: 'teste_quebrar', prazoMs: 200 });
  await esperar(async () => (await numero(U1, suporte.id)).status !== 'connected', 'Suporte cair');
  await esperar(async () => (await numero(U1, suporte.id)).status === 'connected', 'Suporte voltar sozinho', 10000);
  const novoPid = (await cmd(U1, suporte.id, { tipo: 'teste_envios' })).pid;
  assert.notEqual(novoPid, pids[suporte.id], 'subiu um processo novo');
  assert.equal((await cmd(U2, vendas.id, { tipo: 'teste_envios' })).pid, pids[vendas.id], 'o Vendas nem percebeu');

  // ─── 6. Webhook: cada número tem a própria URL ───────────────────────
  const urlWaha = (await numero(U1, waha.id)).webhook;
  assert.ok(urlWaha.includes(`n=${waha.id}`) && urlWaha.includes(`u=${U1}`), urlWaha);
  const corpoWaha = { event: 'message', session: 'default', payload: { id: 'w1', from: '5531911110003@c.us', fromMe: false, body: 'chegou pelo waha' } };
  const w1 = await fetch(base + urlWaha, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpoWaha) });
  assert.equal(w1.status, 200, await w1.text());
  const elisa = await contatoU1('5531911110003');
  assert.equal(elisa.wa_numero_id, waha.id, 'entrou pelo número do webhook');
  const tokenErrado = urlWaha.replace(/token=[^&]+/, 'token=zwn_errado');
  assert.equal((await fetch(base + tokenErrado, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpoWaha) })).status, 401, 'token errado é recusado');
  const outraUnidade = urlWaha.replace(`u=${U1}`, `u=${U2}`);
  assert.equal((await fetch(base + outraUnidade, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...corpoWaha, payload: { ...corpoWaha.payload, id: 'w2' } }) })).status, 401, 'o token de um número não abre outra unidade');
  // Verificação da Meta pelo verify token do número.
  const verif = await fetch(`${base}/api/whatsapp/webhook?u=${U1}&hub.mode=subscribe&hub.verify_token=verifica-u1&hub.challenge=42`);
  assert.equal(await verif.text(), '42');

  // ─── 7. Padrão, remoção e o botão antigo "Conectar" ─────────────────
  assert.equal((await api(`/api/whatsapp/numeros/${suporte.id}/padrao`, { method: 'POST', headers: na(U1) })).status, 200);
  assert.equal((await numero(U1, suporte.id)).padrao, true);
  assert.equal((await numero(U1, comercial.id)).padrao, false);
  assert.equal((await api(`/api/whatsapp/numeros/${comercial.id}`, { method: 'DELETE', headers: na(U1) })).status, 200);
  assert.equal((await api(`/api/contacts/${carla.id}/messages`, { headers: na(U1) })).json.length > 0, true, 'remover o número não apaga o histórico');
  const antigo = await api('/api/whatsapp/connect', { method: 'POST' });
  assert.equal(antigo.status, 200, antigo.text);
  await esperar(async () => (await numeros(principal)).some((n) => n.provedor === 'baileys' && n.status === 'connected'), 'botão antigo conecta um número na principal');

  // ─── 8. Unidade arquivada: os números dela saem do ar ────────────────
  assert.equal((await api(`/api/rede/unidades/${U2}/arquivar`, { method: 'POST' })).status, 200);
  await esperar(async () => {
    try {
      process.kill(pids[vendas.id], 0);
      return false;
    } catch {
      return true;
    }
  }, 'processo do Vendas parar');

  console.log('✅ Vários números por unidade, cada um no próprio processo: banido ou caído, só ele sente.');
} finally {
  stop();
}
