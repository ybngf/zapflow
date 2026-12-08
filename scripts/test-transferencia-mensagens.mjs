/**
 * Cliente transferido escreve de novo no número da unidade de origem: a mensagem vai para a
 * conversa da unidade de destino; a origem guarda só o registro (encaminhada). Com o ajuste
 * desligado, fica na origem.
 *   node scripts/test-transferencia-mensagens.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, base, stop } = await startTestServer();
const ok = async (p, init) => {
  const r = await api(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const na = (u) => ({ 'x-zapflow-unidade': u });
try {
  const rede = await ok('/api/rede');
  const origem = rede.unidadeAtual.id;
  const empresaId = rede.unidadeAtual.empresaId || rede.unidadeAtual.empresa_id || rede.empresas?.[0]?.id;
  const destino = (await ok('/api/rede/unidades', { method: 'POST', body: { empresaId, nome: 'Filial Sul', cidade: 'Curitiba', uf: 'PR' } })).unidade.id;

  await api('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const info = (await api('/api/whatsapp/webhook-info')).json;
  let n = 0;
  const chega = async (tel, texto) => {
    n += 1;
    const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: tel, profile: { name: 'Lia' } }], messages: [{ from: tel, id: `wamid.t${n}`, text: { body: texto } }] } }] }] }) });
    assert.equal(r.status, 200, await r.text());
  };
  const tel = '5531922221111';
  await chega(tel, 'oi, primeira');
  const cli = (await ok('/api/contacts')).find((c) => c.phone === tel);
  await ok(`/api/contacts/${cli.id}/transferir`, { method: 'POST', body: { unidade_id: destino, motivo: 'Mudou para Curitiba' } });

  await chega(tel, 'oi de novo, agora em Curitiba');
  await new Promise((r) => setTimeout(r, 150));
  const naOrigem = await ok(`/api/contacts/${cli.id}/messages`);
  const ult = naOrigem[naOrigem.length - 1];
  assert.equal(ult.body, 'oi de novo, agora em Curitiba');
  assert.equal(ult.meta.encaminhadaPara, 'Filial Sul', 'a origem guarda o registro');

  const cliDestino = (await api('/api/contacts', { headers: na(destino) })).json.find((c) => c.phone === tel);
  assert.ok(cliDestino, 'o cliente existe no destino');
  const noDestino = (await api(`/api/contacts/${cliDestino.id}/messages`, { headers: na(destino) })).json;
  const nova = noDestino.find((m) => m.body === 'oi de novo, agora em Curitiba');
  assert.ok(nova, 'a mensagem nova caiu na conversa do destino');
  assert.equal(nova.meta.veioPelaUnidade, origem);

  // Desligado: fica na origem.
  await ok('/api/ajustes', { method: 'PATCH', body: { 'transferencia.encaminhar_mensagens': false } });
  await chega(tel, 'terceira');
  const m3 = (await ok(`/api/contacts/${cli.id}/messages`)).find((m) => m.body === 'terceira');
  assert.ok(m3 && !m3.meta.encaminhadaPara, 'sem encaminhar');
  assert.ok(!(await api(`/api/contacts/${cliDestino.id}/messages`, { headers: na(destino) })).json.some((m) => m.body === 'terceira'));

  console.log('✅ Transferido escreve de novo: vai para a conversa do destino, a origem guarda o registro; ajuste desliga.');
} finally {
  stop();
}
