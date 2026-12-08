// Avisos da V2 (o sino): etapa atrasada, processo em risco, trava parada, cliente recebido de outra unidade.
//
// - Cada aviso nasce uma vez (chave única): a mesma etapa atrasada na mesma data não avisa de novo;
//   se a previsão mudar e atrasar outra vez, é um aviso novo.
// - Vai para o responsável (da etapa ou do processo) e para quem tem "receber_avisos" (e o dono).
// - Lido é por pessoa: um gestor ler não some do sino do outro.
// - O que liga e desliga e quantos dias de trava contam são ajustes (empresa/unidade).
// - A verificação roda ao abrir o sino (no máximo a cada minuto por unidade) e numa rodada a cada 30 minutos.
import { db, uid, localDate, unidadeAtualId, naUnidade, aoAbrirUnidade } from './db.mjs';
import { ehDono, idsDasUnidadesAtivas, redeDb } from './rede.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';
import { lerAjuste } from './ajustes.mjs';
import { listarProcessos } from './processos.mjs';
import { avisarPorEmail, registerAvisosEmailRoutes } from './avisos-email.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS avisos (
    id TEXT PRIMARY KEY,
    chave TEXT NOT NULL UNIQUE,
    tipo TEXT NOT NULL,
    titulo TEXT NOT NULL,
    texto TEXT NOT NULL DEFAULT '',
    cliente_id TEXT,
    processo_id TEXT,
    responsavel_id TEXT,
    criado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_avisos_criado ON avisos (criado_em);
  CREATE TABLE IF NOT EXISTS avisos_lidos (
    aviso_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    lido_em TEXT NOT NULL,
    PRIMARY KEY (aviso_id, user_id)
  );
`);

const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—');

/** Cria o aviso se a chave ainda não existe. Devolve true se criou. */
export function criarAviso({ chave, tipo, titulo, texto = '', clienteId = null, processoId = null, responsavelId = null }) {
  const id = uid('avi');
  const r = db
    .prepare('INSERT OR IGNORE INTO avisos (id, chave, tipo, titulo, texto, cliente_id, processo_id, responsavel_id, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(chave).slice(0, 300), tipo, String(titulo).slice(0, 200), String(texto).slice(0, 600), clienteId, processoId, responsavelId, new Date().toISOString());
  if (r.changes > 0) {
    const unidade = unidadeAtualId();
    setImmediate(() =>
      naUnidade(unidade, () => avisarPorEmail({ id, titulo: String(titulo).slice(0, 200), texto: String(texto).slice(0, 600), responsavelId, unidade })).catch?.((e) => console.warn('[avisos/email]', e.message))
    );
    setImmediate(() =>
      naUnidade(unidade, () => avisarPorWhatsApp({ id, tipo, titulo: String(titulo).slice(0, 200), texto: String(texto).slice(0, 600), responsavelId, unidade })).catch?.((e) => console.warn('[avisos/whats]', e.message))
    );
  }
  return r.changes > 0;
}

// ── aviso também no WhatsApp da pessoa ───────────────────────────────────
// Cada pessoa liga para si (telefone + o que quer receber). Sai pelo WhatsApp da unidade.
// Recebe: o responsável do aviso; e, se marcou "todos", quem já vê todos os avisos da unidade.
// Fora do horário (22h–7h) não manda (fica no sino). Limite por hora por pessoa (ajuste).
redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_avisos_whats (
    user_id TEXT PRIMARY KEY,
    telefone TEXT NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    todos INTEGER NOT NULL DEFAULT 0,
    atualizado_em TEXT NOT NULL
  );
`);
aoAbrirUnidade(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avisos_whats (
      id TEXT PRIMARY KEY,
      aviso_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      motivo TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL,
      UNIQUE (aviso_id, user_id)
    );
  `);
});

const soDigitos = (t) => String(t || '').replace(/\D/g, '');
let enviarWhats = null; // trocável nos testes
export function definirEnvioDeAvisos(fn) {
  enviarWhats = fn;
}
async function enviar(telefone, texto) {
  if (enviarWhats) return enviarWhats(telefone, texto);
  // Só em teste: finge que mandou (o servidor de teste não tem WhatsApp).
  if (process.env.NODE_ENV === 'test' && process.env.ZAPFLOW_AVISO_ENVIO_FALSO === '1') return { sent: true, fake: true };
  const { sendWhatsAppTextUnified } = await import('./whatsapp-dispatcher.mjs');
  return sendWhatsAppTextUnified(telefone, texto);
}

function horaLocal() {
  return Number(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'America/Sao_Paulo' }).slice(0, 2));
}

export async function avisarPorWhatsApp({ id, titulo, texto, responsavelId, unidade }) {
  if (!lerAjuste('aviso.whatsapp')) return 0;
  const prefs = redeDb.prepare('SELECT * FROM rede_avisos_whats WHERE ativo = 1').all();
  if (!prefs.length) return 0;
  const limite = Number(lerAjuste('aviso.whatsapp_por_hora'));
  const silencio = (() => {
    const h = horaLocal();
    return h >= 22 || h < 7;
  })();
  let n = 0;
  for (const p of prefs) {
    const u = redeDb.prepare('SELECT id, ativo, dono FROM auth_users WHERE id = ?').get(p.user_id);
    if (!u || !u.ativo) continue;
    const verTodos = u.dono || temEspecial(permissoesNaUnidade(u.id, unidade), 'receber_avisos');
    if (!(p.user_id === responsavelId || (p.todos && verTodos))) continue;
    const registrar = (status, motivo = '') => db.prepare('INSERT OR IGNORE INTO avisos_whats (id, aviso_id, user_id, status, motivo, criado_em) VALUES (?, ?, ?, ?, ?, ?)').run(uid('avw'), id, p.user_id, status, String(motivo).slice(0, 200), new Date().toISOString());
    if (silencio && !(process.env.NODE_ENV === 'test' && process.env.ZAPFLOW_AVISO_SEM_SILENCIO === '1')) {
      registrar('silencio', 'fora do horário (22h às 7h)');
      continue;
    }
    const naHora = db.prepare("SELECT COUNT(*) n FROM avisos_whats WHERE user_id = ? AND status = 'enviado' AND criado_em >= ?").get(p.user_id, new Date(Date.now() - 3600_000).toISOString()).n;
    if (limite && naHora >= limite) {
      registrar('limite', `passou de ${limite} por hora`);
      continue;
    }
    const r = await enviar(p.telefone, `*ZapFlow · ${titulo}*\n${texto}`).catch((e) => ({ sent: false, reason: e.message }));
    registrar(r?.sent ? 'enviado' : 'falhou', r?.sent ? '' : r?.reason || 'não enviou');
    if (r?.sent) n += 1;
  }
  return n;
}

function minhaPreferencia(userId) {
  const p = redeDb.prepare('SELECT * FROM rede_avisos_whats WHERE user_id = ?').get(userId);
  return p ? { telefone: p.telefone, ativo: Boolean(p.ativo), todos: Boolean(p.todos) } : { telefone: '', ativo: false, todos: false };
}

function responsavelDaEtapa(etapaId) {
  return etapaId ? db.prepare('SELECT responsavel_id FROM processo_etapas WHERE id = ?').get(etapaId)?.responsavel_id || null : null;
}

/** Olha os processos abertos da unidade atual e cria os avisos que faltam. */
export function verificarAvisos() {
  const avisarAtraso = lerAjuste('aviso.atraso');
  const avisarRisco = lerAjuste('aviso.risco');
  const diasDeTrava = lerAjuste('aviso.trava_dias');
  let criados = 0;
  for (const p of listarProcessos()) {
    if (p.status === 'pausado') {
      // A pausa é uma trava do processo inteiro: avisa se passar do limite de dias.
      const pausa = p.travas.find((t) => !t.etapaId);
      if (pausa && pausa.dias >= diasDeTrava)
        criados += criarAviso({
          chave: `pausa:${p.id}:${pausa.desde}`,
          tipo: 'trava',
          titulo: `Pausado: ${p.cliente} › ${p.titulo}`,
          texto: `${p.numero} parado há ${pausa.dias} dia(s) (${pausa.tipoNome}): ${pausa.motivo}`,
          clienteId: p.clienteId,
          processoId: p.id,
          responsavelId: p.responsavelId,
        });
      continue;
    }
    if (avisarAtraso)
      for (const a of p.atrasadas)
        criados += criarAviso({
          chave: `atraso:${a.etapaId}:${a.prevista}`,
          tipo: 'atraso',
          titulo: `Atrasado: ${p.cliente} › ${a.nome}`,
          texto: `${p.numero} · ${p.titulo}: a etapa estava prevista para ${dataBr(a.prevista)}.`,
          clienteId: p.clienteId,
          processoId: p.id,
          responsavelId: responsavelDaEtapa(a.etapaId) || p.responsavelId,
        });
    if (avisarRisco && p.saude === 'em_risco')
      criados += criarAviso({
        chave: `risco:${p.id}:${p.fimPrevisto}:${p.prometido || ''}`,
        tipo: 'risco',
        titulo: `Em risco: ${p.cliente} › ${p.titulo}`,
        texto: p.prometido ? `${p.numero}: o fim previsto (${dataBr(p.fimPrevisto)}) está colado ou passa do prometido ao cliente (${dataBr(p.prometido)}).` : `${p.numero}: tem etapa parada perto do prazo.`,
        clienteId: p.clienteId,
        processoId: p.id,
        responsavelId: p.responsavelId,
      });
    for (const t of p.travas)
      if (t.etapaId && t.dias >= diasDeTrava)
        criados += criarAviso({
          chave: `trava:${t.etapaId}:${t.desde}`,
          tipo: 'trava',
          titulo: `Travado: ${p.cliente} › ${t.etapa}`,
          texto: `${p.numero} · ${t.tipoNome}${t.dias ? ` há ${t.dias} dia(s)` : ''}: ${t.motivo}`,
          clienteId: p.clienteId,
          processoId: p.id,
          responsavelId: responsavelDaEtapa(t.etapaId) || p.responsavelId,
        });
  }
  return criados;
}

const ultimaVerificacao = new Map();
function verificarSePreciso() {
  const id = unidadeAtualId();
  const agora = Date.now();
  if (process.env.NODE_ENV !== 'test' && agora - (ultimaVerificacao.get(id) || 0) < 60_000) return;
  ultimaVerificacao.set(id, agora);
  verificarAvisos();
}

/** Quem vê o quê: o responsável vê os dele; quem tem receber_avisos (ou é dono) vê todos. Integração (token) vê todos. */
function filtroDe(req) {
  if (req.authType !== 'session' || !req.authUser) return { todos: true, userId: req.authUser?.id || 'token' };
  const todos = ehDono(req.authUser) || temEspecial(req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId), 'receber_avisos');
  return { todos, userId: req.authUser.id };
}

export function listarAvisos(req, { limite = 30 } = {}) {
  const { todos, userId } = filtroDe(req);
  const onde = todos ? '1 = 1' : 'a.responsavel_id = ?';
  const args = todos ? [userId] : [userId, userId];
  const lista = db
    .prepare(
      `SELECT a.*, l.lido_em FROM avisos a LEFT JOIN avisos_lidos l ON l.aviso_id = a.id AND l.user_id = ?
       WHERE ${onde} ORDER BY a.criado_em DESC LIMIT ?`
    )
    .all(...args, Math.max(1, Math.min(100, Number(limite) || 30)))
    .map((r) => ({ id: r.id, tipo: r.tipo, titulo: r.titulo, texto: r.texto, clienteId: r.cliente_id, processoId: r.processo_id, criadoEm: r.criado_em, lido: Boolean(r.lido_em) }));
  const naoLidos = db
    .prepare(`SELECT COUNT(*) n FROM avisos a LEFT JOIN avisos_lidos l ON l.aviso_id = a.id AND l.user_id = ? WHERE l.aviso_id IS NULL AND ${onde}`)
    .get(...args).n;
  return { avisos: lista, naoLidos: Number(naoLidos) };
}

/** Marca como lidos para esta pessoa. Sem `ids`: todos os que ela vê (não só os últimos da lista). */
function marcarLidos(req, ids) {
  const { todos, userId } = filtroDe(req);
  const onde = todos ? '1 = 1' : 'a.responsavel_id = ?';
  const args = todos ? [] : [userId];
  const t = new Date().toISOString();
  if (!ids) {
    db.prepare(`INSERT OR IGNORE INTO avisos_lidos (aviso_id, user_id, lido_em) SELECT a.id, ?, ? FROM avisos a WHERE ${onde}`).run(userId, t, ...args);
    return;
  }
  // Só o que a pessoa enxerga (de qualquer data): ninguém marca o aviso do outro.
  const visivel = db.prepare(`SELECT 1 FROM avisos a WHERE a.id = ? AND ${onde}`);
  const st = db.prepare('INSERT OR IGNORE INTO avisos_lidos (aviso_id, user_id, lido_em) VALUES (?, ?, ?)');
  for (const id of ids) if (visivel.get(id, ...args)) st.run(id, userId, t);
}

export function registerAvisosRoutes(app) {
  registerAvisosEmailRoutes(app);
  app.get('/api/avisos', (req, res) => {
    try {
      verificarSePreciso();
      res.json(listarAvisos(req));
    } catch (e) {
      res.status(500).json({ error: e.message || 'Falha ao carregar os avisos.' });
    }
  });
  // Preferência de aviso no WhatsApp: cada um mexe só na sua.
  app.get('/api/avisos/whatsapp', (req, res) => {
    if (req.authType !== 'session' || !req.authUser?.id) return res.status(403).json({ error: 'Só para quem está logado.' });
    const { todos } = filtroDe(req);
    const envios = db
      .prepare('SELECT w.status, w.motivo, w.criado_em, a.titulo FROM avisos_whats w JOIN avisos a ON a.id = w.aviso_id WHERE w.user_id = ? ORDER BY w.criado_em DESC LIMIT 10')
      .all(req.authUser.id)
      .map((r) => ({ status: r.status, motivo: r.motivo, em: r.criado_em, titulo: r.titulo }));
    res.json({ ...minhaPreferencia(req.authUser.id), podeTodos: todos, ligadoNaEmpresa: Boolean(lerAjuste('aviso.whatsapp')), envios });
  });
  app.put('/api/avisos/whatsapp', (req, res) => {
    if (req.authType !== 'session' || !req.authUser?.id) return res.status(403).json({ error: 'Só para quem está logado.' });
    const b = req.body || {};
    const tel = soDigitos(b.telefone);
    const ativo = Boolean(b.ativo);
    if (ativo && (tel.length < 10 || tel.length > 13)) return res.status(400).json({ error: 'Telefone com DDD (ex.: 31 99999-8888).' });
    const fone = tel && tel.length <= 11 ? `55${tel}` : tel;
    redeDb
      .prepare('INSERT INTO rede_avisos_whats (user_id, telefone, ativo, todos, atualizado_em) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET telefone = excluded.telefone, ativo = excluded.ativo, todos = excluded.todos, atualizado_em = excluded.atualizado_em')
      .run(req.authUser.id, fone, ativo ? 1 : 0, b.todos ? 1 : 0, new Date().toISOString());
    res.json({ ...minhaPreferencia(req.authUser.id), podeTodos: filtroDe(req).todos, ligadoNaEmpresa: Boolean(lerAjuste('aviso.whatsapp')) });
  });
  app.post('/api/avisos/whatsapp/teste', async (req, res) => {
    if (req.authType !== 'session' || !req.authUser?.id) return res.status(403).json({ error: 'Só para quem está logado.' });
    const p = minhaPreferencia(req.authUser.id);
    if (!p.telefone) return res.status(400).json({ error: 'Cadastre o telefone primeiro.' });
    const r = await enviar(p.telefone, '*ZapFlow*\nTeste: os avisos vão chegar aqui.').catch((e) => ({ sent: false, reason: e.message }));
    res.status(r?.sent ? 200 : 502).json(r?.sent ? { ok: true } : { error: `Não enviou: ${r?.reason || 'o WhatsApp da unidade está conectado?'}` });
  });
  app.post('/api/avisos/lidos', (req, res) => {
    marcarLidos(req, Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 100) : null);
    res.json(listarAvisos(req));
  });
}

/** Rodada de fundo: todas as unidades ativas, uma de cada vez. */
export function iniciarRodadaDeAvisos() {
  if (process.env.NODE_ENV === 'test') return;
  const rodar = () => {
    for (const id of idsDasUnidadesAtivas())
      try {
        naUnidade(id, () => verificarAvisos());
      } catch (e) {
        console.warn('[avisos] unidade', id, e.message);
      }
  };
  setTimeout(rodar, 20_000).unref?.();
  setInterval(rodar, 30 * 60_000).unref?.();
}

