// Meu perfil: cada pessoa cuida do que é dela (foto, nome, telefone e assinatura).
// O aviso no WhatsApp continua em /api/avisos/whatsapp (a tela do perfil usa o mesmo).
//
// Vale para a rede inteira (não é por unidade): a foto e o nome aparecem em todas as
// unidades em que a pessoa trabalha. Ninguém mexe no perfil de outra pessoa por aqui;
// cargo, acesso e desligamento continuam em Pessoas e cargos.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { redeDb, ehDono } from './rede.mjs';
import { AVATARS_DIR, MAX_AVATAR_BYTES, detectImageTypeFromMagic } from './garimpo-system.mjs';
import { permissoesNaUnidade, lerCargo } from './permissoes.mjs';
import { conferirSenhaDaPessoa } from './auth-security.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_perfis (
    user_id TEXT PRIMARY KEY,
    foto TEXT,
    telefone TEXT NOT NULL DEFAULT '',
    assinatura TEXT NOT NULL DEFAULT '',
    atualizado_em TEXT NOT NULL
  );
`);

const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const agora = () => new Date().toISOString();
const ARQUIVO_VALIDO = /^profile_[a-f0-9]+\.(png|jpg|webp)$/i;

function linha(userId) {
  return redeDb.prepare('SELECT * FROM rede_perfis WHERE user_id = ?').get(userId) || null;
}

function garantir(userId) {
  if (!linha(userId)) redeDb.prepare('INSERT INTO rede_perfis (user_id, atualizado_em) VALUES (?, ?)').run(userId, agora());
}

/** Foto de cada pessoa (para avatares da equipe, chat, mesa…). */
export function fotosDasPessoas() {
  return redeDb
    .prepare('SELECT p.user_id id, u.name nome, p.foto FROM rede_perfis p JOIN auth_users u ON u.id = p.user_id WHERE p.foto IS NOT NULL AND u.ativo = 1')
    .all();
}

export function fotoDe(userId) {
  return linha(userId)?.foto || null;
}

/** Os cargos da pessoa na unidade aberta (o nome que aparece no perfil). */
function cargosNaUnidade(userId, unidadeId) {
  const u = redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(unidadeId);
  if (!u) return [];
  return redeDb
    .prepare(`SELECT cargo_id FROM rede_acessos WHERE user_id = ? AND ((tipo = 'unidade' AND alvo_id = ?) OR (tipo = 'empresa' AND alvo_id = ?))`)
    .all(userId, unidadeId, u.empresa_id)
    .map((a) => lerCargo(a.cargo_id))
    .filter(Boolean)
    .map((c) => ({ id: c.id, nome: c.nome, icone: c.icone, cor: c.cor }));
}

export function lerPerfil(user, unidadeId) {
  const p = linha(user.id) || {};
  const dono = ehDono(user);
  const perm = dono ? null : permissoesNaUnidade(user.id, unidadeId);
  const unidades = redeDb
    .prepare(
      `SELECT DISTINCT un.id, un.nome FROM rede_unidades un JOIN rede_acessos a ON a.user_id = ?
       AND ((a.tipo = 'unidade' AND a.alvo_id = un.id) OR (a.tipo = 'empresa' AND a.alvo_id = un.empresa_id)) ORDER BY un.nome`
    )
    .all(user.id);
  return {
    id: user.id,
    nome: user.name,
    email: user.email,
    dono,
    foto: p.foto || null,
    telefone: p.telefone || '',
    assinatura: p.assinatura || '',
    cargos: dono ? [{ id: 'dono', nome: 'Dono', icone: 'crown', cor: '#111318' }] : cargosNaUnidade(user.id, unidadeId),
    nivel: dono ? 0 : perm?.nivel ?? null,
    verValores: dono ? true : perm?.verValores !== false,
    unidades,
    criadoEm: redeDb.prepare('SELECT created_at FROM auth_users WHERE id = ?').get(user.id)?.created_at || null,
  };
}

function apagarArquivo(url) {
  const nome = path.basename(String(url || ''));
  if (!ARQUIVO_VALIDO.test(nome)) return;
  try {
    fs.unlinkSync(path.join(AVATARS_DIR, nome));
  } catch {}
}

export function registerPerfilRoutes(app) {
  const so = (req, res) => {
    if (req.authType !== 'session' || !req.authUser) {
      res.status(403).json({ error: 'Disponível só para quem está logado.' });
      return false;
    }
    return true;
  };

  app.get('/api/perfil', (req, res) => {
    if (!so(req, res)) return;
    res.json({ ok: true, perfil: lerPerfil(req.authUser, req.unidadeId) });
  });

  app.patch('/api/perfil', (req, res) => {
    if (!so(req, res)) return;
    const b = req.body || {};
    garantir(req.authUser.id);
    if (b.nome !== undefined) {
      const nome = texto(b.nome, 80);
      if (nome.length < 2) return res.status(400).json({ error: 'O nome precisa de pelo menos 2 letras.' });
      redeDb.prepare('UPDATE auth_users SET name = ?, updated_at = ? WHERE id = ?').run(nome, agora(), req.authUser.id);
    }
    if (b.telefone !== undefined) {
      const tel = texto(b.telefone, 30);
      if (tel && !/^[+\d\s().-]{8,30}$/.test(tel)) return res.status(400).json({ error: 'Telefone inválido.' });
      redeDb.prepare('UPDATE rede_perfis SET telefone = ?, atualizado_em = ? WHERE user_id = ?').run(tel, agora(), req.authUser.id);
    }
    if (b.assinatura !== undefined) {
      redeDb.prepare('UPDATE rede_perfis SET assinatura = ?, atualizado_em = ? WHERE user_id = ?').run(texto(b.assinatura, 300), agora(), req.authUser.id);
    }
    const user = redeDb.prepare('SELECT id, name, email, dono FROM auth_users WHERE id = ?').get(req.authUser.id);
    res.json({ ok: true, perfil: lerPerfil(user, req.unidadeId) });
  });

  // Trocar o e-mail de login: pede a senha atual (quem pegou o computador aberto não troca).
  app.post('/api/perfil/email', (req, res) => {
    if (!so(req, res)) return;
    if (req.verComoPor) return res.status(403).json({ error: 'No "ver como" não dá para mudar o perfil de outra pessoa.' });
    const email = texto(req.body?.email, 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Informe um e-mail válido.' });
    const u = redeDb.prepare('SELECT id, name, email, dono, password_hash FROM auth_users WHERE id = ?').get(req.authUser.id);
    if (!conferirSenhaDaPessoa(req, res, req.body?.senha, u?.password_hash, 'Senha atual incorreta.')) return;
    if (email === u.email) return res.status(400).json({ error: 'Esse já é o seu e-mail.' });
    if (redeDb.prepare('SELECT 1 FROM auth_users WHERE email = ? AND id != ?').get(email, u.id)) return res.status(409).json({ error: 'Já existe outra pessoa com esse e-mail.' });
    redeDb.prepare('UPDATE auth_users SET email = ?, updated_at = ? WHERE id = ?').run(email, agora(), u.id);
    res.json({ ok: true, perfil: lerPerfil({ ...u, email }, req.unidadeId) });
  });

  app.post('/api/perfil/foto', (req, res) => {
    if (!so(req, res)) return;
    const m = String(req.body?.dataUrl || '').trim().match(/^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!m) return res.status(400).json({ error: 'Envie uma imagem PNG, JPEG ou WebP.' });
    const buf = Buffer.from(m[1].replace(/\s+/g, ''), 'base64');
    if (!buf.length) return res.status(400).json({ error: 'Imagem vazia.' });
    if (buf.length > MAX_AVATAR_BYTES) return res.status(413).json({ error: 'A foto pode ter no máximo 2 MB.' });
    const tipo = detectImageTypeFromMagic(buf);
    if (!tipo) return res.status(400).json({ error: 'O arquivo não é uma imagem PNG, JPEG ou WebP de verdade.' });
    fs.mkdirSync(AVATARS_DIR, { recursive: true });
    const nome = `profile_${crypto.randomBytes(10).toString('hex')}.${tipo.ext}`;
    fs.writeFileSync(path.join(AVATARS_DIR, nome), buf, { mode: 0o600 });
    garantir(req.authUser.id);
    apagarArquivo(linha(req.authUser.id)?.foto);
    const url = `/api/uploads/avatars/${nome}`;
    redeDb.prepare('UPDATE rede_perfis SET foto = ?, atualizado_em = ? WHERE user_id = ?').run(url, agora(), req.authUser.id);
    res.json({ ok: true, foto: url });
  });

  app.delete('/api/perfil/foto', (req, res) => {
    if (!so(req, res)) return;
    apagarArquivo(linha(req.authUser.id)?.foto);
    if (linha(req.authUser.id)) redeDb.prepare('UPDATE rede_perfis SET foto = NULL, atualizado_em = ? WHERE user_id = ?').run(agora(), req.authUser.id);
    res.json({ ok: true, foto: null });
  });

  // Fotos da equipe (id → url), para os avatares de todo lado.
  app.get('/api/perfil/fotos', (req, res) => {
    if (!so(req, res)) return;
    res.json({ ok: true, fotos: fotosDasPessoas() });
  });
}
