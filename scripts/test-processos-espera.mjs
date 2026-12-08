/**
 * Fase 1 da V2: dias parados no motor de processos (banco em memória).
 * - Espera do cliente estende a etapa e empurra as seguintes (não é atraso da equipe).
 * - Trava de fornecedor não estende: o atraso aparece.
 * - Pausa estende a etapa em andamento pelos dias parados.
 *   node scripts/test-processos-espera.mjs
 */
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
const { db, uid, localDate } = await import('../server/db.mjs');
await import('../server/auth-security.mjs'); // cria as tabelas de login (como o servidor ao subir)
await import('../server/contratos.mjs');
const P = await import('../server/processos.mjs');
const { somarCorridos } = await import('../server/calendario.mjs');

const hoje = localDate();
const diasAtras = (n) => new Date(Date.now() - n * 86400000).toISOString();
const cliente = uid('cnt');
db.prepare("INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, 'Obra Silva', '5531955554444', 'fechado', 'geral', 0, '{}', ?, ?)").run(cliente, hoje, hoje);

const modelo = P.salvarModelo(null, { nome: 'Reforma', dias_uteis: false, etapas: [{ nome: 'Demolição', duracao_dias: 10 }, { nome: 'Acabamento', duracao_dias: 5 }] });
const id = P.criarProcesso({ clienteId: cliente, modeloId: modelo.id, inicio: hoje });
const etapa = (nome) => P.lerProcesso(id).etapas.find((e) => e.nome === nome);
assert.equal(etapa('Demolição').data_prevista, somarCorridos(hoje, 10));
assert.equal(etapa('Acabamento').data_prevista, somarCorridos(hoje, 15));

// ── Espera do cliente: 4 dias parados viram prazo ────────────────────
const dem = etapa('Demolição');
P.acaoNaEtapa(id, dem.id, { acao: 'iniciar' });
P.acaoNaEtapa(id, dem.id, { acao: 'bloquear', tipo: 'cliente', motivo: 'Cliente não liberou a chave' });
db.prepare('UPDATE processo_etapas SET bloqueado_em = ? WHERE id = ?').run(diasAtras(4), dem.id);
P.acaoNaEtapa(id, dem.id, { acao: 'desbloquear' });
assert.equal(etapa('Demolição').espera_cliente_dias, 4);
assert.equal(etapa('Demolição').status, 'andamento', 'volta para onde estava');
assert.equal(etapa('Demolição').data_prevista, somarCorridos(hoje, 14), 'a etapa ganhou os 4 dias');
assert.equal(etapa('Acabamento').data_prevista, somarCorridos(hoje, 19), 'e a seguinte andou junto');
assert.equal(etapa('Demolição').data_planejada, somarCorridos(hoje, 10), 'a planejada continua a original');
const ev = P.lerProcesso(id).eventos.find((e) => e.tipo === 'etapa.desbloqueada');
assert.match(ev.resumo, /4 dia\(s\) esperando o cliente/);

// ── Fornecedor: não estende ──────────────────────────────────────────
P.acaoNaEtapa(id, dem.id, { acao: 'bloquear', tipo: 'fornecedor', motivo: 'Caçamba não chegou' });
db.prepare('UPDATE processo_etapas SET bloqueado_em = ? WHERE id = ?').run(diasAtras(3), dem.id);
P.acaoNaEtapa(id, dem.id, { acao: 'desbloquear' });
assert.equal(etapa('Demolição').data_prevista, somarCorridos(hoje, 14), 'trava de fornecedor não mexe no prazo');
assert.equal(etapa('Demolição').espera_cliente_dias, 4);

// ── Pausa: os dias parados vão para a etapa em andamento ─────────────
P.acaoNoProcesso(id, { acao: 'pausar', tipo: 'pagamento', motivo: 'Parcela atrasada' });
db.prepare('UPDATE processos SET pausado_em = ? WHERE id = ?').run(diasAtras(2), id);
const retomado = P.acaoNoProcesso(id, { acao: 'retomar' });
assert.equal(retomado.status, 'execucao');
assert.equal(etapa('Demolição').data_prevista, somarCorridos(hoje, 16));
assert.equal(etapa('Acabamento').data_prevista, somarCorridos(hoje, 21));

// ── Atraso: prevista no passado deixa o processo "atrasado" ──────────
db.prepare('UPDATE processo_etapas SET prevista_fixada = ? WHERE id = ?').run(somarCorridos(hoje, -1), dem.id);
db.prepare('UPDATE processos SET inicio = ? WHERE id = ?').run(somarCorridos(hoje, -20), id);
P.editarEtapa(id, etapa('Acabamento').id, { nome: 'Acabamento fino' }); // recalcula
const atrasado = P.lerProcesso(id);
assert.equal(atrasado.resumo.saude, 'atrasado');
assert.equal(atrasado.resumo.atrasadas[0].nome, 'Demolição');
const cab = P.cabineDoCliente(cliente, null);
assert.equal(cab.travado.tipo, 'atraso', 'sem trava, o atraso maior vira o "travado"');

console.log('✅ Prazos: espera do cliente estende o prazo, fornecedor não, pausa estende a etapa em andamento, atraso aparece.');
process.exit(0);
