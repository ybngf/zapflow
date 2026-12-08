// Dependência entre processos (V2, R-PRO-22): uma etapa pode esperar outro processo, inclusive de
// outro cliente (ex.: "Instalar no cliente B" espera "Fabricar o lote" do pedido A).
//
// - A dependência aponta para um processo inteiro (fica pronta quando ele conclui) ou para uma etapa
//   dele (pronta quando a etapa conclui ou é pulada).
// - Quando a etapa chega a vez (é a primeira aberta, ou já está em andamento) e a dependência não está
//   pronta, ela trava sozinha com o tipo "Outro processo", mostrando QUAL dependência.
// - Ficou pronta: destrava sozinha. O processo esperado foi cancelado: a dependência cai, com o
//   motivo no histórico, e a etapa destrava.
// - Ninguém destrava à mão (ia travar de novo): remove a dependência, com motivo.
// - Ciclo (A espera B que espera A) é recusado.
import { db, uid, naUnidade, unidadeAtualId, aoAbrirUnidade } from './db.mjs';
import { aoRegistrarEvento, registrarEvento, autorDaRequisicao } from './rastro.mjs';
import { acaoNaEtapa, antesDeConcluirEtapa } from './processos.mjs';

aoAbrirUnidade(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS processo_dependencias (
      id TEXT PRIMARY KEY,
      processo_id TEXT NOT NULL,
      etapa_id TEXT NOT NULL,
      depende_processo_id TEXT NOT NULL,
      depende_etapa_id TEXT,
      status TEXT NOT NULL DEFAULT 'ativa',
      resolvida_em TEXT,
      removida_motivo TEXT NOT NULL DEFAULT '',
      criado_por TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dep_etapa ON processo_dependencias (etapa_id, status);
    CREATE INDEX IF NOT EXISTS idx_dep_alvo ON processo_dependencias (depende_processo_id, status);
  `);
});

const SISTEMA = { autorId: null, autorNome: 'Sistema', origem: 'sistema' };
const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const ABERTAS = ['nao_iniciada', 'andamento', 'bloqueada'];

function descreverAlvo(d) {
  const p = db.prepare('SELECT p.id, p.numero, p.titulo, p.status, c.name cliente FROM processos p LEFT JOIN contacts c ON c.id = p.cliente_id WHERE p.id = ?').get(d.depende_processo_id);
  const e = d.depende_etapa_id ? db.prepare('SELECT id, nome, status, data_prevista FROM processo_etapas WHERE id = ?').get(d.depende_etapa_id) : null;
  return { processo: p ? { ...p } : null, etapa: e ? { ...e } : null };
}

/** Pronta? 'pronta' | 'pendente' | 'caiu' (o processo esperado foi cancelado ou sumiu). */
function situacao(d) {
  const { processo, etapa } = descreverAlvo(d);
  if (!processo || processo.status === 'cancelado') return 'caiu';
  if (d.depende_etapa_id) {
    if (!etapa) return 'caiu';
    return ['concluida', 'pulada'].includes(etapa.status) ? 'pronta' : 'pendente';
  }
  return processo.status === 'concluido' ? 'pronta' : 'pendente';
}

function textoDoAlvo(d) {
  const { processo, etapa } = descreverAlvo(d);
  if (!processo) return 'processo removido';
  return `${processo.numero}${etapa ? ` › ${etapa.nome}` : ''} (${processo.cliente || 'sem cliente'})`;
}

/** A etapa já chegou a vez? Em andamento/bloqueada, ou é a primeira aberta do processo. */
function chegouAVez(etapa) {
  if (etapa.status !== 'nao_iniciada') return true;
  const primeira = db.prepare(`SELECT id FROM processo_etapas WHERE processo_id = ? AND status IN ('nao_iniciada','andamento','bloqueada') ORDER BY ordem LIMIT 1`).get(etapa.processo_id);
  return primeira?.id === etapa.id;
}

/** Acerta as travas de dependência da unidade atual (idempotente). */
export function sincronizarDependencias() {
  const ativas = db.prepare("SELECT * FROM processo_dependencias WHERE status = 'ativa'").all();
  const porEtapa = new Map();
  let mudou = 0;
  for (const d of ativas) {
    const s = situacao(d);
    if (s === 'caiu') {
      db.prepare("UPDATE processo_dependencias SET status = 'removida', removida_motivo = ?, resolvida_em = ? WHERE id = ?").run('o processo esperado foi cancelado', new Date().toISOString(), d.id);
      const p = db.prepare('SELECT cliente_id FROM processos WHERE id = ?').get(d.processo_id);
      registrarEvento({ clienteId: p?.cliente_id, entidade: { tipo: 'processo', id: d.processo_id }, tipo: 'dependencia.caiu', resumo: `Dependência de ${textoDoAlvo(d)} caiu: o processo esperado foi cancelado`, autor: SISTEMA });
      mudou += 1;
      continue;
    }
    if (s === 'pronta' && !d.resolvida_em) db.prepare('UPDATE processo_dependencias SET resolvida_em = ? WHERE id = ?').run(new Date().toISOString(), d.id);
    const lista = porEtapa.get(d.etapa_id) || [];
    lista.push({ d, s });
    porEtapa.set(d.etapa_id, lista);
  }
  // Etapas travadas por dependência que não têm mais nenhuma pendente.
  for (const e of db.prepare("SELECT * FROM processo_etapas WHERE status = 'bloqueada' AND bloqueio_tipo = 'dependencia'").all()) {
    if ((porEtapa.get(e.id) || []).some((x) => x.s === 'pendente')) continue;
    try {
      acaoNaEtapa(e.processo_id, e.id, { acao: 'desbloquear' }, SISTEMA);
      mudou += 1;
    } catch {}
  }
  for (const [etapaId, lista] of porEtapa) {
    const pend = lista.filter((x) => x.s === 'pendente');
    if (!pend.length) continue;
    const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(etapaId);
    if (!e || !['nao_iniciada', 'andamento'].includes(e.status)) continue; // já bloqueada (por isto ou outra coisa) ou encerrada
    const p = db.prepare('SELECT status FROM processos WHERE id = ?').get(e.processo_id);
    if (!p || !['planejado', 'execucao'].includes(p.status)) continue;
    if (!chegouAVez(e)) continue;
    try {
      acaoNaEtapa(e.processo_id, e.id, { acao: 'bloquear', tipo: 'dependencia', motivo: `Espera ${pend.map((x) => textoDoAlvo(x.d)).join(' e ')}` }, SISTEMA);
      mudou += 1;
    } catch {}
  }
  return mudou;
}

function processosQueEsperam(processoId) {
  return db.prepare("SELECT DISTINCT processo_id FROM processo_dependencias WHERE depende_processo_id = ? AND status = 'ativa'").all(processoId).map((r) => r.processo_id);
}

/** Criar a dependência deixaria um ciclo? (o alvo, direta ou indiretamente, espera o processo da etapa) */
function criaCiclo(processoId, alvoId) {
  if (processoId === alvoId) return true;
  const vistos = new Set();
  const fila = [processoId];
  while (fila.length) {
    const atual = fila.shift();
    if (vistos.has(atual)) continue;
    vistos.add(atual);
    for (const q of processosQueEsperam(atual)) {
      if (q === alvoId) return true;
      fila.push(q);
    }
    if (vistos.size > 500) break;
  }
  return false;
}

export function criarDependencia(processoId, etapaId, { depende_processo_id, depende_etapa_id = null } = {}, autor = {}) {
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(String(processoId || ''));
  if (!p) throw erro(404, 'Processo não encontrado.');
  if (['concluido', 'cancelado'].includes(p.status)) throw erro(409, 'Processo encerrado.');
  const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ? AND processo_id = ?').get(String(etapaId || ''), p.id);
  if (!e) throw erro(404, 'Etapa não encontrada.');
  if (!ABERTAS.includes(e.status)) throw erro(409, 'Essa etapa já foi encerrada.');
  const alvo = db.prepare('SELECT * FROM processos WHERE id = ?').get(String(depende_processo_id || ''));
  if (!alvo) throw erro(400, 'Escolha o processo esperado.');
  if (alvo.id === p.id) throw erro(400, 'Para esperar uma etapa do mesmo processo, use a ordem das etapas.');
  if (alvo.status === 'cancelado') throw erro(409, 'Esse processo foi cancelado.');
  if (depende_etapa_id && !db.prepare('SELECT 1 FROM processo_etapas WHERE id = ? AND processo_id = ?').get(String(depende_etapa_id), alvo.id)) throw erro(400, 'Essa etapa não é do processo escolhido.');
  // O ciclo é procurado do lado do alvo: alguém na cadeia de quem espera P (inclusive o próprio P) é o alvo?
  if (criaCiclo(p.id, alvo.id)) throw erro(409, `Ciclo: ${alvo.numero} já espera (direta ou indiretamente) ${p.numero}.`);
  if (db.prepare("SELECT 1 FROM processo_dependencias WHERE etapa_id = ? AND depende_processo_id = ? AND COALESCE(depende_etapa_id, '') = ? AND status = 'ativa'").get(e.id, alvo.id, depende_etapa_id || '')) throw erro(409, 'Essa dependência já existe.');
  const id = uid('dep');
  db.prepare('INSERT INTO processo_dependencias (id, processo_id, etapa_id, depende_processo_id, depende_etapa_id, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, p.id, e.id, alvo.id, depende_etapa_id || null, autor.autorNome || '', new Date().toISOString());
  const d = db.prepare('SELECT * FROM processo_dependencias WHERE id = ?').get(id);
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo: 'dependencia.criada', resumo: `"${e.nome}" espera ${textoDoAlvo(d)}`, autor });
  sincronizarDependencias();
  return dependenciasDoProcesso(p.id);
}

export function removerDependencia(processoId, depId, { motivo = '' } = {}, autor = {}) {
  const d = db.prepare("SELECT * FROM processo_dependencias WHERE id = ? AND processo_id = ? AND status = 'ativa'").get(String(depId || ''), String(processoId || ''));
  if (!d) throw erro(404, 'Dependência não encontrada.');
  const m = String(motivo || '').trim();
  if (!m) throw erro(400, 'Diga o motivo (fica guardado).');
  db.prepare("UPDATE processo_dependencias SET status = 'removida', removida_motivo = ?, resolvida_em = ? WHERE id = ?").run(m.slice(0, 300), new Date().toISOString(), d.id);
  const p = db.prepare('SELECT cliente_id FROM processos WHERE id = ?').get(d.processo_id);
  registrarEvento({ clienteId: p?.cliente_id, entidade: { tipo: 'processo', id: d.processo_id }, tipo: 'dependencia.removida', resumo: `Não espera mais ${textoDoAlvo(d)}`, motivo: m, autor });
  sincronizarDependencias();
  return dependenciasDoProcesso(d.processo_id);
}

export function dependenciasDoProcesso(processoId) {
  const fmt = (d, lado) => {
    const { processo, etapa } = descreverAlvo(d);
    const dono = db.prepare('SELECT p.id, p.numero, p.titulo, c.name cliente FROM processos p LEFT JOIN contacts c ON c.id = p.cliente_id WHERE p.id = ?').get(d.processo_id);
    const etapaDona = db.prepare('SELECT nome FROM processo_etapas WHERE id = ?').get(d.etapa_id);
    return {
      id: d.id,
      etapaId: d.etapa_id,
      etapa: etapaDona?.nome || '',
      situacao: d.status === 'ativa' ? situacao(d) : 'removida',
      ...(lado === 'espera'
        ? { alvo: processo ? { id: processo.id, numero: processo.numero, titulo: processo.titulo, cliente: processo.cliente, status: processo.status } : null, alvoEtapa: etapa ? { id: etapa.id, nome: etapa.nome, status: etapa.status, prevista: etapa.data_prevista } : null }
        : { quem: dono ? { id: dono.id, numero: dono.numero, titulo: dono.titulo, cliente: dono.cliente } : null, alvoEtapa: etapa ? { id: etapa.id, nome: etapa.nome } : null }),
    };
  };
  return {
    espera: db.prepare("SELECT * FROM processo_dependencias WHERE processo_id = ? AND status = 'ativa' ORDER BY criado_em").all(processoId).map((d) => fmt(d, 'espera')),
    esperamPorEste: db.prepare("SELECT * FROM processo_dependencias WHERE depende_processo_id = ? AND status = 'ativa' ORDER BY criado_em").all(processoId).map((d) => fmt(d, 'esperam')),
  };
}

// Mudou algo que pode liberar (ou travar) alguém: acerta na hora.
const GATILHOS = new Set(['etapa.concluida', 'etapa.pulada', 'etapa.iniciada', 'processo.concluido', 'processo.cancelado', 'processo.retomado', 'processo.criado']);
let sincronizando = false;
aoRegistrarEvento((ev) => {
  if (!GATILHOS.has(ev.tipo) || sincronizando) return;
  const unidade = unidadeAtualId();
  setImmediate(() =>
    naUnidade(unidade, () => {
      sincronizando = true;
      try {
        sincronizarDependencias();
      } catch (e) {
        console.warn('[dependencias]', e.message);
      } finally {
        sincronizando = false;
      }
    })
  );
});

// Segurança extra: não conclui etapa com dependência pendente (caso tenha sido destravada por fora).
antesDeConcluirEtapa(({ etapa }) => {
  const pend = db.prepare("SELECT * FROM processo_dependencias WHERE etapa_id = ? AND status = 'ativa'").all(etapa.id).filter((d) => situacao(d) === 'pendente');
  return pend.length ? `Esta etapa espera ${pend.map(textoDoAlvo).join(' e ')}.` : null;
});

export function registerDependenciasRoutes(app) {
  const responder = (res, fn, status = 200) => {
    try {
      res.status(status).json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Falha nas dependências.' });
      if (!e.statusCode) console.error('[dependencias]', e);
    }
  };
  app.get('/api/processos/:id/dependencias', (req, res) => responder(res, () => (sincronizarDependencias(), dependenciasDoProcesso(req.params.id))));
  app.post('/api/processos/:id/etapas/:eid/dependencias', (req, res) => responder(res, () => criarDependencia(req.params.id, req.params.eid, req.body || {}, autorDaRequisicao(req)), 201));
  app.post('/api/processos/:id/dependencias/:did/remover', (req, res) => responder(res, () => removerDependencia(req.params.id, req.params.did, req.body || {}, autorDaRequisicao(req))));
}
