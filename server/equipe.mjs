// Operação da equipe (V2): o calendário da equipe e o mural de avisos.
//
// Os dois têm um escopo: a unidade, a empresa ou a rede inteira.
//   - Quem enxerga: unidade → quem entra nela; empresa → quem entra em alguma unidade dela;
//     rede → todo mundo. Convidado de um evento sempre enxerga o evento.
//   - Quem publica no mural e lança folga ou plantão: na unidade, quem gerencia a equipe dela;
//     na empresa, quem entra pela empresa e gerencia a equipe; na rede, o dono.
//   - Reunião e treinamento: qualquer pessoa marca na unidade em que está, convidando quem
//     trabalha nela. Na empresa e na rede, as mesmas regras do mural.
//
// Fica no banco da rede porque cruza unidades. Um convite vira aviso no sino de quem foi chamado
// (na unidade do evento), e o conflito de horário é mostrado antes de salvar.
import { naUnidade, uid } from './db.mjs';
import { ehDono, redeDb, unidadeDaRequisicao, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';
import { criarAviso } from './avisos.mjs';
import { feriadosNacionais } from './calendario.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_eventos (
    id TEXT PRIMARY KEY,
    escopo TEXT NOT NULL CHECK (escopo IN ('unidade', 'empresa', 'rede')),
    alvo_id TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL,
    titulo TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    local TEXT NOT NULL DEFAULT '',
    inicio TEXT NOT NULL,
    fim TEXT NOT NULL,
    dia_inteiro INTEGER NOT NULL DEFAULT 0,
    criado_por TEXT NOT NULL,
    criado_por_nome TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    cancelado_em TEXT,
    cancelado_motivo TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_rede_eventos_inicio ON rede_eventos(inicio);
  CREATE TABLE IF NOT EXISTS rede_evento_pessoas (
    evento_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    resposta TEXT NOT NULL DEFAULT 'pendente',
    respondido_em TEXT,
    PRIMARY KEY (evento_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS rede_mural (
    id TEXT PRIMARY KEY,
    escopo TEXT NOT NULL CHECK (escopo IN ('unidade', 'empresa', 'rede')),
    alvo_id TEXT NOT NULL DEFAULT '',
    titulo TEXT NOT NULL,
    texto TEXT NOT NULL DEFAULT '',
    fixado INTEGER NOT NULL DEFAULT 0,
    pede_ciencia INTEGER NOT NULL DEFAULT 0,
    autor_id TEXT NOT NULL,
    autor_nome TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    expira_em TEXT,
    arquivado_em TEXT
  );
  CREATE TABLE IF NOT EXISTS rede_mural_lidos (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    lido_em TEXT NOT NULL,
    ciente_em TEXT,
    PRIMARY KEY (post_id, user_id)
  );
`);

export const TIPOS_DE_EVENTO = {
  reuniao: { nome: 'Reunião', cor: '#2563eb' },
  treinamento: { nome: 'Treinamento', cor: '#7c3aed' },
  plantao: { nome: 'Plantão', cor: '#ea580c' },
  folga: { nome: 'Folga', cor: '#16a34a' },
  outro: { nome: 'Outro', cor: '#64748b' },
};
// Folga e plantão mexem na escala de alguém: só quem gerencia a equipe lança.
const DE_GESTOR = new Set(['folga', 'plantao']);

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const agora = () => new Date().toISOString();
const texto = (v, max) => String(v ?? '').trim().slice(0, max);

function pessoa(id) {
  return redeDb.prepare('SELECT id, name, email, dono FROM auth_users WHERE id = ?').get(id) || null;
}
function unidade(id) {
  return redeDb.prepare("SELECT id, nome, empresa_id FROM rede_unidades WHERE id = ? AND status = 'ativa'").get(id) || null;
}
function empresaAtiva(id) {
  return redeDb.prepare("SELECT id, nome FROM rede_empresas WHERE id = ? AND status = 'ativa'").get(id) || null;
}

/** O que a pessoa alcança: unidades que abre e empresas dessas unidades. */
export function alcanceDe(user) {
  const unidades = new Set(unidadesPermitidas(user));
  const empresas = new Set();
  for (const id of unidades) {
    const u = unidade(id);
    if (u) empresas.add(u.empresa_id);
  }
  return { user, dono: ehDono(user), unidades, empresas };
}

function enxerga(a, escopo, alvo) {
  if (a.dono) return true;
  if (escopo === 'rede') return a.unidades.size > 0;
  if (escopo === 'empresa') return a.empresas.has(alvo);
  return a.unidades.has(alvo);
}

/** Pode publicar no mural, lançar folga/plantão ou marcar algo para a empresa/rede inteira. */
export function gerencia(user, escopo, alvo) {
  if (ehDono(user)) return true;
  if (escopo === 'rede') return false;
  if (escopo === 'unidade') return temEspecial(permissoesNaUnidade(user.id, alvo), 'gerenciar_equipe');
  const pelaEmpresa = redeDb.prepare("SELECT 1 FROM rede_acessos WHERE user_id = ? AND tipo = 'empresa' AND alvo_id = ?").get(user.id, alvo);
  if (!pelaEmpresa) return false;
  return redeDb
    .prepare("SELECT id FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa'")
    .all(alvo)
    .some((u) => temEspecial(permissoesNaUnidade(user.id, u.id), 'gerenciar_equipe'));
}

/** Pessoas que estão no escopo (para convidar e para saber quem leu o mural). */
export function pessoasDoEscopo(escopo, alvo) {
  const todas = redeDb.prepare('SELECT id, name, dono FROM auth_users ORDER BY name').all();
  return todas.filter((p) => {
    if (p.dono) return true;
    const delas = unidadesPermitidas(p);
    if (escopo === 'rede') return delas.length > 0;
    if (escopo === 'unidade') return delas.includes(alvo);
    return delas.some((id) => unidade(id)?.empresa_id === alvo);
  });
}

function validarEscopo(a, escopo, alvo) {
  if (!['unidade', 'empresa', 'rede'].includes(escopo)) throw erro(400, 'Escolha: unidade, empresa ou rede.');
  if (escopo === 'rede') return '';
  if (escopo === 'unidade' && !unidade(alvo)) throw erro(404, 'Unidade não encontrada.');
  if (escopo === 'empresa' && !empresaAtiva(alvo)) throw erro(404, 'Empresa não encontrada.');
  if (!enxerga(a, escopo, alvo)) throw erro(403, 'Você não faz parte daí.');
  return alvo;
}

/** A unidade onde o aviso do convite cai: a do evento, ou a primeira da pessoa naquela empresa. */
function unidadeDoAviso(ev, userId) {
  const p = pessoa(userId);
  const delas = p?.dono ? null : unidadesPermitidas(p);
  if (ev.escopo === 'unidade') return ev.alvo_id;
  if (!delas) return ev.escopo === 'empresa' ? redeDb.prepare("SELECT id FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa' ORDER BY principal DESC LIMIT 1").get(ev.alvo_id)?.id : null;
  if (ev.escopo === 'empresa') return delas.find((id) => unidade(id)?.empresa_id === ev.alvo_id) || null;
  return delas[0] || null;
}

// ─── Calendário ─────────────────────────────────────────────────────────────

function lerData(v, nome) {
  const s = String(v || '');
  const t = Date.parse(s);
  if (!/^\d{4}-\d{2}-\d{2}/.test(s) || Number.isNaN(t)) throw erro(400, `${nome}: data inválida.`);
  return new Date(t).toISOString();
}

/** Quem dos convidados já tem algo no mesmo horário (não cancelado e sem "não vou"). */
export function conflitosDe({ inicio, fim, pessoas = [], ignorar = null }) {
  if (!pessoas.length) return [];
  const linhas = redeDb
    .prepare(
      `SELECT e.id, e.titulo, e.tipo, e.inicio, e.fim, p.user_id FROM rede_eventos e
       JOIN rede_evento_pessoas p ON p.evento_id = e.id
       WHERE e.cancelado_em IS NULL AND p.resposta != 'nao_vou' AND e.inicio < ? AND e.fim > ?
         AND p.user_id IN (${pessoas.map(() => '?').join(',')}) AND (? IS NULL OR e.id != ?)`
    )
    .all(fim, inicio, ...pessoas, ignorar, ignorar);
  return linhas.map((l) => ({ userId: l.user_id, nome: pessoa(l.user_id)?.name || '', eventoId: l.id, titulo: l.titulo, tipo: l.tipo, inicio: l.inicio, fim: l.fim }));
}

function normalizarEvento(a, corpo, { exigirConvidaveis = true } = {}) {
  const tipo = String(corpo.tipo || 'reuniao');
  if (!TIPOS_DE_EVENTO[tipo]) throw erro(400, 'Tipo de evento inválido.');
  const escopo = String(corpo.escopo || 'unidade');
  const alvo = validarEscopo(a, escopo, escopo === 'unidade' ? String(corpo.alvoId || unidadeDaRequisicao()) : String(corpo.alvoId || ''));
  if ((escopo !== 'unidade' || DE_GESTOR.has(tipo)) && !gerencia(a.user, escopo, alvo)) {
    throw erro(403, DE_GESTOR.has(tipo) ? 'Folga e plantão só quem gerencia a equipe lança.' : 'Para a empresa ou a rede inteira, só quem gerencia a equipe marca.');
  }
  const diaInteiro = Boolean(corpo.diaInteiro);
  let inicio = lerData(corpo.inicio, 'Início');
  let fim = lerData(corpo.fim || corpo.inicio, 'Fim');
  if (diaInteiro) {
    inicio = `${inicio.slice(0, 10)}T00:00:00.000Z`;
    fim = `${fim.slice(0, 10)}T23:59:59.000Z`;
  }
  if (fim <= inicio) throw erro(400, 'O fim precisa ser depois do início.');
  if (Date.parse(fim) - Date.parse(inicio) > 31 * 86400000) throw erro(400, 'Um evento vai até 31 dias.');
  const titulo = texto(corpo.titulo, 120) || TIPOS_DE_EVENTO[tipo].nome;
  const doEscopo = new Set(pessoasDoEscopo(escopo, alvo).map((p) => p.id));
  const convidados = [...new Set((Array.isArray(corpo.pessoas) ? corpo.pessoas : []).map(String))];
  if (exigirConvidaveis) for (const id of convidados) if (!doEscopo.has(id)) throw erro(400, 'Só dá para chamar quem faz parte daí.');
  if (DE_GESTOR.has(tipo) && !convidados.length) throw erro(400, `${TIPOS_DE_EVENTO[tipo].nome}: diga de quem é.`);
  return { tipo, escopo, alvo, titulo, descricao: texto(corpo.descricao, 2000), local: texto(corpo.local, 300), inicio, fim, diaInteiro, convidados };
}

export function criarEvento(user, corpo = {}) {
  const a = alcanceDe(user);
  const e = normalizarEvento(a, corpo);
  // Reunião e treinamento: quem marca vai junto. Folga e plantão: só quem está de folga/plantão.
  const pessoas = DE_GESTOR.has(e.tipo) ? e.convidados : [...new Set([user.id, ...e.convidados])];
  const id = uid('evt');
  const t = agora();
  redeDb
    .prepare('INSERT INTO rede_eventos (id, escopo, alvo_id, tipo, titulo, descricao, local, inicio, fim, dia_inteiro, criado_por, criado_por_nome, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, e.escopo, e.alvo, e.tipo, e.titulo, e.descricao, e.local, e.inicio, e.fim, e.diaInteiro ? 1 : 0, user.id, user.name || '', t);
  const ins = redeDb.prepare('INSERT OR IGNORE INTO rede_evento_pessoas (evento_id, user_id, resposta, respondido_em) VALUES (?, ?, ?, ?)');
  for (const p of pessoas) ins.run(id, p, p === user.id || DE_GESTOR.has(e.tipo) ? 'vou' : 'pendente', p === user.id ? t : null);
  const ev = redeDb.prepare('SELECT * FROM rede_eventos WHERE id = ?').get(id);
  const quando = new Date(e.inicio).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: e.diaInteiro ? undefined : 'short', timeZone: 'America/Sao_Paulo' });
  for (const p of pessoas) {
    if (p === user.id) continue;
    const u = unidadeDoAviso(ev, p);
    if (!u) continue;
    naUnidade(u, () =>
      criarAviso({
        chave: `evento:${id}:${p}`,
        tipo: 'equipe_evento',
        titulo: DE_GESTOR.has(e.tipo) ? `${TIPOS_DE_EVENTO[e.tipo].nome} lançado para você: ${quando}` : `${user.name || 'Alguém'} te chamou: ${e.titulo}`,
        texto: `${quando}${e.local ? ` · ${e.local}` : ''}`,
        responsavelId: p,
      })
    );
  }
  return { evento: lerEvento(a, id), conflitos: conflitosDe({ inicio: e.inicio, fim: e.fim, pessoas, ignorar: id }) };
}

function lerEvento(a, id) {
  const e = redeDb.prepare('SELECT * FROM rede_eventos WHERE id = ?').get(id);
  if (!e) return null;
  const pessoas = redeDb.prepare('SELECT user_id, resposta FROM rede_evento_pessoas WHERE evento_id = ?').all(id);
  const convidado = pessoas.some((p) => p.user_id === a.user.id);
  if (!convidado && !enxerga(a, e.escopo, e.alvo_id)) return null;
  const onde =
    e.escopo === 'rede' ? 'Rede' : e.escopo === 'empresa' ? empresaAtiva(e.alvo_id)?.nome || 'Empresa' : unidade(e.alvo_id)?.nome || 'Unidade';
  return {
    id: e.id,
    tipo: e.tipo,
    tipoNome: TIPOS_DE_EVENTO[e.tipo]?.nome || e.tipo,
    cor: TIPOS_DE_EVENTO[e.tipo]?.cor || '#64748b',
    escopo: e.escopo,
    alvoId: e.alvo_id,
    onde,
    titulo: e.titulo,
    descricao: e.descricao,
    local: e.local,
    inicio: e.inicio,
    fim: e.fim,
    diaInteiro: Boolean(e.dia_inteiro),
    criadoPor: e.criado_por_nome,
    meu: e.criado_por === a.user.id,
    cancelado: e.cancelado_em ? { em: e.cancelado_em, motivo: e.cancelado_motivo } : null,
    minhaResposta: pessoas.find((p) => p.user_id === a.user.id)?.resposta || null,
    pessoas: pessoas.map((p) => ({ id: p.user_id, nome: pessoa(p.user_id)?.name || '', resposta: p.resposta })),
    podeCancelar: !e.cancelado_em && (e.criado_por === a.user.id || gerencia(a.user, e.escopo, e.alvo_id)),
  };
}

/** A agenda da equipe entre duas datas: eventos que a pessoa enxerga + feriados. */
export function agendaDaEquipe(user, { de, ate, so = 'tudo' } = {}) {
  const a = alcanceDe(user);
  const ini = lerData(de, 'De');
  const fim = lerData(ate, 'Até');
  if (Date.parse(fim) - Date.parse(ini) > 62 * 86400000) throw erro(400, 'Peça até 62 dias por vez.');
  const ids = redeDb
    .prepare('SELECT id FROM rede_eventos WHERE inicio < ? AND fim > ? ORDER BY inicio LIMIT 1000')
    .all(fim, ini)
    .map((r) => r.id);
  let eventos = ids.map((id) => lerEvento(a, id)).filter(Boolean);
  if (so === 'meus') eventos = eventos.filter((e) => e.minhaResposta || e.meu);
  const feriados = [];
  for (let ano = Number(ini.slice(0, 4)); ano <= Number(fim.slice(0, 4)); ano++) {
    for (const d of feriadosNacionais(ano)) if (d >= ini.slice(0, 10) && d <= fim.slice(0, 10)) feriados.push(d);
  }
  return { eventos, feriados: feriados.sort() };
}

export function responderEvento(user, id, resposta) {
  if (!['vou', 'nao_vou', 'talvez'].includes(resposta)) throw erro(400, 'Responda vou, não vou ou talvez.');
  const r = redeDb.prepare("UPDATE rede_evento_pessoas SET resposta = ?, respondido_em = ? WHERE evento_id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM rede_eventos WHERE id = ? AND cancelado_em IS NULL)").run(resposta, agora(), id, user.id, id);
  if (!r.changes) throw erro(404, 'Você não foi chamado para este evento (ou ele foi cancelado).');
  return lerEvento(alcanceDe(user), id);
}

export function cancelarEvento(user, id, motivo) {
  const a = alcanceDe(user);
  const ev = lerEvento(a, id);
  if (!ev) throw erro(404, 'Evento não encontrado.');
  if (!ev.podeCancelar) throw erro(403, 'Só quem marcou ou quem gerencia a equipe cancela.');
  const m = texto(motivo, 300);
  if (!m) throw erro(400, 'Diga o motivo do cancelamento.');
  redeDb.prepare('UPDATE rede_eventos SET cancelado_em = ?, cancelado_motivo = ? WHERE id = ?').run(agora(), m, id);
  const e = redeDb.prepare('SELECT * FROM rede_eventos WHERE id = ?').get(id);
  for (const p of ev.pessoas) {
    if (p.id === user.id) continue;
    const u = unidadeDoAviso(e, p.id);
    if (u) naUnidade(u, () => criarAviso({ chave: `evento-cancelado:${id}:${p.id}`, tipo: 'equipe_evento', titulo: `Cancelado: ${ev.titulo}`, texto: m, responsavelId: p.id }));
  }
  return lerEvento(a, id);
}

// ─── Mural ──────────────────────────────────────────────────────────────────

function lerPost(a, p) {
  const lido = redeDb.prepare('SELECT lido_em, ciente_em FROM rede_mural_lidos WHERE post_id = ? AND user_id = ?').get(p.id, a.user.id);
  const podeGerir = p.autor_id === a.user.id || gerencia(a.user, p.escopo, p.alvo_id);
  const onde = p.escopo === 'rede' ? 'Toda a rede' : p.escopo === 'empresa' ? empresaAtiva(p.alvo_id)?.nome || 'Empresa' : unidade(p.alvo_id)?.nome || 'Unidade';
  const base = {
    id: p.id,
    escopo: p.escopo,
    alvoId: p.alvo_id,
    onde,
    titulo: p.titulo,
    texto: p.texto,
    fixado: Boolean(p.fixado),
    pedeCiencia: Boolean(p.pede_ciencia),
    autor: p.autor_nome,
    criadoEm: p.criado_em,
    expiraEm: p.expira_em,
    // Quem publicou já sabe: não precisa marcar o próprio aviso.
    lido: Boolean(lido) || p.autor_id === a.user.id,
    ciente: Boolean(lido?.ciente_em) || p.autor_id === a.user.id,
    podeGerir,
  };
  if (!podeGerir) return base;
  const doEscopo = pessoasDoEscopo(p.escopo, p.alvo_id).filter((x) => x.id !== p.autor_id);
  const lidos = new Map(redeDb.prepare('SELECT user_id, lido_em, ciente_em FROM rede_mural_lidos WHERE post_id = ?').all(p.id).map((l) => [l.user_id, l]));
  const ok = (x) => (p.pede_ciencia ? lidos.get(x.id)?.ciente_em : lidos.get(x.id));
  return { ...base, leitura: { total: doEscopo.length, feitos: doEscopo.filter(ok).length, faltam: doEscopo.filter((x) => !ok(x)).map((x) => x.name).slice(0, 50) } };
}

export function muralDe(user, { arquivados = false } = {}) {
  const a = alcanceDe(user);
  const t = agora();
  const posts = redeDb
    .prepare(`SELECT * FROM rede_mural WHERE ${arquivados ? 'arquivado_em IS NOT NULL' : 'arquivado_em IS NULL AND (expira_em IS NULL OR expira_em > ?)'} ORDER BY fixado DESC, criado_em DESC LIMIT 200`)
    .all(...(arquivados ? [] : [t]))
    .filter((p) => enxerga(a, p.escopo, p.alvo_id));
  return posts.map((p) => lerPost(a, p));
}

export function publicarNoMural(user, corpo = {}) {
  const a = alcanceDe(user);
  const escopo = String(corpo.escopo || 'unidade');
  const alvo = validarEscopo(a, escopo, escopo === 'unidade' ? String(corpo.alvoId || unidadeDaRequisicao()) : String(corpo.alvoId || ''));
  if (!gerencia(user, escopo, alvo)) throw erro(403, escopo === 'rede' ? 'No mural da rede só o dono publica.' : 'No mural só publica quem gerencia a equipe.');
  const titulo = texto(corpo.titulo, 140);
  if (!titulo) throw erro(400, 'Dê um título ao aviso.');
  let expira = null;
  if (corpo.expiraEm) {
    expira = lerData(corpo.expiraEm, 'Vale até');
    if (expira <= agora()) throw erro(400, '"Vale até" precisa ser no futuro.');
  }
  const id = uid('mur');
  redeDb
    .prepare('INSERT INTO rede_mural (id, escopo, alvo_id, titulo, texto, fixado, pede_ciencia, autor_id, autor_nome, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, escopo, alvo, titulo, texto(corpo.texto, 4000), corpo.fixado ? 1 : 0, corpo.pedeCiencia ? 1 : 0, user.id, user.name || '', agora(), expira);
  return lerPost(a, redeDb.prepare('SELECT * FROM rede_mural WHERE id = ?').get(id));
}

export function marcarMural(user, id, { ciente = false } = {}) {
  const a = alcanceDe(user);
  const p = redeDb.prepare('SELECT * FROM rede_mural WHERE id = ? AND arquivado_em IS NULL').get(id);
  if (!p || !enxerga(a, p.escopo, p.alvo_id)) throw erro(404, 'Aviso não encontrado.');
  const t = agora();
  redeDb
    .prepare('INSERT INTO rede_mural_lidos (post_id, user_id, lido_em, ciente_em) VALUES (?, ?, ?, ?) ON CONFLICT(post_id, user_id) DO UPDATE SET ciente_em = COALESCE(rede_mural_lidos.ciente_em, excluded.ciente_em)')
    .run(id, user.id, t, ciente ? t : null);
  return lerPost(a, p);
}

export function arquivarMural(user, id) {
  const a = alcanceDe(user);
  const p = redeDb.prepare('SELECT * FROM rede_mural WHERE id = ? AND arquivado_em IS NULL').get(id);
  if (!p || !enxerga(a, p.escopo, p.alvo_id)) throw erro(404, 'Aviso não encontrado.');
  if (p.autor_id !== user.id && !gerencia(user, p.escopo, p.alvo_id)) throw erro(403, 'Só quem publicou ou quem gerencia a equipe tira do mural.');
  redeDb.prepare('UPDATE rede_mural SET arquivado_em = ? WHERE id = ?').run(agora(), id);
  return { ok: true };
}

/** Quantos avisos do mural a pessoa ainda não leu (ou não deu ciência, quando pede). */
export function muralPendentes(user) {
  return muralDe(user).filter((p) => (p.pedeCiencia ? !p.ciente : !p.lido)).length;
}

// ─── Rotas ──────────────────────────────────────────────────────────────────

export function registerOperacaoEquipeRoutes(app) {
  const r = (fn) => async (req, res) => {
    try {
      if (req.authType !== 'session' || !req.authUser) throw erro(403, 'Entre com seu login.');
      res.json(await fn(req));
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha na equipe.' });
    }
  };
  // O que a tela precisa saber para montar os formulários: onde a pessoa pode publicar e quem chamar.
  app.get(
    '/api/equipe/contexto',
    r((req) => {
      const a = alcanceDe(req.authUser);
      const aqui = unidade(unidadeDaRequisicao());
      const empresa = aqui ? empresaAtiva(aqui.empresa_id) : null;
      const escopos = [
        aqui && { escopo: 'unidade', alvoId: aqui.id, nome: aqui.nome, gerencia: gerencia(req.authUser, 'unidade', aqui.id) },
        empresa && { escopo: 'empresa', alvoId: empresa.id, nome: empresa.nome, gerencia: gerencia(req.authUser, 'empresa', empresa.id) },
        { escopo: 'rede', alvoId: '', nome: 'Toda a rede', gerencia: a.dono },
      ].filter(Boolean);
      return {
        tipos: TIPOS_DE_EVENTO,
        escopos,
        pessoas: aqui ? pessoasDoEscopo('unidade', aqui.id).filter((p) => p.id !== req.authUser.id).map((p) => ({ id: p.id, nome: p.name })) : [],
      };
    })
  );
  app.get(
    '/api/equipe/pendentes',
    r((req) => {
      const mural = muralPendentes(req.authUser);
      const convites = redeDb
        .prepare("SELECT COUNT(*) n FROM rede_evento_pessoas p JOIN rede_eventos e ON e.id = p.evento_id WHERE p.user_id = ? AND p.resposta = 'pendente' AND e.cancelado_em IS NULL AND e.fim > ?")
        .get(req.authUser.id, agora()).n;
      return { mural, convites, total: mural + convites };
    })
  );
  app.get('/api/equipe/agenda', r((req) => agendaDaEquipe(req.authUser, { de: req.query.de, ate: req.query.ate, so: req.query.so })));
  app.post('/api/equipe/eventos', r((req) => criarEvento(req.authUser, req.body || {})));
  app.post(
    '/api/equipe/eventos/conflitos',
    r((req) => {
      const a = alcanceDe(req.authUser);
      const e = normalizarEvento(a, req.body || {});
      const pessoas = DE_GESTOR.has(e.tipo) ? e.convidados : [req.authUser.id, ...e.convidados];
      return { conflitos: conflitosDe({ inicio: e.inicio, fim: e.fim, pessoas }) };
    })
  );
  app.post('/api/equipe/eventos/:id/responder', r((req) => ({ evento: responderEvento(req.authUser, req.params.id, String(req.body?.resposta || '')) })));
  app.post('/api/equipe/eventos/:id/cancelar', r((req) => ({ evento: cancelarEvento(req.authUser, req.params.id, req.body?.motivo) })));
  app.get('/api/equipe/mural', r((req) => ({ posts: muralDe(req.authUser, { arquivados: req.query.arquivados === '1' }) })));
  app.post('/api/equipe/mural', r((req) => ({ post: publicarNoMural(req.authUser, req.body || {}) })));
  app.post('/api/equipe/mural/:id/lido', r((req) => ({ post: marcarMural(req.authUser, req.params.id) })));
  app.post('/api/equipe/mural/:id/ciente', r((req) => ({ post: marcarMural(req.authUser, req.params.id, { ciente: true }) })));
  app.post('/api/equipe/mural/:id/arquivar', r((req) => arquivarMural(req.authUser, req.params.id)));
}
