// E-mail: conexão SMTP, aviso por e-mail, envio de proposta e a cópia para quem pediu.
// Usa um servidor SMTP de mentira nesta máquina: nada sai para a internet.
import net from 'node:net';
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const caixa = [];
const smtp = net.createServer((socket) => {
  let buf = '';
  let dados = null;
  let msg = { para: [] };
  socket.write('220 teste\r\n');
  socket.on('error', () => {});
  socket.on('data', (c) => {
    buf += c.toString('utf8');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const linha = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (dados) {
        if (linha === '.') {
          caixa.push({ ...msg, corpo: dados.join('\n') });
          dados = null;
          msg = { para: [] };
          socket.write('250 ok\r\n');
        } else dados.push(linha);
        continue;
      }
      const cmd = linha.slice(0, 4).toUpperCase();
      if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250 teste\r\n');
      else if (cmd === 'RCPT') {
        msg.para.push(linha.match(/<([^>]*)>/)?.[1]);
        socket.write('250 ok\r\n');
      } else if (cmd === 'DATA') {
        dados = [];
        socket.write('354 manda\r\n');
      } else if (cmd === 'QUIT') socket.end('221 tchau\r\n');
      else socket.write('250 ok\r\n');
    }
  });
});
await new Promise((ok) => smtp.listen(0, '127.0.0.1', ok));

const esperar = async (cond, oque) => {
  for (let i = 0; i < 100; i += 1) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`não chegou: ${oque}`);
};

const srv = await startTestServer();
const { api } = srv;
try {
  const cfg = { host: '127.0.0.1', porta: String(smtp.address().port), remetente: 'ZapFlow <avisos@teste.local>' };
  const salvar = await api('/api/system/connections/email/smtp', { method: 'POST', body: { fields: cfg } });
  assert.equal(salvar.status, 200, salvar.text);

  const teste = await api('/api/system/connections/email/smtp/test', { method: 'POST', body: {} });
  assert.equal(teste.json.ok, true, teste.text);
  assert.deepEqual(caixa.at(-1).para, ['admin@teste.local']);

  const ruim = await api('/api/avisos/email', { method: 'PUT', body: { email: 'sem-arroba', ativo: true } });
  assert.equal(ruim.status, 400);
  const pref = await api('/api/avisos/email', { method: 'PUT', body: { email: 'dono@teste.local', ativo: true, propostas: true, todos: true } });
  assert.equal(pref.status, 200, pref.text);
  assert.equal(pref.json.configurado, true);

  caixa.length = 0;
  const aviso = await api('/api/avisos/email/teste', { method: 'POST', body: {} });
  assert.equal(aviso.status, 200, aviso.text);
  assert.deepEqual(caixa.at(-1).para, ['dono@teste.local']);

  const contato = await api('/api/contacts', { method: 'POST', body: { name: 'Cliente Teste', phone: '11988887777' } });
  const contactId = contato.json.contact?.id || contato.json.id;
  assert.ok(contactId, contato.text);
  const criada = await api('/api/proposals', { method: 'POST', body: { contact_id: contactId, title: 'Proposta de honorários', amount: 1500, content_md: '# Proposta\nValor: **R$ 1.500** <script>' } });
  const propId = criada.json.proposal?.id || criada.json.id;
  assert.ok(propId, criada.text);

  const semEmail = await api(`/api/proposals/${propId}/enviar-email`, { method: 'POST', body: {} });
  assert.equal(semEmail.status, 400);

  caixa.length = 0;
  const envio = await api(`/api/proposals/${propId}/enviar-email`, { method: 'POST', body: { email: 'cliente@teste.local' } });
  assert.equal(envio.status, 200, envio.text);
  await esperar(() => caixa.some((m) => m.para.includes('dono@teste.local')), 'cópia da proposta');
  const doCliente = caixa.find((m) => m.para.includes('cliente@teste.local'));
  assert.ok(doCliente, 'a proposta foi para o cliente');
  assert.ok(doCliente.corpo.includes('Reply-To: admin@teste.local'));

  const depois = await api('/api/bootstrap');
  assert.equal(depois.json.proposals.find((p) => p.id === propId).status, 'sent');
  assert.equal(depois.json.contacts.find((c) => c.id === contactId).email, 'cliente@teste.local');

  // Aviso de verdade do sino (pacote acabando) também vai por e-mail.
  caixa.length = 0;
  const pk = (await api(`/api/contacts/${contactId}/pacotes`, { method: 'POST', body: { nome: '2 aulas', total: 2 } })).json.pacote;
  await api(`/api/pacotes/${pk.id}/usar`, { method: 'POST', body: {} });
  await esperar(() => caixa.some((m) => m.para.includes('dono@teste.local')), 'aviso por e-mail');

  // HTML: o que veio no texto é escapado.
  const { textoParaHtml } = await import('../server/email.mjs');
  assert.ok(!textoParaHtml('<script>x</script>').includes('<script>'));

  console.log('OK: e-mail (SMTP, avisos, proposta e cópia).');
} finally {
  await srv.stop();
  smtp.close();
}
