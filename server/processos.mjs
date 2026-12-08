// Fase 1 da V2: processos do cliente, com cronograma próprio e as 4 datas.
//
// - Um processo pertence a um cliente. Nasce de um modelo (cópia: mudar o
//   processo não muda o modelo) ou em branco, e pode vir de um contrato.
// - Cada etapa tem 4 datas: planejada (a do modelo, nunca muda), prevista
//   (a esperada agora), realizada (quando concluiu) e prometida ao cliente.
// - Cronograma: cada etapa começa quando a anterior termina (ou junto, se for
//   paralela) e dura N dias, corridos ou úteis (escolha do modelo).
// - Mudar a prevista exige motivo e mostra o impacto antes de salvar; a data
//   mudada à mão fica fixa e empurra as seguintes.
// - Espera do cliente e pausa não contam como atraso da equipe: os dias parados
//   estendem a etapa (e as seguintes andam junto).
// - Prometida ao cliente só muda com permissão especial e motivo.
// - Tudo vai para a linha do tempo do cliente.
import { db, uid, localDate, unidadeAtualId } from './db.mjs';
import { redeDb, ehDono } from './rede.mjs';
import { permissoesNaUnidade, pode, temEspecial } from './permissoes.mjs';
import { ligar, registrarEvento, autorDaRequisicao, proximoNumero, eventosDe } from './rastro.mjs';
import { lerAjuste } from './ajustes.mjs';
import { somarDias, diasEntre, dataValida } from './calendario.mjs';
import { etapasDoCliente, lerFunil } from './funis.mjs';

const TIPOS_DE_BLOQUEIO = { cliente: 'Cliente', fornecedor: 'Fornecedor', equipe: 'Equipe', pagamento: 'Pagamento', outro: 'Outro', dependencia: 'Outro processo' };
const MAX_ETAPAS = 80;
const MAX_DURACAO = 3650;

try {
  db.exec('ALTER TABLE products ADD COLUMN processo_modelo_id TEXT');
} catch {}

db.exec(`
  CREATE TABLE IF NOT EXISTS processo_modelos (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    dias_uteis INTEGER NOT NULL DEFAULT 1,
    versao INTEGER NOT NULL DEFAULT 1,
    arquivado INTEGER NOT NULL DEFAULT 0,
    etapas_json TEXT NOT NULL DEFAULT '[]',
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS processos (
    id TEXT PRIMARY KEY,
    numero TEXT NOT NULL,
    cliente_id TEXT NOT NULL,
    titulo TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planejado',
    modelo_id TEXT,
    modelo_versao INTEGER,
    contrato_id TEXT,
    contrato_item_id TEXT,
    responsavel_id TEXT,
    responsavel_nome TEXT NOT NULL DEFAULT '',
    dias_uteis INTEGER NOT NULL DEFAULT 1,
    inicio TEXT NOT NULL,
    pausa_motivo TEXT NOT NULL DEFAULT '',
    pausa_tipo TEXT NOT NULL DEFAULT '',
    pausado_em TEXT,
    concluido_em TEXT,
    cancelado_motivo TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_processos_cliente ON processos (cliente_id, criado_em);
  CREATE INDEX IF NOT EXISTS idx_processos_status ON processos (status);

  CREATE TABLE IF NOT EXISTS processo_etapas (
    id TEXT PRIMARY KEY,
    processo_id TEXT NOT NULL,
    ordem INTEGER NOT NULL DEFAULT 0,
    nome TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'nao_iniciada',
    duracao_dias INTEGER NOT NULL DEFAULT 1,
    paralela INTEGER NOT NULL DEFAULT 0,
    responsavel_id TEXT,
    responsavel_nome TEXT NOT NULL DEFAULT '',
    data_inicio_planejada TEXT,
    data_planejada TEXT,
    data_inicio_prevista TEXT,
    data_prevista TEXT,
    prevista_fixada TEXT,
    extensao_dias INTEGER NOT NULL DEFAULT 0,
    espera_cliente_dias INTEGER NOT NULL DEFAULT 0,
    data_realizada TEXT,
    data_comprometida TEXT,
    bloqueio_tipo TEXT NOT NULL DEFAULT '',
    bloqueio_motivo TEXT NOT NULL DEFAULT '',
    bloqueado_em TEXT,
    status_antes_bloqueio TEXT,
    pular_motivo TEXT NOT NULL DEFAULT '',
    iniciada_em TEXT,
    concluida_em TEXT,
    FOREIGN KEY (processo_id) REFERENCES processos(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_processo_etapas ON processo_etapas (processo_id, ordem);

  CREATE TABLE IF NOT EXISTS processo_entregaveis (
    id TEXT PRIMARY KEY,
    processo_id TEXT NOT NULL,
    etapa_id TEXT NOT NULL,
    nome TEXT NOT NULL,
    obrigatorio INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pendente',
    evidencia TEXT NOT NULL DEFAULT '',
    entregue_em TEXT,
    entregue_por TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (processo_id) REFERENCES processos(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_processo_entregaveis ON processo_entregaveis (etapa_id);
`);
// Fase 3: aprovação do cliente por entrega ('' | aguardando | aprovado | ajuste), rodadas de ajuste e limite próprio.
for (const sql of [
  "ALTER TABLE processo_entregaveis ADD COLUMN aprovacao TEXT NOT NULL DEFAULT ''",
  'ALTER TABLE processo_entregaveis ADD COLUMN rodadas INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE processo_entregaveis ADD COLUMN limite_rodadas INTEGER',
]) {
  try {
    db.exec(sql);
  } catch {}
}

// ── utilidades ────────────────────────────────────────────────────────────
const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const agoraIso = () => new Date().toISOString();
const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const parseJson = (s, f) => {
  try {
    return s ? JSON.parse(s) : f;
  } catch {
    return f;
  }
};

function lerProcessoBruto(id) {
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(String(id || ''));
  if (!p) throw erro(404, 'Processo não encontrado.');
  return { ...p };
}
function etapasBrutas(processoId) {
  return db.prepare('SELECT * FROM processo_etapas WHERE processo_id = ? ORDER BY ordem, rowid').all(processoId).map((e) => ({ ...e }));
}
function lerEtapa(processoId, etapaId) {
  const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ? AND processo_id = ?').get(String(etapaId || ''), processoId);
  if (!e) throw erro(404, 'Etapa não encontrada.');
  return { ...e };
}
const ativa = (e) => e.status !== 'pulada';
const encerrada = (e) => e.status === 'concluida' || e.status === 'pulada';

function exigirAberto(p) {
  if (p.status === 'concluido' || p.status === 'cancelado') throw erro(409, `Processo ${p.status === 'concluido' ? 'concluído' : 'cancelado'}: não muda mais.`);
}

/** Pessoas da unidade que podem tocar processos (para escolher responsável). */
export function equipeDeProcessos(unidadeId = unidadeAtualId()) {
  return redeDb
    .prepare('SELECT id, name, dono FROM auth_users WHERE ativo = 1 ORDER BY name')
    .all()
    .filter((u) => u.dono || pode(permissoesNaUnidade(u.id, unidadeId), 'processos', 'ver'))
    .map((u) => ({ id: u.id, nome: u.name }));
}
function nomeDaPessoa(id) {
  if (!id) return '';
  const u = equipeDeProcessos().find((x) => x.id === id);
  if (!u) throw erro(400, 'Essa pessoa não tem acesso a processos nesta unidade.');
  return u.nome;
}

// ── cronograma ────────────────────────────────────────────────────────────
/**
 * Calcula início e fim de cada etapa a partir de `inicio`.
 * modo 'planejado': só durações. modo 'previsto': usa realizada (concluída),
 * prevista fixada à mão e extensões (espera do cliente, pausa).
 */
function calcularCronograma(etapas, inicio, uteis, modo) {
  const out = new Map();
  let fimAnterior = inicio;
  let inicioAnterior = inicio;
  for (const e of etapas) {
    if (!ativa(e)) continue;
    const comeco = e.paralela && out.size ? inicioAnterior : fimAnterior;
    let fim;
    if (modo === 'previsto' && e.status === 'concluida' && e.data_realizada) fim = e.data_realizada;
    else if (modo === 'previsto' && e.prevista_fixada && e.prevista_fixada >= comeco) fim = e.prevista_fixada;
    else fim = somarDias(comeco, Number(e.duracao_dias || 0) + (modo === 'previsto' ? Number(e.extensao_dias || 0) : 0), uteis);
    out.set(e.id, { inicio: comeco, fim });
    inicioAnterior = comeco;
    // Em sequência, a próxima começa quando esta termina; em paralelo, quando a mais longa do grupo terminar.
    fimAnterior = e.paralela ? (fim > fimAnterior ? fim : fimAnterior) : fim;
  }
  return out;
}

/** O calendário mudou: as previstas dos processos abertos da unidade atual andam (as planejadas não). */
export function recalcularAbertos() {
  const ids = db.prepare("SELECT id FROM processos WHERE status NOT IN ('concluido','cancelado')").all().map((r) => r.id);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const id of ids) recalcular(id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return ids.length;
}

/** Recalcula e grava as previstas (e as planejadas que ainda não existem). */
function recalcular(processoId) {
  const p = lerProcessoBruto(processoId);
  const etapas = etapasBrutas(p.id);
  const uteis = Boolean(p.dias_uteis);
  const plan = calcularCronograma(etapas, p.inicio, uteis, 'planejado');
  const prev = calcularCronograma(etapas, p.inicio, uteis, 'previsto');
  const up = db.prepare('UPDATE processo_etapas SET data_inicio_planejada = ?, data_planejada = ?, data_inicio_prevista = ?, data_prevista = ? WHERE id = ?');
  for (const e of etapas) {
    if (!ativa(e)) continue;
    const pl = plan.get(e.id);
    const pv = prev.get(e.id);
    up.run(e.data_inicio_planejada || pl.inicio, e.data_planejada || pl.fim, pv.inicio, pv.fim, e.id);
  }
  db.prepare('UPDATE processos SET atualizado_em = ? WHERE id = ?').run(agoraIso(), p.id);
}

/** Como ficariam as previstas se `mudar(etapas)` fosse aplicado (sem gravar). */
function simular(processoId, mudar) {
  const p = lerProcessoBruto(processoId);
  const antes = etapasBrutas(p.id);
  const depois = mudar(antes.map((e) => ({ ...e })));
  const prev = calcularCronograma(depois, p.inicio, Boolean(p.dias_uteis), 'previsto');
  return antes
    .filter(ativa)
    .map((e) => ({ etapaId: e.id, nome: e.nome, de: e.data_prevista, para: prev.get(e.id)?.fim || e.data_prevista, comprometida: e.data_comprometida || null }))
    .filter((x) => x.de !== x.para);
}

// ── saúde, travas e o que falta ───────────────────────────────────────────
function resumoDoProcesso(p, etapas, entregaveis) {
  const hoje = localDate();
  const risco = lerAjuste('processo.risco_dias');
  const abertas = etapas.filter((e) => !encerrada(e));
  const atrasadas = abertas.filter((e) => e.data_prevista && e.data_prevista < hoje);
  const estouraPromessa = etapas.filter((e) => ativa(e) && e.data_comprometida && !encerrada(e) && e.data_prevista > e.data_comprometida);
  const promessaVencida = etapas.filter((e) => e.data_comprometida && !encerrada(e) && hoje > e.data_comprometida);
  const paradasPerto = abertas.filter((e) => e.status === 'nao_iniciada' && e.data_prevista && diasEntre(hoje, e.data_prevista) <= risco && e.data_inicio_prevista <= hoje);
  let saude = 'em_dia';
  if (p.status === 'concluido') saude = 'concluido';
  else if (p.status === 'cancelado') saude = 'cancelado';
  else if (p.status === 'pausado') saude = 'pausado';
  else if (atrasadas.length || promessaVencida.length) saude = 'atrasado';
  else if (estouraPromessa.length || paradasPerto.length) saude = 'em_risco';

  const travas = etapas
    .filter((e) => e.status === 'bloqueada')
    .map((e) => ({
      processoId: p.id,
      processo: `${p.numero} · ${p.titulo}`,
      etapaId: e.id,
      etapa: e.nome,
      tipo: e.bloqueio_tipo,
      tipoNome: TIPOS_DE_BLOQUEIO[e.bloqueio_tipo] || e.bloqueio_tipo,
      motivo: e.bloqueio_motivo,
      desde: e.bloqueado_em,
      dias: diasEntre(e.bloqueado_em ? localDate(e.bloqueado_em) : '', hoje),
    }));
  if (p.status === 'pausado') {
    travas.unshift({ processoId: p.id, processo: `${p.numero} · ${p.titulo}`, etapaId: null, etapa: 'Processo pausado', tipo: p.pausa_tipo, tipoNome: TIPOS_DE_BLOQUEIO[p.pausa_tipo] || 'Pausa', motivo: p.pausa_motivo, desde: p.pausado_em, dias: diasEntre(p.pausado_em ? localDate(p.pausado_em) : '', hoje) });
  }
  const pendentes = entregaveis.filter((x) => x.status === 'pendente' && etapas.find((e) => e.id === x.etapa_id && ativa(e)));
  const proxima = abertas[0] || null;
  const ativas = etapas.filter(ativa);
  return {
    saude,
    atrasadas: atrasadas.map((e) => ({ etapaId: e.id, nome: e.nome, prevista: e.data_prevista, dias: diasEntre(e.data_prevista, hoje) })),
    travas,
    falta: {
      etapas: abertas.length,
      entregaveis: pendentes.length,
      entregaveisObrigatorios: pendentes.filter((x) => x.obrigatorio).length,
      proxima: proxima ? { etapaId: proxima.id, nome: proxima.nome, prevista: proxima.data_prevista, status: proxima.status } : null,
    },
    progresso: ativas.length ? Math.round((ativas.filter((e) => e.status === 'concluida').length / ativas.length) * 100) : 0,
    inicio: p.inicio,
    fimPrevisto: ativas.reduce((m, e) => (e.data_prevista && e.data_prevista > m ? e.data_prevista : m), p.inicio),
    fimPlanejado: ativas.reduce((m, e) => (e.data_planejada && e.data_planejada > m ? e.data_planejada : m), p.inicio),
    prometido: ativas.reduce((m, e) => (e.data_comprometida && (!m || e.data_comprometida > m) ? e.data_comprometida : m), null),
  };
}

export function lerProcesso(id) {
  const p = lerProcessoBruto(id);
  const etapas = etapasBrutas(p.id);
  const entregaveis = db.prepare('SELECT * FROM processo_entregaveis WHERE processo_id = ? ORDER BY rowid').all(p.id).map((x) => ({ ...x }));
  const cliente = db.prepare('SELECT id, name, phone FROM contacts WHERE id = ?').get(p.cliente_id);
  const contrato = p.contrato_id ? db.prepare('SELECT id, numero, title FROM fin_contracts WHERE id = ?').get(p.contrato_id) : null;
  const modelo = p.modelo_id ? db.prepare('SELECT id, nome, versao FROM processo_modelos WHERE id = ?').get(p.modelo_id) : null;
  const hoje = localDate();
  return {
    ...p,
    dias_uteis: Boolean(p.dias_uteis),
    cliente: cliente ? { ...cliente } : null,
    contrato: contrato ? { ...contrato } : null,
    modelo: modelo ? { ...modelo, desatualizado: Number(modelo.versao) > Number(p.modelo_versao || 0) } : null,
    etapas: etapas.map((e) => ({
      ...e,
      paralela: Boolean(e.paralela),
      atrasada: !encerrada(e) && Boolean(e.data_prevista && e.data_prevista < hoje),
      estouraPromessa: Boolean(e.data_comprometida && !encerrada(e) && e.data_prevista > e.data_comprometida),
      entregaveis: entregaveis.filter((x) => x.etapa_id === e.id).map((x) => ({ ...x, obrigatorio: Boolean(x.obrigatorio) })),
    })),
    resumo: resumoDoProcesso(p, etapas, entregaveis),
    eventos: eventosDe('processo', p.id),
  };
}

export function listarProcessos({ clienteId = null, status = null } = {}) {
  const rows = clienteId
    ? db.prepare('SELECT * FROM processos WHERE cliente_id = ? ORDER BY criado_em DESC').all(clienteId)
    : status
      ? db.prepare('SELECT * FROM processos WHERE status = ? ORDER BY criado_em DESC').all(status)
      : db.prepare("SELECT * FROM processos WHERE status NOT IN ('concluido','cancelado') ORDER BY criado_em DESC").all();
  const nomes = new Map(db.prepare('SELECT id, name FROM contacts').all().map((c) => [c.id, c.name]));
  return rows.map((p0) => {
    const p = { ...p0 };
    const etapas = etapasBrutas(p.id);
    const entregaveis = db.prepare('SELECT etapa_id, obrigatorio, status FROM processo_entregaveis WHERE processo_id = ?').all(p.id).map((x) => ({ ...x }));
    return {
      id: p.id,
      numero: p.numero,
      titulo: p.titulo,
      status: p.status,
      clienteId: p.cliente_id,
      cliente: nomes.get(p.cliente_id) || '',
      responsavel: p.responsavel_nome,
      responsavelId: p.responsavel_id,
      contratoId: p.contrato_id,
      diasUteis: Boolean(p.dias_uteis),
      etapas: etapas.filter(ativa).map((e) => ({ id: e.id, nome: e.nome, status: e.status, inicio: e.data_inicio_prevista, fim: e.data_prevista, planejada: e.data_planejada, comprometida: e.data_comprometida, paralela: Boolean(e.paralela) })),
      ...resumoDoProcesso(p, etapas, entregaveis),
    };
  });
}

// ── modelos ───────────────────────────────────────────────────────────────
function limparEtapasDoModelo(lista) {
  if (!Array.isArray(lista)) throw erro(400, 'Envie a lista de etapas.');
  if (lista.length > MAX_ETAPAS) throw erro(400, `No máximo ${MAX_ETAPAS} etapas.`);
  return lista.map((e, n) => {
    const nome = texto(e?.nome, 120);
    if (!nome) throw erro(400, `Etapa ${n + 1}: informe o nome.`);
    const duracao = Number(e?.duracao_dias ?? 1);
    if (!Number.isInteger(duracao) || duracao < 0 || duracao > MAX_DURACAO) throw erro(400, `Etapa ${n + 1}: duração de 0 a ${MAX_DURACAO} dias.`);
    const entregaveis = (Array.isArray(e?.entregaveis) ? e.entregaveis : []).slice(0, 30).map((x) => ({ nome: texto(x?.nome ?? x, 160), obrigatorio: x?.obrigatorio !== false })).filter((x) => x.nome);
    return { nome, duracao_dias: duracao, paralela: Boolean(e?.paralela) && n > 0, responsavel_id: e?.responsavel_id ? String(e.responsavel_id) : null, entregaveis };
  });
}

function lerModelo(id) {
  const m = db.prepare('SELECT * FROM processo_modelos WHERE id = ?').get(String(id || ''));
  if (!m) throw erro(404, 'Modelo não encontrado.');
  const produtos = db.prepare('SELECT id, name FROM products WHERE processo_modelo_id = ?').all(m.id).map((x) => ({ ...x }));
  const emUso = db.prepare("SELECT COUNT(*) n, SUM(CASE WHEN modelo_versao < ? THEN 1 ELSE 0 END) antigos FROM processos WHERE modelo_id = ? AND status NOT IN ('concluido','cancelado')").get(m.versao, m.id);
  return { ...m, dias_uteis: Boolean(m.dias_uteis), arquivado: Boolean(m.arquivado), etapas: parseJson(m.etapas_json, []), produtos, emUso: Number(emUso.n || 0), versaoAntiga: Number(emUso.antigos || 0) };
}

export function listarModelos({ incluirArquivados = false } = {}) {
  return db
    .prepare(`SELECT id FROM processo_modelos ${incluirArquivados ? '' : 'WHERE arquivado = 0'} ORDER BY nome`)
    .all()
    .map((r) => lerModelo(r.id));
}

function vincularProdutos(modeloId, produtos) {
  if (!Array.isArray(produtos)) return;
  db.prepare('UPDATE products SET processo_modelo_id = NULL WHERE processo_modelo_id = ?').run(modeloId);
  const up = db.prepare('UPDATE products SET processo_modelo_id = ? WHERE id = ?');
  for (const pid of produtos.slice(0, 200)) up.run(modeloId, String(pid));
}

export function salvarModelo(id, corpo = {}) {
  const nome = texto(corpo.nome, 120);
  if (!nome) throw erro(400, 'Dê um nome ao modelo (do jeito que a sua empresa chama).');
  const etapas = limparEtapasDoModelo(corpo.etapas || []);
  const agora = agoraIso();
  if (!id) {
    const novo = uid('pmod');
    db.prepare('INSERT INTO processo_modelos (id, nome, descricao, dias_uteis, versao, etapas_json, criado_em, atualizado_em) VALUES (?, ?, ?, ?, 1, ?, ?, ?)').run(
      novo,
      nome,
      texto(corpo.descricao, 2000),
      corpo.dias_uteis === false ? 0 : 1,
      JSON.stringify(etapas),
      agora,
      agora
    );
    vincularProdutos(novo, corpo.produtos);
    return lerModelo(novo);
  }
  const atual = lerModelo(id);
  db.prepare('UPDATE processo_modelos SET nome = ?, descricao = ?, dias_uteis = ?, versao = versao + 1, etapas_json = ?, arquivado = ?, atualizado_em = ? WHERE id = ?').run(
    nome,
    corpo.descricao === undefined ? atual.descricao : texto(corpo.descricao, 2000),
    corpo.dias_uteis === undefined ? (atual.dias_uteis ? 1 : 0) : corpo.dias_uteis ? 1 : 0,
    JSON.stringify(etapas),
    corpo.arquivado === undefined ? (atual.arquivado ? 1 : 0) : corpo.arquivado ? 1 : 0,
    agora,
    id
  );
  vincularProdutos(id, corpo.produtos);
  return lerModelo(id);
}

// ── criar ─────────────────────────────────────────────────────────────────
function inserirEtapa(processoId, ordem, e) {
  const id = uid('etp');
  db.prepare('INSERT INTO processo_etapas (id, processo_id, ordem, nome, duracao_dias, paralela, responsavel_id, responsavel_nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    id,
    processoId,
    ordem,
    e.nome,
    e.duracao_dias,
    e.paralela ? 1 : 0,
    e.responsavel_id || null,
    e.responsavel_nome || ''
  );
  for (const x of e.entregaveis || []) {
    db.prepare('INSERT INTO processo_entregaveis (id, processo_id, etapa_id, nome, obrigatorio) VALUES (?, ?, ?, ?, ?)').run(uid('ent'), processoId, id, x.nome, x.obrigatorio ? 1 : 0);
  }
  return id;
}

/**
 * Cria o processo de um cliente (sem transação própria: quem chama decide).
 * `etapas` sobrepõe as do modelo; sem modelo e sem etapas, nasce em branco.
 */
export function criarProcesso({ clienteId, modeloId = null, titulo = '', inicio = null, contratoId = null, contratoItemId = null, responsavelId = null, prometido = null, diasUteis } = {}, autor = {}) {
  const cliente = db.prepare('SELECT id, name FROM contacts WHERE id = ?').get(String(clienteId || ''));
  if (!cliente) throw erro(400, 'Escolha um cliente válido.');
  const modelo = modeloId ? lerModelo(modeloId) : null;
  if (modelo?.arquivado) throw erro(409, 'Esse modelo está arquivado.');
  const nome = texto(titulo, 200) || modelo?.nome || '';
  if (!nome) throw erro(400, 'Dê um nome ao processo.');
  const comeco = inicio || localDate();
  if (!dataValida(comeco)) throw erro(400, 'Data de início inválida (AAAA-MM-DD).');
  if (prometido && !dataValida(prometido)) throw erro(400, 'Prazo prometido inválido.');
  if (contratoId && !db.prepare('SELECT id FROM fin_contracts WHERE id = ? AND contact_id = ?').get(contratoId, cliente.id)) throw erro(400, 'Esse contrato não é deste cliente.');
  const responsavelNome = responsavelId ? nomeDaPessoa(responsavelId) : '';
  const uteis = diasUteis === undefined ? (modelo ? modelo.dias_uteis : true) : Boolean(diasUteis);
  const id = uid('proc');
  const numero = proximoNumero('processo', 'PR');
  const agora = agoraIso();
  db.prepare(
    `INSERT INTO processos (id, numero, cliente_id, titulo, status, modelo_id, modelo_versao, contrato_id, contrato_item_id, responsavel_id, responsavel_nome, dias_uteis, inicio, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, 'planejado', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, numero, cliente.id, nome, modelo?.id || null, modelo?.versao || null, contratoId, contratoItemId, responsavelId, responsavelNome, uteis ? 1 : 0, comeco, agora, agora);

  const comResponsavel = (modelo?.etapas || []).some((e) => e.responsavel_id);
  const equipe = new Map(comResponsavel ? equipeDeProcessos().map((u) => [u.id, u.nome]) : []);
  (modelo?.etapas || []).forEach((e, n) =>
    inserirEtapa(id, n, { ...e, responsavel_id: equipe.has(e.responsavel_id) ? e.responsavel_id : null, responsavel_nome: equipe.get(e.responsavel_id) || '' })
  );
  recalcular(id);
  // O prazo prometido (do contrato ou digitado) fica na última etapa.
  const ultima = etapasBrutas(id).filter(ativa).at(-1);
  if (prometido && ultima) db.prepare('UPDATE processo_etapas SET data_comprometida = ? WHERE id = ?').run(prometido, ultima.id);

  if (contratoId) ligar({ origem: { tipo: 'contrato', id: contratoId }, destino: { tipo: 'processo', id }, relacao: 'gerou', autor });
  registrarEvento({
    clienteId: cliente.id,
    entidade: { tipo: 'processo', id },
    tipo: 'processo.criado',
    resumo: `Processo ${numero} "${nome}" criado${modelo ? ` pelo modelo "${modelo.nome}"` : ''}`,
    depois: { inicio: comeco, etapas: modelo?.etapas.length || 0, prometido: prometido || null },
    autor,
  });
  return id;
}

/** Contrato recém-criado: abre os processos dos itens que têm modelo no catálogo. */
export function criarProcessosDoContrato(contratoId, autor = {}) {
  const c = db.prepare('SELECT id, contact_id, prazo_comprometido, start_date FROM fin_contracts WHERE id = ?').get(contratoId);
  if (!c) return [];
  const itens = db
    .prepare('SELECT ci.id, ci.nome, p.processo_modelo_id FROM contrato_itens ci JOIN products p ON p.id = ci.product_id WHERE ci.contrato_id = ? AND p.processo_modelo_id IS NOT NULL ORDER BY ci.ordem')
    .all(c.id);
  const criados = [];
  for (const i of itens) {
    const modelo = db.prepare('SELECT id FROM processo_modelos WHERE id = ? AND arquivado = 0').get(i.processo_modelo_id);
    if (!modelo) continue;
    criados.push(
      criarProcesso(
        { clienteId: c.contact_id, modeloId: modelo.id, titulo: i.nome, inicio: localDate(), contratoId: c.id, contratoItemId: i.id, prometido: c.prazo_comprometido || null, responsavelId: autor.origem === 'pessoa' && equipeDeProcessos().some((u) => u.id === autor.autorId) ? autor.autorId : null },
        autor
      )
    );
  }
  return criados;
}

// ── ações do processo ─────────────────────────────────────────────────────
function evento(p, tipo, resumo, extra = {}, autor = {}) {
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo, resumo: `${p.numero} · ${resumo}`, autor, ...extra });
}

/** A etapa em andamento (ou a próxima) recebe os dias parados. */
function estenderEtapaAtual(processoId, dias) {
  if (dias <= 0) return null;
  const abertas = etapasBrutas(processoId).filter((e) => ativa(e) && !encerrada(e));
  const alvo = abertas.find((e) => e.status === 'andamento' || e.status === 'bloqueada') || abertas[0];
  if (!alvo) return null;
  db.prepare('UPDATE processo_etapas SET extensao_dias = extensao_dias + ? WHERE id = ?').run(dias, alvo.id);
  return alvo;
}

/** Negociação aceita deu mais dias: a etapa atual ganha os dias e as seguintes andam. */
export function estenderPorNegociacao(processoId, dias, motivo, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const alvo = estenderEtapaAtual(p.id, dias);
  if (!alvo) throw erro(409, 'O processo não tem etapa aberta para ganhar os dias.');
  recalcular(p.id);
  evento(p, 'prazo.estendido', `"${alvo.nome}" ganhou ${dias} dia(s)`, { motivo }, autor);
  return alvo;
}

/** Data prometida ao cliente (na última etapa ativa), quando o próprio cliente aceitou a nova data. */
export function prometerPorNegociacao(processoId, data, motivo, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  if (!dataValida(data)) throw erro(400, 'Data prometida inválida.');
  const ultima = etapasBrutas(p.id).filter(ativa).at(-1);
  if (!ultima) throw erro(409, 'O processo não tem etapa ativa.');
  const antes = ultima.data_comprometida;
  db.prepare('UPDATE processo_etapas SET data_comprometida = ? WHERE id = ?').run(data, ultima.id);
  evento(p, 'prazo.prometido', `nova data prometida ao cliente: ${dataBr(antes) || 'sem data'} → ${dataBr(data)} (combinada com ele)`, { motivo, antes: { comprometida: antes }, depois: { comprometida: data } }, autor);
}

export function acaoNoProcesso(id, { acao, motivo = '', tipo = '' } = {}, autor = {}) {
  const p = lerProcessoBruto(id);
  const m = texto(motivo, 1000);
  const hoje = localDate();
  if (acao === 'pausar') {
    exigirAberto(p);
    if (p.status === 'pausado') throw erro(409, 'Já está pausado.');
    if (!m) throw erro(400, 'Diga por que o processo vai pausar.');
    if (!TIPOS_DE_BLOQUEIO[tipo]) throw erro(400, 'Diga quem causou a pausa: cliente, fornecedor, equipe, pagamento ou outro.');
    db.prepare("UPDATE processos SET status = 'pausado', pausa_motivo = ?, pausa_tipo = ?, pausado_em = ?, atualizado_em = ? WHERE id = ?").run(m, tipo, agoraIso(), agoraIso(), p.id);
    evento(p, 'processo.pausado', `pausado (${TIPOS_DE_BLOQUEIO[tipo]})`, { motivo: m }, autor);
  } else if (acao === 'retomar') {
    if (p.status !== 'pausado') throw erro(409, 'O processo não está pausado.');
    const dias = diasEntre(localDate(p.pausado_em), hoje, Boolean(p.dias_uteis));
    const estendida = estenderEtapaAtual(p.id, dias);
    const temAndamento = etapasBrutas(p.id).some((e) => e.status === 'andamento' || e.status === 'concluida');
    db.prepare("UPDATE processos SET status = ?, pausa_motivo = '', pausa_tipo = '', pausado_em = NULL, atualizado_em = ? WHERE id = ?").run(temAndamento ? 'execucao' : 'planejado', agoraIso(), p.id);
    recalcular(p.id);
    evento(p, 'processo.retomado', `retomado depois de ${dias} dia(s) parado${estendida ? `; "${estendida.nome}" ganhou os dias` : ''}`, { motivo: p.pausa_motivo, depois: { diasParado: dias } }, autor);
  } else if (acao === 'cancelar') {
    exigirAberto(p);
    if (!m) throw erro(400, 'Diga por que o processo vai ser cancelado.');
    db.prepare("UPDATE processos SET status = 'cancelado', cancelado_motivo = ?, atualizado_em = ? WHERE id = ?").run(m, agoraIso(), p.id);
    evento(p, 'processo.cancelado', 'cancelado', { motivo: m }, autor);
  } else {
    throw erro(400, 'Ação desconhecida.');
  }
  return lerProcesso(p.id);
}

function concluirSePronto(p, autor) {
  const etapas = etapasBrutas(p.id);
  if (!etapas.some(ativa) || !etapas.every(encerrada)) return false;
  const faltam = db
    .prepare("SELECT COUNT(*) n FROM processo_entregaveis x JOIN processo_etapas e ON e.id = x.etapa_id WHERE x.processo_id = ? AND x.obrigatorio = 1 AND x.status = 'pendente' AND e.status != 'pulada'")
    .get(p.id).n;
  if (faltam) return false;
  db.prepare("UPDATE processos SET status = 'concluido', concluido_em = ?, atualizado_em = ? WHERE id = ?").run(agoraIso(), agoraIso(), p.id);
  evento(p, 'processo.concluido', 'concluído: todas as etapas feitas', {}, autor);
  return true;
}

// ── ações da etapa ────────────────────────────────────────────────────────
// Outros módulos podem impedir a conclusão de uma etapa (ex.: compra que ainda não chegou).
// Cada verificador recebe { processo, etapa } e devolve a mensagem do impedimento ou nada.
const verificadoresDeConclusao = [];
export function antesDeConcluirEtapa(fn) {
  verificadoresDeConclusao.push(fn);
}

export function acaoNaEtapa(processoId, etapaId, { acao, motivo = '', tipo = '' } = {}, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const e = lerEtapa(p.id, etapaId);
  const m = texto(motivo, 1000);
  const hoje = localDate();
  if (p.status === 'pausado' && acao !== 'pular') throw erro(409, 'Processo pausado: retome antes de mexer nas etapas.');

  if (acao === 'iniciar') {
    if (e.status !== 'nao_iniciada') throw erro(409, 'Só uma etapa não iniciada pode começar.');
    db.prepare("UPDATE processo_etapas SET status = 'andamento', iniciada_em = ? WHERE id = ?").run(agoraIso(), e.id);
    if (p.status === 'planejado') db.prepare("UPDATE processos SET status = 'execucao' WHERE id = ?").run(p.id);
    evento(p, 'etapa.iniciada', `"${e.nome}" começou`, {}, autor);
  } else if (acao === 'concluir') {
    if (!['nao_iniciada', 'andamento'].includes(e.status)) throw erro(409, e.status === 'bloqueada' ? 'Etapa bloqueada: desbloqueie antes de concluir.' : 'Essa etapa já foi encerrada.');
    const faltam = db.prepare("SELECT nome FROM processo_entregaveis WHERE etapa_id = ? AND obrigatorio = 1 AND status = 'pendente'").all(e.id);
    if (faltam.length) throw erro(409, `Falta entregar: ${faltam.map((x) => x.nome).join(', ')}.`);
    // Entrega com o cliente para aprovar: só conta depois da resposta dele (ou da equipe registrar).
    const comCliente = db.prepare("SELECT nome FROM processo_entregaveis WHERE etapa_id = ? AND aprovacao = 'aguardando'").all(e.id);
    if (comCliente.length) throw erro(409, `Esperando a aprovação do cliente: ${comCliente.map((x) => x.nome).join(', ')}.`);
    for (const verificar of verificadoresDeConclusao) {
      const impedimento = verificar({ processo: p, etapa: e });
      if (impedimento) throw erro(409, impedimento);
    }
    db.prepare("UPDATE processo_etapas SET status = 'concluida', data_realizada = ?, concluida_em = ?, iniciada_em = COALESCE(iniciada_em, ?) WHERE id = ?").run(hoje, agoraIso(), agoraIso(), e.id);
    if (p.status === 'planejado') db.prepare("UPDATE processos SET status = 'execucao' WHERE id = ?").run(p.id);
    recalcular(p.id);
    const noPrazo = !e.data_prevista || hoje <= e.data_prevista;
    evento(p, 'etapa.concluida', `"${e.nome}" concluída ${noPrazo ? 'no prazo' : `com ${diasEntre(e.data_prevista, hoje)} dia(s) de atraso`}`, { depois: { etapaId: e.id, etapa: e.nome, realizada: hoje, prevista: e.data_prevista, planejada: e.data_planejada } }, autor);
    concluirSePronto(lerProcessoBruto(p.id), autor);
  } else if (acao === 'bloquear') {
    if (!['nao_iniciada', 'andamento'].includes(e.status)) throw erro(409, 'Só uma etapa aberta pode ser bloqueada.');
    if (!TIPOS_DE_BLOQUEIO[tipo]) throw erro(400, 'Diga quem está travando: cliente, fornecedor, equipe, pagamento ou outro.');
    if (tipo === 'dependencia' && autor.origem !== 'sistema') throw erro(400, 'Para esperar outro processo, crie a dependência na etapa: ela trava e destrava sozinha.');
    if (!m) throw erro(400, 'Diga o que está travando.');
    db.prepare("UPDATE processo_etapas SET status = 'bloqueada', status_antes_bloqueio = ?, bloqueio_tipo = ?, bloqueio_motivo = ?, bloqueado_em = ? WHERE id = ?").run(e.status, tipo, m, agoraIso(), e.id);
    evento(p, 'etapa.bloqueada', `"${e.nome}" travada por ${TIPOS_DE_BLOQUEIO[tipo].toLowerCase()}`, { motivo: m, depois: { etapaId: e.id, etapa: e.nome, tipo } }, autor);
  } else if (acao === 'desbloquear') {
    if (e.status !== 'bloqueada') throw erro(409, 'Essa etapa não está bloqueada.');
    // Trava de dependência é automática: destrava sozinha quando o outro processo fica pronto (R-PRO-22).
    if (e.bloqueio_tipo === 'dependencia' && autor.origem !== 'sistema') throw erro(409, `Esta etapa espera outro processo (${e.bloqueio_motivo}). Ela destrava sozinha quando ele ficar pronto, ou remova a dependência.`);
    const uteis = Boolean(p.dias_uteis);
    const dias = diasEntre(localDate(e.bloqueado_em), hoje, uteis);
    // Espera do cliente não é atraso da equipe: a etapa ganha os dias parados.
    const doCliente = e.bloqueio_tipo === 'cliente';
    db.prepare(
      "UPDATE processo_etapas SET status = ?, bloqueio_tipo = '', bloqueio_motivo = '', bloqueado_em = NULL, status_antes_bloqueio = NULL, extensao_dias = extensao_dias + ?, espera_cliente_dias = espera_cliente_dias + ? WHERE id = ?"
    ).run(e.status_antes_bloqueio || 'andamento', doCliente ? dias : 0, doCliente ? dias : 0, e.id);
    recalcular(p.id);
    evento(
      p,
      'etapa.desbloqueada',
      `"${e.nome}" destravada depois de ${dias} dia(s)${doCliente && dias ? ' esperando o cliente (prazo da equipe estendido)' : ''}`,
      { motivo: e.bloqueio_motivo, depois: { dias, tipo: e.bloqueio_tipo } },
      autor
    );
  } else if (acao === 'pular') {
    if (encerrada(e)) throw erro(409, 'Essa etapa já foi encerrada.');
    if (!m) throw erro(400, 'Diga por que a etapa vai ser pulada.');
    db.prepare("UPDATE processo_etapas SET status = 'pulada', pular_motivo = ? WHERE id = ?").run(m, e.id);
    recalcular(p.id);
    evento(p, 'etapa.pulada', `"${e.nome}" tirada do cronograma`, { motivo: m, depois: { etapaId: e.id, etapa: e.nome } }, autor);
    concluirSePronto(lerProcessoBruto(p.id), autor);
  } else {
    throw erro(400, 'Ação desconhecida.');
  }
  return lerProcesso(p.id);
}

// ── prazos ────────────────────────────────────────────────────────────────
/**
 * Muda a prevista ou a prometida de uma etapa. Com `simular`, só devolve o
 * impacto (as etapas cujas previstas mudariam). Motivo é obrigatório.
 */
export function mudarPrazo(processoId, etapaId, { campo, data, motivo = '', simular: soSimular = false } = {}, autor = {}, { podePrometido = false } = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const e = lerEtapa(p.id, etapaId);
  if (encerrada(e)) throw erro(409, 'Etapa encerrada: o prazo dela não muda mais.');
  const m = texto(motivo, 1000);
  if (campo === 'prevista') {
    if (!dataValida(data)) throw erro(400, 'Data inválida (AAAA-MM-DD).');
    if (data < (e.data_inicio_prevista || p.inicio)) throw erro(400, `A etapa só começa em ${dataBr(e.data_inicio_prevista || p.inicio)}: a nova data não pode ser antes disso.`);
    const impacto = simular(p.id, (lista) => lista.map((x) => (x.id === e.id ? { ...x, prevista_fixada: data } : x)));
    const estouro = impacto.filter((x) => x.comprometida && x.para > x.comprometida);
    if (soSimular) return { impacto, estouraPromessa: estouro };
    if (!m) throw erro(400, 'Diga o motivo da mudança de prazo.');
    db.prepare('UPDATE processo_etapas SET prevista_fixada = ? WHERE id = ?').run(data, e.id);
    recalcular(p.id);
    evento(
      p,
      'prazo.previsto',
      `previsão de "${e.nome}": ${dataBr(e.data_prevista)} → ${dataBr(data)}${impacto.length > 1 ? ` (mexe em ${impacto.length - 1} etapa(s) seguinte(s))` : ''}`,
      { motivo: m, antes: { prevista: e.data_prevista }, depois: { prevista: data, impacto } },
      autor
    );
    return { ok: true, impacto, estouraPromessa: estouro, processo: lerProcesso(p.id) };
  }
  if (campo === 'comprometida') {
    if (data && !dataValida(data)) throw erro(400, 'Data inválida (AAAA-MM-DD).');
    if (soSimular) return { impacto: [], estouraPromessa: data && e.data_prevista > data ? [{ etapaId: e.id, nome: e.nome, para: e.data_prevista, comprometida: data }] : [] };
    if (!podePrometido) throw erro(403, 'A data prometida ao cliente só muda com a permissão "mudar prazo prometido".');
    if (!m) throw erro(400, 'Diga o motivo: o cliente vai ser avisado da nova data.');
    db.prepare('UPDATE processo_etapas SET data_comprometida = ? WHERE id = ?').run(data || null, e.id);
    evento(p, 'prazo.prometido', `prometido ao cliente em "${e.nome}": ${dataBr(e.data_comprometida) || 'sem data'} → ${dataBr(data) || 'sem data'}`, { motivo: m, antes: { comprometida: e.data_comprometida }, depois: { comprometida: data || null } }, autor);
    return { ok: true, impacto: [], processo: lerProcesso(p.id) };
  }
  throw erro(400, 'Campo de prazo inválido.');
}

// ── editar o cronograma deste cliente ─────────────────────────────────────
export function adicionarEtapa(processoId, corpo = {}, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const [e] = limparEtapasDoModelo([{ ...corpo, paralela: corpo.paralela }]);
  const etapas = etapasBrutas(p.id);
  if (etapas.length >= MAX_ETAPAS) throw erro(400, `No máximo ${MAX_ETAPAS} etapas.`);
  // Entra depois da etapa indicada (ou no fim).
  const depois = corpo.depois_de ? etapas.findIndex((x) => x.id === corpo.depois_de) : etapas.length - 1;
  if (corpo.depois_de && depois < 0) throw erro(400, 'Etapa de referência não encontrada.');
  if (depois >= 0 && etapas.slice(depois + 1).some((x) => x.status === 'concluida')) throw erro(409, 'Não dá para pôr uma etapa antes de uma que já foi concluída.');
  const ordem = depois + 1;
  db.prepare('UPDATE processo_etapas SET ordem = ordem + 1 WHERE processo_id = ? AND ordem >= ?').run(p.id, ordem);
  const responsavelNome = e.responsavel_id ? nomeDaPessoa(e.responsavel_id) : '';
  const id = inserirEtapa(p.id, ordem, { ...e, paralela: e.paralela || (Boolean(corpo.paralela) && ordem > 0), responsavel_nome: responsavelNome });
  recalcular(p.id);
  if (p.status === 'concluido') db.prepare("UPDATE processos SET status = 'execucao' WHERE id = ?").run(p.id);
  const nova = lerEtapa(p.id, id);
  evento(p, 'etapa.adicionada', `etapa "${e.nome}" entrou no cronograma (${e.duracao_dias} dia(s), até ${dataBr(nova.data_prevista)})`, { motivo: texto(corpo.motivo, 1000) }, autor);
  return lerProcesso(p.id);
}

export function editarEtapa(processoId, etapaId, corpo = {}, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const e = lerEtapa(p.id, etapaId);
  const mudou = {};
  if (corpo.nome !== undefined) {
    const n = texto(corpo.nome, 120);
    if (!n) throw erro(400, 'O nome não pode ficar vazio.');
    if (n !== e.nome) mudou.nome = n;
  }
  if (corpo.duracao_dias !== undefined) {
    if (encerrada(e)) throw erro(409, 'Etapa encerrada: a duração não muda mais.');
    const d = Number(corpo.duracao_dias);
    if (!Number.isInteger(d) || d < 0 || d > MAX_DURACAO) throw erro(400, `Duração de 0 a ${MAX_DURACAO} dias.`);
    if (d !== e.duracao_dias) mudou.duracao_dias = d;
  }
  if (corpo.paralela !== undefined) {
    const v = corpo.paralela ? 1 : 0;
    if (v && e.ordem === Math.min(...etapasBrutas(p.id).map((x) => x.ordem))) throw erro(400, 'A primeira etapa não pode ser paralela.');
    if (v !== e.paralela) mudou.paralela = v;
  }
  if (corpo.responsavel_id !== undefined) {
    const rid = corpo.responsavel_id ? String(corpo.responsavel_id) : null;
    if (rid !== e.responsavel_id) {
      mudou.responsavel_id = rid;
      mudou.responsavel_nome = rid ? nomeDaPessoa(rid) : '';
    }
  }
  const campos = Object.keys(mudou);
  if (!campos.length) return lerProcesso(p.id);
  // Mudar a duração solta a data fixada à mão (a nova duração passa a valer).
  if (mudou.duracao_dias !== undefined) mudou.prevista_fixada = null;
  const cs = Object.keys(mudou);
  db.prepare(`UPDATE processo_etapas SET ${cs.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cs.map((c) => mudou[c]), e.id);
  recalcular(p.id);
  const partes = [];
  if (mudou.nome) partes.push(`nome "${e.nome}" → "${mudou.nome}"`);
  if (mudou.duracao_dias !== undefined) partes.push(`duração ${e.duracao_dias} → ${mudou.duracao_dias} dia(s)`);
  if (mudou.paralela !== undefined) partes.push(mudou.paralela ? 'passou a correr em paralelo' : 'voltou a ser em sequência');
  if (mudou.responsavel_id !== undefined) partes.push(`responsável: ${mudou.responsavel_nome || 'ninguém'}`);
  evento(p, 'etapa.editada', `"${mudou.nome || e.nome}": ${partes.join('; ')}`, { motivo: texto(corpo.motivo, 1000), antes: Object.fromEntries(campos.map((c) => [c, e[c]])), depois: Object.fromEntries(campos.map((c) => [c, mudou[c]])) }, autor);
  return lerProcesso(p.id);
}

export function reordenarEtapas(processoId, ordem = [], autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const etapas = etapasBrutas(p.id);
  if (!Array.isArray(ordem) || ordem.length !== etapas.length || new Set(ordem).size !== etapas.length || ordem.some((id) => !etapas.find((e) => e.id === id))) {
    throw erro(400, 'Envie todas as etapas na nova ordem.');
  }
  // As concluídas ficam onde estão (o passado não muda).
  const concluidasAntes = etapas.filter((e) => e.status === 'concluida').map((e) => e.id);
  if (concluidasAntes.some((id) => ordem.indexOf(id) !== etapas.findIndex((e) => e.id === id))) throw erro(409, 'Etapas concluídas não mudam de lugar.');
  const up = db.prepare('UPDATE processo_etapas SET ordem = ? WHERE id = ?');
  ordem.forEach((id, n) => up.run(n, id));
  // A primeira não pode ser paralela.
  db.prepare('UPDATE processo_etapas SET paralela = 0 WHERE id = ?').run(ordem[0]);
  recalcular(p.id);
  evento(p, 'etapas.reordenadas', 'ordem das etapas mudou', { antes: etapas.map((e) => e.nome), depois: ordem.map((id) => etapas.find((e) => e.id === id).nome) }, autor);
  return lerProcesso(p.id);
}

export function marcarEntregavel(processoId, entregavelId, { entregue = true, evidencia = '' } = {}, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const x = db.prepare('SELECT * FROM processo_entregaveis WHERE id = ? AND processo_id = ?').get(String(entregavelId || ''), p.id);
  if (!x) throw erro(404, 'Entregável não encontrado.');
  const e = lerEtapa(p.id, x.etapa_id);
  if (encerrada(e)) throw erro(409, 'Etapa encerrada: os entregáveis dela não mudam mais.');
  if (x.aprovacao === 'aguardando') throw erro(409, 'Este entregável está com o cliente para aprovar. Registre a resposta dele antes.');
  if (entregue) {
    db.prepare("UPDATE processo_entregaveis SET status = 'entregue', evidencia = ?, entregue_em = ?, entregue_por = ? WHERE id = ?").run(texto(evidencia, 1000), agoraIso(), autor.autorNome || '', x.id);
    evento(p, 'entregavel.entregue', `"${x.nome}" entregue (etapa "${e.nome}")`, { depois: { evidencia: texto(evidencia, 1000) } }, autor);
  } else {
    db.prepare("UPDATE processo_entregaveis SET status = 'pendente', evidencia = '', entregue_em = NULL, entregue_por = '', aprovacao = CASE WHEN aprovacao = 'aprovado' THEN '' ELSE aprovacao END WHERE id = ?").run(x.id);
    evento(p, 'entregavel.reaberto', `"${x.nome}" voltou a pendente`, {}, autor);
  }
  return lerProcesso(p.id);
}

export function adicionarEntregavel(processoId, etapaId, { nome = '', obrigatorio = true } = {}, autor = {}) {
  const p = lerProcessoBruto(processoId);
  exigirAberto(p);
  const e = lerEtapa(p.id, etapaId);
  if (encerrada(e)) throw erro(409, 'Etapa encerrada.');
  const n = texto(nome, 160);
  if (!n) throw erro(400, 'Dê um nome ao entregável.');
  db.prepare('INSERT INTO processo_entregaveis (id, processo_id, etapa_id, nome, obrigatorio) VALUES (?, ?, ?, ?, ?)').run(uid('ent'), p.id, e.id, n, obrigatorio ? 1 : 0);
  evento(p, 'entregavel.adicionado', `entregável "${n}" em "${e.nome}"`, {}, autor);
  return lerProcesso(p.id);
}

// ── cabine do cliente ─────────────────────────────────────────────────────
/**
 * Onde o cliente está: as etapas de venda da unidade e, depois delas, a execução.
 * Com processo aberto, a venda já aconteceu (mesmo que o cartão no funil tenha ficado para trás).
 */
function jornadaDoCliente(c, processos) {
  // As etapas do funil em que este cliente anda (cada cliente pode ter o dele).
  const etapas = etapasDoCliente(c).map((s) => ({ id: s.id, nome: s.label }));
  const todos = processos || listarProcessos({ clienteId: c.id });
  const abertos = todos.filter((p) => !['concluido', 'cancelado'].includes(p.status));
  const concluidos = todos.filter((p) => p.status === 'concluido');
  if (!abertos.length && !concluidos.length) return { etapa: c.stage, etapas };
  const comExecucao = [...etapas, { id: 'execucao', nome: 'Execução' }, { id: 'entregue', nome: 'Entregue' }];
  return { etapa: abertos.length ? 'execucao' : 'entregue', etapas: comExecucao };
}

export function cabineDoCliente(clienteId, perm) {
  const c = db.prepare('SELECT id, name, phone, stage, funil_id, deal_value, created_at FROM contacts WHERE id = ?').get(String(clienteId || ''));
  if (!c) throw erro(404, 'Cliente não encontrado.');
  const verProcessos = !perm || pode(perm, 'processos', 'ver');
  const verDinheiro = !perm || pode(perm, 'contratos', 'ver') || pode(perm, 'financeiro', 'ver');
  const processos = verProcessos ? listarProcessos({ clienteId: c.id }) : null;
  const abertos = (processos || []).filter((p) => !['concluido', 'cancelado'].includes(p.status));
  let dinheiro = null;
  if (verDinheiro) {
    const parcelas = db
      .prepare("SELECT e.amount_cents, e.paid_cents, e.due_date, e.status FROM fin_entries e JOIN fin_contracts k ON k.id = e.contract_id WHERE k.contact_id = ? AND k.kind = 'client' AND e.status != 'canceled'")
      .all(c.id);
    const contratado = db.prepare("SELECT COALESCE(SUM(total_cents),0) s FROM fin_contracts WHERE contact_id = ? AND kind = 'client' AND status != 'canceled'").get(c.id).s;
    const aReceber = parcelas.reduce((s, e) => s + Math.max(0, Number(e.amount_cents) - Number(e.paid_cents)), 0);
    const vencido = parcelas.filter((e) => e.status !== 'paid' && e.due_date < localDate()).reduce((s, e) => s + Math.max(0, Number(e.amount_cents) - Number(e.paid_cents)), 0);
    dinheiro = { contratadoCents: Number(contratado || 0), recebidoCents: parcelas.reduce((s, e) => s + Number(e.paid_cents || 0), 0), aReceberCents: aReceber, vencidoCents: vencido };
  }
  const reunioes = db
    .prepare("SELECT id, title, scheduled_at FROM meetings WHERE contact_id = ? AND scheduled_at >= ? AND status NOT IN ('canceled','cancelled','cancelada') ORDER BY scheduled_at LIMIT 5")
    .all(c.id, new Date().toISOString())
    .map((r) => ({ ...r }));
  const travas = abertos.flatMap((p) => p.travas).sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
  const atrasos = abertos.flatMap((p) => p.atrasadas.map((a) => ({ ...a, processoId: p.id, processo: `${p.numero} · ${p.titulo}` })));
  const ordemSaude = { atrasado: 0, em_risco: 1, pausado: 2, em_dia: 3 };
  const saudeGeral = abertos.length ? abertos.map((p) => p.saude).sort((a, b) => (ordemSaude[a] ?? 9) - (ordemSaude[b] ?? 9))[0] : null;
  return {
    cliente: { ...c },
    jornada: jornadaDoCliente(c, processos),
    funil: (() => {
      try {
        const f = lerFunil(c.funil_id);
        return { id: f.id, nome: f.nome };
      } catch {
        return { id: 'principal', nome: 'Principal' };
      }
    })(),
    saude: saudeGeral,
    // O que trava primeiro: o mais antigo travado; se nada trava, o atraso maior.
    travado: travas[0] || (atrasos.sort((a, b) => b.dias - a.dias)[0] ? { ...atrasos[0], tipo: 'atraso', tipoNome: 'Atrasada', etapa: atrasos[0].nome, motivo: `prevista para ${dataBr(atrasos[0].prevista)}` } : null),
    travas,
    falta: verProcessos
      ? {
          etapas: abertos.reduce((s, p) => s + p.falta.etapas, 0),
          entregaveis: abertos.reduce((s, p) => s + p.falta.entregaveis, 0),
          reunioes: reunioes.length,
          aReceberCents: dinheiro?.aReceberCents ?? null,
        }
      : null,
    processos,
    dinheiro,
    reunioes,
  };
}

// ── rotas ─────────────────────────────────────────────────────────────────
function responder(res, fn, status = 200) {
  try {
    res.status(status).json(fn());
  } catch (e) {
    res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Erro ao processar.' });
    if (!e.statusCode) console.error('[processos]', e);
  }
}
export function emTransacao(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  }
}
/**
 * O cronograma deste cliente deu certo: vira um modelo novo, ou leva as mudanças para o modelo de onde veio
 * (versão nova; processos abertos de outros clientes não mudam). Entram as etapas que não foram tiradas.
 */
export function salvarComoModelo(processoId, { modo = 'novo', nome = '' } = {}, autor = {}) {
  const p = lerProcessoBruto(processoId);
  const etapas = etapasBrutas(p.id)
    .filter((e) => e.status !== 'pulada')
    .map((e, i) => ({
      nome: e.nome,
      // Só a duração combinada: espera do cliente e pausa não são tempo de trabalho.
      duracao_dias: Number(e.duracao_dias || 0),
      paralela: i > 0 && Boolean(e.paralela),
      responsavel_id: e.responsavel_id || null,
      entregaveis: db.prepare('SELECT nome, obrigatorio FROM processo_entregaveis WHERE etapa_id = ? ORDER BY rowid').all(e.id).map((x) => ({ nome: x.nome, obrigatorio: Boolean(x.obrigatorio) })),
    }));
  if (!etapas.length) throw erro(400, 'O processo não tem etapas para virar modelo.');
  let modelo;
  if (modo === 'atualizar') {
    if (!p.modelo_id) throw erro(400, 'Este processo não veio de um modelo: salve como modelo novo.');
    const atual = lerModelo(p.modelo_id);
    modelo = salvarModelo(p.modelo_id, { nome: atual.nome, etapas });
    db.prepare('UPDATE processos SET modelo_versao = ? WHERE id = ?').run(modelo.versao, p.id);
  } else {
    modelo = salvarModelo(null, { nome: texto(nome, 120) || `${p.titulo} (de ${p.numero})`, dias_uteis: Boolean(p.dias_uteis), etapas });
  }
  evento(p, 'processo.virou_modelo', modo === 'atualizar' ? `mudanças levadas para o modelo "${modelo.nome}" (versão ${modelo.versao})` : `virou o modelo "${modelo.nome}"`, {}, autor);
  return modelo;
}

export function podeMudarPrometido(req) {
  if (req.authType === 'bearer') return true;
  if (ehDono(req.authUser)) return true;
  return temEspecial(req.permissoes || permissoesNaUnidade(req.authUser?.id, req.unidadeId), 'mudar_prazo_prometido');
}

export function registerProcessosRoutes(app) {
  app.get('/api/processos/equipe', (_req, res) => responder(res, () => ({ pessoas: equipeDeProcessos() })));
  app.get('/api/processos/modelos', (req, res) => responder(res, () => ({ modelos: listarModelos({ incluirArquivados: req.query.arquivados === '1' }) })));
  app.post('/api/processos/modelos', (req, res) => responder(res, () => emTransacao(() => salvarModelo(null, req.body || {})), 201));
  app.get('/api/processos/modelos/:id', (req, res) => responder(res, () => lerModelo(req.params.id)));
  app.put('/api/processos/modelos/:id', (req, res) => responder(res, () => emTransacao(() => salvarModelo(req.params.id, req.body || {}))));

  app.get('/api/processos', (req, res) =>
    responder(res, () => ({ processos: listarProcessos({ clienteId: req.query.cliente ? String(req.query.cliente) : null, status: req.query.status ? String(req.query.status) : null }) }))
  );
  app.post('/api/processos', (req, res) => {
    const b = req.body || {};
    responder(
      res,
      () =>
        lerProcesso(
          emTransacao(() =>
            criarProcesso(
              { clienteId: b.cliente_id, modeloId: b.modelo_id || null, titulo: b.titulo, inicio: b.inicio || null, contratoId: b.contrato_id || null, responsavelId: b.responsavel_id || null, prometido: b.prometido || null, diasUteis: b.dias_uteis },
              autorDaRequisicao(req)
            )
          )
        ),
      201
    );
  });
  app.get('/api/processos/:id', (req, res) => responder(res, () => lerProcesso(req.params.id)));
  app.post('/api/processos/:id/acao', (req, res) => responder(res, () => emTransacao(() => acaoNoProcesso(req.params.id, req.body || {}, autorDaRequisicao(req)))));
  app.post('/api/processos/:id/etapas', (req, res) => responder(res, () => emTransacao(() => adicionarEtapa(req.params.id, req.body || {}, autorDaRequisicao(req)))));
  app.patch('/api/processos/:id/etapas/:etapaId', (req, res) => responder(res, () => emTransacao(() => editarEtapa(req.params.id, req.params.etapaId, req.body || {}, autorDaRequisicao(req)))));
  app.post('/api/processos/:id/etapas/:etapaId/acao', (req, res) => responder(res, () => emTransacao(() => acaoNaEtapa(req.params.id, req.params.etapaId, req.body || {}, autorDaRequisicao(req)))));
  app.post('/api/processos/:id/etapas/:etapaId/prazo', (req, res) =>
    responder(res, () => emTransacao(() => mudarPrazo(req.params.id, req.params.etapaId, req.body || {}, autorDaRequisicao(req), { podePrometido: podeMudarPrometido(req) })))
  );
  app.post('/api/processos/:id/etapas/:etapaId/entregaveis', (req, res) => responder(res, () => emTransacao(() => adicionarEntregavel(req.params.id, req.params.etapaId, req.body || {}, autorDaRequisicao(req)))));
  app.post('/api/processos/:id/salvar-como-modelo', (req, res) => {
    // Criar ou mudar modelo pede "criar" em Processos (a rota em si é de edição do processo).
    const perm = req.authType === 'session' && !ehDono(req.authUser) ? req.permissoes || permissoesNaUnidade(req.authUser?.id, req.unidadeId) : null;
    if (perm && !pode(perm, 'processos', 'criar')) return res.status(403).json({ error: 'Seu cargo não cria nem muda modelos.', code: 'SEM_PERMISSAO' });
    responder(res, () => emTransacao(() => salvarComoModelo(req.params.id, { modo: req.body?.modo, nome: req.body?.nome }, autorDaRequisicao(req))));
  });
  app.post('/api/processos/:id/reordenar', (req, res) => responder(res, () => emTransacao(() => reordenarEtapas(req.params.id, req.body?.ordem, autorDaRequisicao(req)))));
  app.post('/api/processos/:id/entregaveis/:entId', (req, res) => responder(res, () => emTransacao(() => marcarEntregavel(req.params.id, req.params.entId, req.body || {}, autorDaRequisicao(req)))));

  // A cabine mora em Clientes: quem vê o cliente vê a cabine; processos e dinheiro só se o cargo deixar.
  app.get('/api/contacts/:id/cabine', (req, res) => responder(res, () => cabineDoCliente(req.params.id, req.authType === 'session' && !ehDono(req.authUser) ? req.permissoes : null)));
}
