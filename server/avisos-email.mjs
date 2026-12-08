// Avisos do sino e cópias de propostas também por e-mail.
// Cada pessoa liga para si (como no aviso por WhatsApp). Recebe os avisos de que é responsável;
// quem já vê todos os avisos da unidade pode marcar "todos". Propostas enviadas: quem enviou e
// quem vê todos os avisos.
import { db, uid, unidadeAtualId, aoAbrirUnidade } from './db.mjs';
import { redeDb } from './rede.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';
import { emailValido, enviarEmail, provedorDeEmail } from './email.mjs';

const LIMITE_POR_HORA = 30;

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_avisos_email (
    user_id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 0,
    propostas INTEGER NOT NULL DEFAULT 0,
    todos INTEGER NOT NULL DEFAULT 0,
    atualizado_em TEXT NOT NULL
  );
`);
aoAbrirUnidade(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avisos_email (
      id TEXT PRIMARY KEY,
      aviso_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      motivo TEXT NOT NULL DEFAULT '',
      titulo TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL,
      UNIQUE (aviso_id, user_id)
    );
  `);
});

function pessoa(userId, unidade) {
  const u = redeDb.prepare('SELECT id, ativo, dono, email FROM auth_users WHERE id = ?').get(userId);
  if (!u || !u.ativo) return null;
  return { ...u, verTodos: Boolean(u.dono || temEspecial(permissoesNaUnidade(u.id, unidade), 'receber_avisos')) };
}

/** Reserva a linha antes de enviar: o mesmo aviso não vai duas vezes para a mesma pessoa. */
async function mandar({ ref, userId, para, assunto, texto }) {
  const naHora = db.prepare("SELECT COUNT(*) n FROM avisos_email WHERE user_id = ? AND status IN ('enviado','enviando') AND criado_em >= ?").get(userId, new Date(Date.now() - 3600_000).toISOString()).n;
  const noLimite = naHora >= LIMITE_POR_HORA;
  const id = uid('avm');
  const r = db
    .prepare('INSERT OR IGNORE INTO avisos_email (id, aviso_id, user_id, status, motivo, titulo, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, ref, userId, noLimite ? 'limite' : 'enviando', noLimite ? `passou de ${LIMITE_POR_HORA} por hora` : '', assunto.slice(0, 200), new Date().toISOString());
  if (!r.changes || noLimite) return false;
  const marcar = db.prepare('UPDATE avisos_email SET status = ?, motivo = ? WHERE id = ?');
  const envio = await enviarEmail({ para, assunto, texto }).catch((e) => ({ sent: false, reason: e.message }));
  marcar.run(envio.sent ? 'enviado' : 'falhou', envio.sent ? '' : String(envio.reason || 'não enviou').slice(0, 200), id);
  return envio.sent;
}

export async function avisarPorEmail({ id, titulo, texto, responsavelId, unidade }) {
  if (!provedorDeEmail()) return 0;
  let n = 0;
  for (const p of redeDb.prepare('SELECT * FROM rede_avisos_email WHERE ativo = 1').all()) {
    const u = pessoa(p.user_id, unidade);
    if (!u) continue;
    if (!(p.user_id === responsavelId || (p.todos && u.verTodos))) continue;
    if (await mandar({ ref: id, userId: p.user_id, para: p.email, assunto: `ZapFlow · ${titulo}`, texto: `${titulo}\n\n${texto}` })) n += 1;
  }
  return n;
}

/** Cópia da proposta que acabou de sair (por WhatsApp ou e-mail). Não atrasa nem derruba o envio. */
export async function copiarPropostaPorEmail({ proposta, cliente, autorId, canal }) {
  try {
    if (!provedorDeEmail()) return 0;
    const unidade = unidadeAtualId();
    const valor = Number(proposta.amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    let n = 0;
    for (const p of redeDb.prepare('SELECT * FROM rede_avisos_email WHERE propostas = 1').all()) {
      const u = pessoa(p.user_id, unidade);
      if (!u || !(p.user_id === autorId || u.verTodos)) continue;
      const enviada = await mandar({
        ref: `proposta:${proposta.id}:${canal}:${Date.now()}`,
        userId: p.user_id,
        para: p.email,
        assunto: `Proposta enviada: ${cliente.name} · ${proposta.title}`,
        texto: `Enviada por ${canal} para ${cliente.name} (${valor}).\n\n---\n\n${proposta.content_md}`,
      });
      if (enviada) n += 1;
    }
    return n;
  } catch (e) {
    console.warn('[email/proposta]', e.message);
    return 0;
  }
}

export function registerAvisosEmailRoutes(app) {
  const logado = (req, res) => {
    if (req.authType === 'session' && req.authUser?.id) return true;
    res.status(403).json({ error: 'Só para quem está logado.' });
    return false;
  };
  const preferencia = (req) => {
    const p = redeDb.prepare('SELECT * FROM rede_avisos_email WHERE user_id = ?').get(req.authUser.id);
    return {
      email: p?.email || req.authUser.email || '',
      ativo: Boolean(p?.ativo),
      propostas: Boolean(p?.propostas),
      todos: Boolean(p?.todos),
      salvo: Boolean(p),
      podeTodos: Boolean(pessoa(req.authUser.id, req.unidadeId || unidadeAtualId())?.verTodos),
      configurado: Boolean(provedorDeEmail()),
      envios: db
        .prepare('SELECT status, motivo, titulo, criado_em AS em FROM avisos_email WHERE user_id = ? ORDER BY criado_em DESC LIMIT 10')
        .all(req.authUser.id)
        .map((r) => ({ ...r })),
    };
  };
  app.get('/api/avisos/email', (req, res) => {
    if (logado(req, res)) res.json(preferencia(req));
  });
  app.put('/api/avisos/email', (req, res) => {
    if (!logado(req, res)) return;
    const b = req.body || {};
    const email = String(b.email || '').trim().toLowerCase();
    const ativo = Boolean(b.ativo);
    const propostas = Boolean(b.propostas);
    if (!emailValido(email)) return res.status(400).json({ error: 'E-mail inválido.' });
    redeDb
      .prepare(
        'INSERT INTO rede_avisos_email (user_id, email, ativo, propostas, todos, atualizado_em) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, ativo = excluded.ativo, propostas = excluded.propostas, todos = excluded.todos, atualizado_em = excluded.atualizado_em'
      )
      .run(req.authUser.id, email, ativo ? 1 : 0, propostas ? 1 : 0, b.todos ? 1 : 0, new Date().toISOString());
    res.json(preferencia(req));
  });
  app.post('/api/avisos/email/teste', async (req, res) => {
    if (!logado(req, res)) return;
    const r = await enviarEmail({ para: preferencia(req).email, assunto: 'ZapFlow · teste de aviso', texto: 'Teste: os avisos do ZapFlow vão chegar aqui.' });
    res.status(r.sent ? 200 : 502).json(r.sent ? { ok: true } : { error: `Não enviou: ${r.reason}` });
  });
}
