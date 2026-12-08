/**
 * Chat interno da rede: a equipe conversando dentro do ZapFlow, sem WhatsApp.
 *
 * Salas (o id diz quem participa, ninguém é cadastrado na mão):
 *   rede          Recados da rede: todo mundo lê, só o dono escreve.
 *   uni:<id>      A equipe de uma unidade.
 *   emp:<id>      A empresa: todas as unidades dela juntas.
 *   uu:<a>:<b>    Uma unidade com outra (de qualquer empresa da rede).
 *   ee:<a>:<b>    Uma empresa com outra.
 *   dm:<a>:<b>    Uma pessoa com outra (só as duas veem; nem o dono).
 *
 * Quem participa sai dos acessos de cada um: entrou na unidade, entrou na sala
 * dela; perdeu o acesso, sai junto. O texto fica no banco da rede cifrado
 * (AES-256-GCM) com uma chave que só existe neste servidor, e a auditoria
 * registra que a mensagem foi enviada, mas não o conteúdo.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BANCO_EM_MEMORIA, DB_PATH, uid } from './db.mjs';
import { ehDono, redeDb, unidadeDaRequisicao, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS chat_mensagens (
    id TEXT PRIMARY KEY,
    sala TEXT NOT NULL,
    autor_id TEXT NOT NULL,
    autor_nome TEXT NOT NULL,
    autor_local TEXT NOT NULL DEFAULT '',
    texto TEXT NOT NULL,
    criado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_sala ON chat_mensagens(sala, criado_em);
  CREATE TABLE IF NOT EXISTS chat_lidos (
    sala TEXT NOT NULL,
    user_id TEXT NOT NULL,
    lido_em TEXT NOT NULL,
    PRIMARY KEY (sala, user_id)
  );
`);

const MAX_TEXTO = 4000;
// Segurança entre a equipe: no máximo tantas mensagens por minuto por pessoa (para robô ou
// colar em loop), e a própria mensagem pode ser apagada até 15 minutos depois de enviada.
const POR_MINUTO = 30;
const APAGAR_ATE_MS = 15 * 60_000;
const envios = new Map();
try {
  redeDb.exec('ALTER TABLE chat_mensagens ADD COLUMN apagada_em TEXT');
} catch {}

// ─── Cifra ───────────────────────────────────────────────────────────────────
let chaveEmMemoria = null;
function chave() {
  if (BANCO_EM_MEMORIA) return (chaveEmMemoria ??= crypto.randomBytes(32));
  if (chaveEmMemoria) return chaveEmMemoria;
  const arquivo = path.join(path.dirname(DB_PATH), '.chat.key');
  if (fs.existsSync(arquivo)) {
    const hex = fs.readFileSync(arquivo, 'utf8').trim();
    if (hex.length === 64) return (chaveEmMemoria = Buffer.from(hex, 'hex'));
  }
  chaveEmMemoria = crypto.randomBytes(32);
  fs.writeFileSync(arquivo, chaveEmMemoria.toString('hex'), { mode: 0o600 });
  return chaveEmMemoria;
}
function cifrar(texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(), iv);
  const enc = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return `c1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}
function decifrar(v) {
  const p = String(v).split(':');
  if (p[0] !== 'c1' || p.length !== 4) return '';
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', chave(), Buffer.from(p[1], 'base64'));
    d.setAuthTag(Buffer.from(p[2], 'base64'));
    return Buffer.concat([d.update(Buffer.from(p[3], 'base64')), d.final()]).toString('utf8');
  } catch {
    return '[mensagem ilegível]';
  }
}

// ─── Quem é quem ─────────────────────────────────────────────────────────────
function unidadesAtivas() {
  return redeDb
    .prepare(
      `SELECT u.id, u.nome, u.cidade, u.uf, u.empresa_id, e.nome empresa, e.cor
       FROM rede_unidades u JOIN rede_empresas e ON e.id = u.empresa_id
       WHERE u.status = 'ativa' AND e.status = 'ativa' ORDER BY e.nome, u.nome`
    )
    .all();
}
function empresasAtivas() {
  return redeDb.prepare("SELECT id, nome, cor FROM rede_empresas WHERE status = 'ativa' ORDER BY nome").all();
}

/** O que a pessoa alcança: unidades e empresas. Calculado uma vez por requisição. */
function alcance(user) {
  const unidades = new Set(unidadesPermitidas(user));
  const todas = unidadesAtivas();
  const empresas = new Set(todas.filter((u) => unidades.has(u.id)).map((u) => u.empresa_id));
  const dono = ehDono(user);
  // Falar com outra unidade ou empresa é permissão do cargo ("chat com outras unidades").
  // Vale unidade por unidade: quem tem a permissão só na A fala "pela A", não pela B onde é atendente.
  const falaPor = new Set(dono ? unidades : [...unidades].filter((id) => temEspecial(permissoesNaUnidade(user.id, id), 'chat_entre_unidades')));
  const empresasFala = new Set(todas.filter((u) => falaPor.has(u.id)).map((u) => u.empresa_id));
  const entreUnidades = falaPor.size > 0;
  return { user, dono, entreUnidades, falaPor, empresasFala, unidades, empresas, todas, porId: new Map(todas.map((u) => [u.id, u])) };
}

function pessoaNaUnidade(userId, unidadeId) {
  const p = pessoa(userId);
  return Boolean(p && (p.dono || unidadesPermitidas(p).includes(unidadeId)));
}

function pessoa(id) {
  return redeDb.prepare('SELECT id, name, dono FROM auth_users WHERE id = ?').get(id) || null;
}

/** Pessoas com quem dá para abrir conversa: quem divide alguma unidade com você, e o dono. */
function pessoasAlcancaveis(a) {
  const todas = redeDb.prepare('SELECT id, name, dono FROM auth_users ORDER BY name').all();
  const out = [];
  for (const p of todas) {
    if (p.id === a.user.id) continue;
    const delas = p.dono ? null : unidadesPermitidas(p);
    if (!a.dono && !p.dono && !delas.some((id) => a.unidades.has(id))) continue;
    const onde = p.dono
      ? 'Dono da rede'
      : delas
          .map((id) => a.porId.get(id)?.nome)
          .filter(Boolean)
          .slice(0, 2)
          .join(', ') || 'sem unidade';
    out.push({ id: p.id, nome: p.name, onde });
  }
  return out;
}

/**
 * Dentro de uma unidade (?escopo=unidade) o chat mostra só o que é dela: a
 * equipe, a empresa, os recados, as conversas dessa unidade e da empresa dela
 * com as outras, e as conversas diretas. A rede inteira fica para a Central.
 */
function escopoDaUnidade(req, a) {
  if (req.query?.escopo !== 'unidade') return null;
  const id = unidadeDaRequisicao();
  const u = a.unidades.has(id) ? a.porId.get(id) : null;
  return u ? { unidade: u.id, empresa: u.empresa_id } : null;
}
function noEscopo(e, s) {
  if (!e) return true;
  switch (s.tipo) {
    case 'rede':
    case 'dm':
      return true;
    case 'uni':
      return s.x === e.unidade;
    case 'emp':
      return s.x === e.empresa;
    case 'uu':
      return s.x === e.unidade || s.y === e.unidade;
    case 'ee':
      return s.x === e.empresa || s.y === e.empresa;
    default:
      return false;
  }
}

const par = (x, y) => (x < y ? `${x}:${y}` : `${y}:${x}`);

/** Lê o id da sala. Devolve null se o formato não existir. */
function lerSala(id) {
  const s = String(id || '');
  if (s === 'rede') return { tipo: 'rede' };
  const [tipo, x, y, ...resto] = s.split(':');
  if (resto.length) return null;
  if ((tipo === 'uni' || tipo === 'emp') && x && !y) return { tipo, x };
  if (['uu', 'ee', 'dm'].includes(tipo) && x && y && x < y) return { tipo, x, y };
  return null;
}

/** Pode ler a sala? (escrever é igual, menos nos Recados da rede.) */
function participa(a, s) {
  switch (s.tipo) {
    case 'rede':
      return a.dono || a.unidades.size > 0;
    case 'uni':
      return a.unidades.has(s.x);
    case 'emp':
      return a.empresas.has(s.x);
    case 'uu':
      return a.porId.has(s.x) && a.porId.has(s.y) && (a.falaPor.has(s.x) || a.falaPor.has(s.y));
    case 'ee':
      return (a.empresasFala.has(s.x) || a.empresasFala.has(s.y)) && empresasAtivas().some((e) => e.id === s.x) && empresasAtivas().some((e) => e.id === s.y);
    case 'dm': {
      if (a.user.id !== s.x && a.user.id !== s.y) return false;
      const outro = s.x === a.user.id ? s.y : s.x;
      return pessoasAlcancaveis(a).some((p) => p.id === outro);
    }
    default:
      return false;
  }
}
const podeEscrever = (a, s) => participa(a, s) && (s.tipo !== 'rede' || a.dono);

/** Nome, linha de baixo e cor de uma sala, do ponto de vista de quem pergunta. */
function descrever(a, s, id) {
  const emp = (eid) => empresasAtivas().find((e) => e.id === eid);
  const uni = (uidd) => a.porId.get(uidd);
  const onde = (u) => (u ? [u.cidade, u.uf].filter(Boolean).join('/') : '');
  switch (s.tipo) {
    case 'rede':
      return { id, tipo: 'rede', titulo: 'Recados da rede', sub: a.dono ? 'Você fala com todo mundo' : 'Avisos do dono para todos', cor: '#111318' };
    case 'uni': {
      const u = uni(s.x);
      return { id, tipo: 'uni', titulo: `Equipe ${u?.nome || ''}`.trim(), sub: [u?.empresa, onde(u)].filter(Boolean).join(' · '), cor: u?.cor || '#64748b' };
    }
    case 'emp': {
      const e = emp(s.x);
      const n = a.todas.filter((u) => u.empresa_id === s.x).length;
      return { id, tipo: 'emp', titulo: e?.nome || 'Empresa', sub: `Todas as ${n} ${n === 1 ? 'unidade' : 'unidades'}`, cor: e?.cor || '#64748b' };
    }
    case 'uu': {
      // A minha primeiro: "Prime Batel ↔ Pampa Palermo".
      const [m, o] = a.falaPor.has(s.x) ? [s.x, s.y] : [s.y, s.x];
      return { id, tipo: 'uu', titulo: `${uni(m)?.nome} ↔ ${uni(o)?.nome}`, sub: [uni(o)?.empresa, onde(uni(o))].filter(Boolean).join(' · '), cor: uni(o)?.cor || '#64748b' };
    }
    case 'ee': {
      const [m, o] = a.empresasFala.has(s.x) ? [s.x, s.y] : [s.y, s.x];
      return { id, tipo: 'ee', titulo: `${emp(m)?.nome} ↔ ${emp(o)?.nome}`, sub: 'Empresa com empresa', cor: emp(o)?.cor || '#64748b' };
    }
    case 'dm': {
      const outro = pessoa(s.x === a.user.id ? s.y : s.x);
      const info = pessoasAlcancaveis(a).find((p) => p.id === outro?.id);
      return { id, tipo: 'dm', titulo: outro?.name || 'Pessoa', sub: info?.onde || '', cor: '#475569' };
    }
  }
}

/** De onde a pessoa está falando, para aparecer embaixo do nome dela. */
function localDoAutor(a, s) {
  if (s.tipo === 'uu') {
    const minha = a.falaPor.has(s.x) ? s.x : s.y;
    return a.porId.get(minha)?.nome || '';
  }
  if (s.tipo === 'ee') {
    const minha = a.empresasFala.has(s.x) ? s.x : s.y;
    return empresasAtivas().find((e) => e.id === minha)?.nome || '';
  }
  if (a.dono) return 'Dono';
  // Na sala da empresa, a unidade dela onde a pessoa está (a aberta agora, se for dessa empresa).
  const candidatas = [...a.unidades].filter((id) => s.tipo !== 'emp' || a.porId.get(id)?.empresa_id === s.x);
  const atual = unidadeDaRequisicao();
  return a.porId.get(candidatas.includes(atual) ? atual : candidatas[0])?.nome || '';
}

function formatar(m, eu) {
  const meu = m.autor_id === eu;
  if (m.apagada_em) return { id: m.id, autorId: m.autor_id, autor: m.autor_nome, local: m.autor_local, texto: '', apagada: true, em: m.criado_em, meu };
  return { id: m.id, autorId: m.autor_id, autor: m.autor_nome, local: m.autor_local, texto: decifrar(m.texto), em: m.criado_em, meu, podeApagar: meu && Date.now() - Date.parse(m.criado_em) < APAGAR_ATE_MS };
}

function salasDaPessoa(a, escopo = null) {
  const ids = new Set(['rede']);
  for (const id of a.unidades) ids.add(`uni:${id}`);
  for (const id of a.empresas) ids.add(`emp:${id}`);
  // Conversas abertas entre unidades, empresas e pessoas: só as que já têm mensagem.
  for (const { sala } of redeDb.prepare("SELECT DISTINCT sala FROM chat_mensagens WHERE sala LIKE 'uu:%' OR sala LIKE 'ee:%' OR sala LIKE ? OR sala LIKE ?").all(`dm:${a.user.id}:%`, `dm:%:${a.user.id}`)) ids.add(sala);
  const naoLidas = new Map(
    redeDb
      .prepare(
        `SELECT m.sala, COUNT(*) n FROM chat_mensagens m
         LEFT JOIN chat_lidos l ON l.sala = m.sala AND l.user_id = ?
         WHERE m.autor_id != ? AND (l.lido_em IS NULL OR m.criado_em > l.lido_em)
         GROUP BY m.sala`
      )
      .all(a.user.id, a.user.id)
      .map((r) => [r.sala, r.n])
  );
  const ultima = redeDb.prepare('SELECT * FROM chat_mensagens WHERE sala = ? ORDER BY criado_em DESC LIMIT 1');
  const out = [];
  for (const id of ids) {
    const s = lerSala(id);
    if (!s || !participa(a, s) || !noEscopo(escopo, s)) continue;
    const u = ultima.get(id);
    out.push({
      ...descrever(a, s, id),
      podeEscrever: podeEscrever(a, s),
      naoLidas: naoLidas.get(id) || 0,
      ultima: u ? { autor: u.autor_id === a.user.id ? 'Você' : u.autor_nome.split(' ')[0], texto: u.apagada_em ? 'mensagem apagada' : decifrar(u.texto).slice(0, 120), em: u.criado_em } : null,
    });
  }
  const peso = { rede: 0, emp: 1, uni: 2 };
  out.sort((x, y) => (y.ultima?.em || '').localeCompare(x.ultima?.em || '') || (peso[x.tipo] ?? 3) - (peso[y.tipo] ?? 3) || x.titulo.localeCompare(y.titulo));
  return out;
}

function logado(req, res) {
  if (req.authType !== 'session' || !req.authUser) {
    res.status(403).json({ error: 'O chat interno é só para quem está logado.' });
    return false;
  }
  return true;
}

export function registerChatInternoRoutes(app) {
  // Lista de salas, com a última mensagem e o que falta ler.
  app.get('/api/rede/chat/salas', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    // "Ver como" não abre as conversas diretas da pessoa vista: são dela (nem o dono lê).
    const salas = salasDaPessoa(a, escopoDaUnidade(req, a)).filter((s) => !req.verComoPor || !String(s.id).startsWith('dm:'));
    res.json({ ok: true, salas, verComo: Boolean(req.verComoPor) });
  });

  // Só o total não lido, para o número no menu (barato, chamado a cada 20 s).
  app.get('/api/rede/chat/nao-lidas', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    res.json({ ok: true, total: salasDaPessoa(a, escopoDaUnidade(req, a)).reduce((n, s) => n + s.naoLidas, 0) });
  });

  // Com quem dá para abrir conversa nova.
  app.get('/api/rede/chat/contatos', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    const e = escopoDaUnidade(req, a);
    // Dentro da unidade, fala em nome dela e conversa com quem trabalha nela (e o dono).
    // "Falar em nome de": só as unidades onde o cargo dá chat com outras unidades.
    const minhas = a.todas.filter((u) => a.falaPor.has(u.id) && (!e || u.id === e.unidade));
    const pessoas = pessoasAlcancaveis(a).filter((p) => !e || p.onde === 'Dono da rede' || pessoaNaUnidade(p.id, e.unidade));
    res.json({
      ok: true,
      minhasUnidades: minhas.map((u) => ({ id: u.id, nome: u.nome, empresa: u.empresa })),
      unidades: a.todas.map((u) => ({ id: u.id, nome: u.nome, empresa: u.empresa, cor: u.cor, cidade: u.cidade, uf: u.uf })),
      minhasEmpresas: empresasAtivas().filter((x) => a.empresasFala.has(x.id) && (!e || x.id === e.empresa)),
      empresas: empresasAtivas(),
      pessoas,
    });
  });

  // Monta o id de uma conversa nova (unidade↔unidade, empresa↔empresa, pessoa↔pessoa) e confere se pode.
  app.post('/api/rede/chat/abrir', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    const { tipo, de, com } = req.body || {};
    let id = null;
    if (tipo === 'pessoa' && com && com !== a.user.id) id = `dm:${par(a.user.id, String(com))}`;
    if (tipo === 'unidade' && de && com && de !== com && a.falaPor.has(String(de))) id = `uu:${par(String(de), String(com))}`;
    if (tipo === 'empresa' && de && com && de !== com && a.empresasFala.has(String(de))) id = `ee:${par(String(de), String(com))}`;
    const s = id && lerSala(id);
    if (!s || !podeEscrever(a, s)) return res.status(403).json({ error: 'Não dá para abrir essa conversa.' });
    res.json({ ok: true, sala: { ...descrever(a, s, id), podeEscrever: true, naoLidas: 0, ultima: null } });
  });

  app.get('/api/rede/chat/salas/:sala/mensagens', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    const id = String(req.params.sala);
    const s = lerSala(id);
    if (!s || !participa(a, s)) return res.status(403).json({ error: 'Você não participa desta conversa.' });
    if (req.verComoPor && id.startsWith('dm:')) {
      req.negadoPor = 'conversa direta no ver como';
      return res.status(403).json({ error: 'Conversa direta é particular: nem no "ver como" dá para abrir.', code: 'VER_COMO_PRIVADO' });
    }
    const depois = typeof req.query.depois === 'string' ? req.query.depois : '';
    const msgs = depois
      ? redeDb.prepare('SELECT * FROM chat_mensagens WHERE sala = ? AND criado_em > ? ORDER BY criado_em LIMIT 500').all(id, depois)
      : redeDb.prepare('SELECT * FROM (SELECT * FROM chat_mensagens WHERE sala = ? ORDER BY criado_em DESC LIMIT 300) ORDER BY criado_em').all(id);
    // Quem olha no "ver como" não marca como lida a mensagem da pessoa vista.
    if ((msgs.length || !depois) && !req.verComoPor) {
      redeDb
        .prepare('INSERT INTO chat_lidos (sala, user_id, lido_em) VALUES (?, ?, ?) ON CONFLICT(sala, user_id) DO UPDATE SET lido_em = excluded.lido_em')
        .run(id, a.user.id, new Date().toISOString());
    }
    res.json({ ok: true, sala: { ...descrever(a, s, id), podeEscrever: podeEscrever(a, s) }, mensagens: msgs.map((m) => formatar(m, a.user.id)) });
  });

  app.post('/api/rede/chat/salas/:sala/mensagens', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    const id = String(req.params.sala);
    const s = lerSala(id);
    if (!s || !participa(a, s)) return res.status(403).json({ error: 'Você não participa desta conversa.' });
    if (!podeEscrever(a, s)) return res.status(403).json({ error: 'Nos recados da rede só o dono escreve.' });
    const texto = String(req.body?.texto || '').replace(/\r\n/g, '\n').trim();
    if (!texto) return res.status(400).json({ error: 'Mensagem vazia.' });
    if (texto.length > MAX_TEXTO) return res.status(400).json({ error: `Mensagem longa demais (até ${MAX_TEXTO} caracteres).` });
    const janela = (envios.get(a.user.id) || []).filter((t) => Date.now() - t < 60_000);
    if (janela.length >= POR_MINUTO) return res.status(429).json({ error: 'Muitas mensagens seguidas. Espere um minuto.' });
    janela.push(Date.now());
    envios.set(a.user.id, janela);
    // Hora sempre crescente na sala, para o "depois=" nunca pular mensagem.
    const ult = redeDb.prepare('SELECT MAX(criado_em) t FROM chat_mensagens WHERE sala = ?').get(id).t;
    let em = new Date().toISOString();
    if (ult && em <= ult) em = new Date(Date.parse(ult) + 1).toISOString();
    const m = { id: uid('msg'), sala: id, autor_id: a.user.id, autor_nome: a.user.name || 'Alguém', autor_local: localDoAutor(a, s), texto: cifrar(texto), criado_em: em };
    redeDb
      .prepare('INSERT INTO chat_mensagens (id, sala, autor_id, autor_nome, autor_local, texto, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(m.id, m.sala, m.autor_id, m.autor_nome, m.autor_local, m.texto, m.criado_em);
    redeDb
      .prepare('INSERT INTO chat_lidos (sala, user_id, lido_em) VALUES (?, ?, ?) ON CONFLICT(sala, user_id) DO UPDATE SET lido_em = excluded.lido_em')
      .run(id, a.user.id, em);
    res.json({ ok: true, mensagem: formatar(m, a.user.id) });
  });

  // Apagar a própria mensagem (até 15 min): o texto sai do banco; fica "mensagem apagada".
  app.post('/api/rede/chat/salas/:sala/mensagens/:id/apagar', (req, res) => {
    if (!logado(req, res)) return;
    const a = alcance(req.authUser);
    const s = lerSala(String(req.params.sala));
    if (!s || !participa(a, s)) return res.status(403).json({ error: 'Você não participa desta conversa.' });
    const m = redeDb.prepare('SELECT * FROM chat_mensagens WHERE id = ? AND sala = ?').get(String(req.params.id), String(req.params.sala));
    if (!m || m.apagada_em) return res.status(404).json({ error: 'Mensagem não encontrada.' });
    if (m.autor_id !== a.user.id) return res.status(403).json({ error: 'Só quem enviou apaga.' });
    if (Date.now() - Date.parse(m.criado_em) > APAGAR_ATE_MS) return res.status(409).json({ error: 'Só dá para apagar nos primeiros 15 minutos.' });
    redeDb.prepare('UPDATE chat_mensagens SET texto = ?, apagada_em = ? WHERE id = ?').run(cifrar(''), new Date().toISOString(), m.id);
    res.json({ ok: true, mensagem: formatar(redeDb.prepare('SELECT * FROM chat_mensagens WHERE id = ?').get(m.id), a.user.id) });
  });
}

/** Para testes: a cifra ida e volta. */
export const cifraDoChat = { cifrar, decifrar };
