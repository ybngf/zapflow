/**
 * Fase 3: o Início da Central (/api/rede/inicio) e os valores do placar seguindo o cargo.
 * - Mensagem de cliente chegando hoje conta na hora certa (só contagem, nada de texto).
 * - Quem não vê todas as conversas não recebe a contagem por hora.
 * - Cargo com "ver valores em R$" desligado não recebe R$ no placar nem no Início, mesmo com funil.
 *   node scripts/test-central-inicio.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, base, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
try {
  const A = (await api('/api/rede')).json.unidadeAtual.id;
  await ok('/api/settings/auto-reply', { method: 'POST', body: { enabled: false } });
  const info = (await api('/api/whatsapp/webhook-info')).json;
  const url = `${base}${info.path}${info.path.includes('?') ? '&' : '?'}token=${encodeURIComponent(info.token)}`;
  const antes = (await ok('/api/rede/inicio')).porHora.reduce((a, b) => a + b, 0);
  for (let i = 1; i <= 3; i++) {
    const tel = `55319880000${i}`;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: tel, profile: { name: `Cliente ${i}` } }], messages: [{ from: tel, id: `wamid.ini.${i}`, text: { body: 'Oi!' } }] } }] }] }),
    });
    assert.equal(r.status, 200);
  }
  const dono = await ok('/api/rede/inicio');
  assert.equal(dono.porHora.length, 24);
  assert.equal(dono.porHora.reduce((a, b) => a + b, 0), antes + 3, 'as 3 mensagens contam hoje');
  // A hora de agora no fuso da operação (Brasília), não no relógio da máquina (o GitHub roda em UTC).
  const horaAgora = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  assert.ok(dono.porHora[horaAgora] >= 3, 'na hora de agora');
  assert.ok(!JSON.stringify(dono).includes('Oi!'), 'sem texto de mensagem');
  const minha = dono.unidades.find((u) => u.id === A);
  assert.ok(minha && minha.fechadoMesPassado !== null, 'o dono vê R$');

  // Cargo com funil, sem "ver todas as conversas" e com R$ escondido.
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  const vend = cargos.find((c) => c.nome === 'Vendedor').permissoes;
  const semRs = (await ok('/api/rede/cargos', { method: 'POST', body: { nome: 'Vendedor sem R$', icone: 'handshake', cor: '#2563eb', permissoes: { ...vend, nivel: 4, verValores: false, especiais: (vend.especiais || []).filter((e) => e !== 'ver_todas_conversas') } } })).cargo;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Vito', email: 'vito@inicio.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: A, cargoId: semRs.id }] } });
  const vito = novoCliente();
  await vito.entrar('vito@inicio.local', 'SenhaForte123');
  const visto = await ok('/api/rede/inicio', undefined, vito);
  assert.equal(visto.porHora.reduce((a, b) => a + b, 0), 0, 'sem ver todas as conversas: sem contagem por hora');
  assert.equal(visto.unidades.find((u) => u.id === A).fechadoMesPassado, null, 'sem R$ no Início');
  const linha = (await ok('/api/rede/operacao/placar', undefined, vito)).unidades.find((u) => u.id === A);
  assert.equal(linha.fechadoMes, null, 'sem R$ no placar');
  assert.equal(linha.meta, null, 'nem a meta');
  assert.ok(linha.serie14.every((d) => d.valor === null));

  console.log('ok — Início da Central: contagem por hora, R$ e conversas seguindo o cargo');
} finally {
  await stop();
}
