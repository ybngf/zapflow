/**
 * Horas trabalhadas e horas extras automáticas: jornada por pessoa, extra além da jornada (+50%),
 * domingo (+100%), custo no processo, cronômetro, cancelamento com motivo (recalcula), aviso de
 * extras na semana, horas na carga da equipe e quem vê o quê.
 *   node scripts/test-horas.mjs
 */
import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer();
const ok = async (p, init, c = api) => {
  const r = await c(p, init);
  assert.ok(r.status < 300, `${init?.method || 'GET'} ${p} → ${r.status} ${r.text}`);
  return r.json;
};
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diasDe = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dow = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
// Uma quarta-feira e um domingo no passado (sem feriado nacional nessas datas de teste: confere abaixo).
let quarta = diasDe(hoje, -7);
while (dow(quarta) !== 3) quarta = diasDe(quarta, -1);
let domingo = diasDe(quarta, -3);
try {
  const me = (await api('/api/auth/status')).json.user;
  // Jornada: 8h de segunda a sexta; hora a R$ 60.
  await ok(`/api/horas/jornada/${me.id}`, { method: 'PUT', body: { jornada: [0, 480, 480, 480, 480, 480, 0], custo_hora_cents: 6000 } });
  assert.equal((await api(`/api/horas/jornada/${me.id}`, { method: 'PUT', body: { jornada: [1, 2] } })).status, 400);

  const modelo = await ok('/api/processos/modelos', { method: 'POST', body: { nome: 'Projeto', dias_uteis: false, etapas: [{ nome: 'Fazer', duracao_dias: 5 }] } });
  const cli = await ok('/api/contacts', { method: 'POST', body: { name: 'Lia', phone: '5531977778888' } });
  const proc = await ok('/api/processos', { method: 'POST', body: { cliente_id: cli.id, modelo_id: modelo.id, inicio: diasDe(hoje, -20) } });
  const etapa = (await ok(`/api/processos/${proc.id}`)).etapas[0];

  // Quarta: 6h + 3h = 9h → 1h extra a 50%. As 3h do fim do dia carregam a extra.
  const a1 = await ok('/api/horas', { method: 'POST', body: { data: quarta, inicio: '08:00', fim: '14:00', processo_id: proc.id, etapa_id: etapa.id, descricao: 'Projeto' } });
  assert.equal(a1.apontamento.minutos, 360);
  assert.equal(a1.apontamento.extraMinutos, 0);
  const a2 = await ok('/api/horas', { method: 'POST', body: { data: quarta, inicio: '15:00', fim: '18:00', processo_id: proc.id } });
  assert.equal(a2.apontamento.extraMinutos, 60, '1h extra');
  assert.equal(a2.apontamento.extraPct, 50);
  assert.equal(a2.apontamento.custoCents, 6000 * 2 + 6000 * 1.5, '2h normais + 1h a 50%');
  assert.equal(a2.dia.extra, 60);

  // Lançar uma hora mais cedo (07:00) muda quem é extra: o fim do dia continua carregando.
  const a0 = await ok('/api/horas', { method: 'POST', body: { data: quarta, inicio: '07:00', fim: '08:00' } });
  assert.equal(a0.apontamento.extraMinutos, 0);
  let semana = await ok(`/api/horas?de=${quarta}&ate=${quarta}`);
  assert.equal(semana.totais.feito, 600);
  assert.equal(semana.totais.extra, 120, '10h no dia de 8h: 2h extras');
  assert.equal(semana.lancamentos.find((l) => l.inicio === '15:00').extraMinutos, 120);

  // Domingo: tudo extra a 100%.
  const dom = await ok('/api/horas', { method: 'POST', body: { data: domingo, minutos: 120, processo_id: proc.id } });
  assert.equal(dom.apontamento.extraMinutos, 120);
  assert.equal(dom.apontamento.extraPct, 100);
  assert.equal(dom.apontamento.custoCents, 6000 * 2 * 2);

  // Custo das horas no dinheiro do processo.
  let din = await ok(`/api/processos/${proc.id}/dinheiro`);
  const custoProc = 6 * 6000 + (1 * 6000 + 2 * 6000 * 1.5) + 24000; // a1 (normal) + a2 (1h normal, 2h extra) + domingo
  assert.equal(din.custo.horasCents, custoProc);
  assert.equal(din.custo.horasMinutos, 360 + 180 + 120);
  assert.ok(din.custoRealCents >= custoProc);

  // Validações.
  assert.equal((await api('/api/horas', { method: 'POST', body: { data: diasDe(hoje, 2), minutos: 60 } })).status, 400, 'futuro');
  assert.equal((await api('/api/horas', { method: 'POST', body: { data: quarta, minutos: 900 } })).status, 400, 'passa de 24h no dia');
  assert.equal((await api('/api/horas', { method: 'POST', body: { data: quarta, inicio: '10:00', fim: '09:00' } })).status, 400);

  // Cancelar exige motivo e recalcula as extras do dia.
  assert.equal((await api(`/api/horas/${a0.apontamento.id}/cancelar`, { method: 'POST', body: {} })).status, 400);
  await ok(`/api/horas/${a0.apontamento.id}/cancelar`, { method: 'POST', body: { motivo: 'lancei errado' } });
  semana = await ok(`/api/horas?de=${quarta}&ate=${quarta}`);
  assert.equal(semana.totais.extra, 60, 'voltou a 1h extra');
  assert.equal(semana.lancamentos.find((l) => l.id === a0.apontamento.id).status, 'cancelado', 'nada some');

  // Mudar o custo da hora recalcula o mês corrente (só confere que aceita e devolve).
  const j = await ok(`/api/horas/jornada/${me.id}`);
  assert.equal(j.custoHoraCents, 6000);

  // Cronômetro: iniciar, ver rodando, parar (< 1 min não lança).
  const cr = await ok('/api/horas/cronometro/iniciar', { method: 'POST', body: { processo_id: proc.id, descricao: 'reunião' } });
  assert.equal(cr.cronometro.processo.id, proc.id);
  assert.ok((await ok('/api/horas/cronometro')).cronometro);
  const parou = await ok('/api/horas/cronometro/parar', { method: 'POST' });
  assert.match(parou.aviso, /Menos de 1 minuto/);
  assert.equal((await api('/api/horas/cronometro/parar', { method: 'POST' })).status, 409);

  // Aviso de extras na semana: limite 1h.
  await ok('/api/ajustes', { method: 'PATCH', body: { 'horas.aviso_extra_semana_horas': 1 } });
  await ok('/api/horas', { method: 'POST', body: { data: quarta, minutos: 30 } });
  assert.ok((await ok('/api/avisos')).avisos.some((a) => a.tipo === 'horas_extras'), 'aviso de horas extras');

  // Horas na carga da equipe (Gestão): semana atual.
  await ok('/api/horas', { method: 'POST', body: { data: hoje, minutos: 90, processo_id: proc.id } });
  const g = await ok('/api/gestao');
  const eu = g.equipes.pessoas.find((p) => p.id === me.id);
  assert.ok(eu && eu.horasSemana >= 90, 'horas da semana na carga');

  // Atendente: lança as próprias, não vê as dos outros nem o custo.
  const unidade = (await api('/api/rede')).json.unidadeAtual.id;
  const cargos = (await api('/api/rede/cargos')).json.cargos;
  await ok('/api/rede/pessoas', { method: 'POST', body: { nome: 'Ana At', email: 'at@t.local', senha: 'SenhaForte123', acessos: [{ tipo: 'unidade', alvoId: unidade, cargoId: cargos.find((c) => c.nome === 'Atendente').id }] } });
  const at = novoCliente();
  await at.entrar('at@t.local', 'SenhaForte123');
  const minha = await ok('/api/horas', { method: 'POST', body: { data: hoje, minutos: 45, processo_id: proc.id } }, at);
  assert.equal(minha.apontamento.minutos, 45);
  const vistas = await ok('/api/horas', undefined, at);
  assert.equal(vistas.gestor, false);
  assert.equal(vistas.totais.custoCents, undefined, 'sem custo para o atendente');
  assert.equal((await at(`/api/horas?pessoa=${me.id}`)).status, 403);
  assert.equal((await at(`/api/horas/jornada/${me.id}`)).status, 403);
  assert.equal((await at(`/api/horas/${a1.apontamento.id}/cancelar`, { method: 'POST', body: { motivo: 'x' } })).status, 403, 'não cancela a dos outros');
  const hp = await ok(`/api/processos/${proc.id}/horas`, undefined, at);
  assert.equal(hp.totais.custoCents, undefined);
  assert.ok(hp.porPessoa.length >= 2);
  // O gestor vê as do atendente.
  const atId = minha.apontamento.pessoaId;
  assert.equal((await ok(`/api/horas?pessoa=${atId}&de=${hoje}&ate=${hoje}`)).totais.feito, 45);

  console.log('✅ Horas: jornada, extras automáticas (+50% e domingo +100%), custo no processo, cancelamento recalcula, cronômetro, aviso semanal, carga da equipe, permissões.');
} finally {
  stop();
}
