// Links para o cliente decidir sem login (V2, Fase 3): aprovar uma entrega, aceitar uma negociação, dar uma nota.
//
// - O token é longo e aleatório (32 bytes); vale 30 dias e só decide uma vez.
// - Fica no banco da rede para a página pública achar a unidade certa; o resto fica no banco da unidade.
// - Link só vai na mensagem quando o ZapFlow tem um endereço público (APP_URL ou o do Rastreamento).
//   Em localhost o cliente responde pelo WhatsApp (APROVO / AJUSTE, ACEITO / RECUSO, nota).
import crypto from 'node:crypto';
import { db, uid, unidadeAtualId } from './db.mjs';
import { redeDb } from './rede.mjs';
import { getTrackingConfig } from './tracking.mjs';
import { sendWhatsAppTextUnified } from './whatsapp-dispatcher.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_links_cliente (
    token_hash TEXT PRIMARY KEY,
    unidade_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    cliente_id TEXT NOT NULL,
    criado_em TEXT NOT NULL,
    expira_em TEXT NOT NULL,
    usado_em TEXT
  );
`);

const DIAS_DE_VALIDADE = 30;
// Guardamos só o hash: quem lê o banco não consegue montar o link.
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

export function criarLink({ tipo, refId, clienteId }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const agora = new Date();
  const expira = new Date(agora.getTime() + DIAS_DE_VALIDADE * 86400_000);
  redeDb
    .prepare('INSERT INTO rede_links_cliente (token_hash, unidade_id, tipo, ref_id, cliente_id, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(hash(token), unidadeAtualId(), tipo, refId, clienteId, agora.toISOString(), expira.toISOString());
  return token;
}

/** { unidadeId, tipo, refId, clienteId, usado, expirado } ou null. */
export function lerLink(token) {
  if (!token || String(token).length < 30 || String(token).length > 80) return null;
  const r = redeDb.prepare('SELECT * FROM rede_links_cliente WHERE token_hash = ?').get(hash(token));
  if (!r) return null;
  return { unidadeId: r.unidade_id, tipo: r.tipo, refId: r.ref_id, clienteId: r.cliente_id, usado: Boolean(r.usado_em), expirado: r.expira_em < new Date().toISOString() };
}

export function usarLink(token) {
  return redeDb.prepare('UPDATE rede_links_cliente SET usado_em = ? WHERE token_hash = ? AND usado_em IS NULL').run(new Date().toISOString(), hash(token)).changes > 0;
}

/** Todos os links deste item deixam de valer (ex.: a decisão veio pelo WhatsApp). */
export function encerrarLinksDe(tipo, refId) {
  redeDb.prepare('UPDATE rede_links_cliente SET usado_em = COALESCE(usado_em, ?) WHERE tipo = ? AND ref_id = ? AND unidade_id = ?').run(new Date().toISOString(), tipo, refId, unidadeAtualId());
}

function ehEnderecoLocal(host) {
  return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|0\.0\.0\.0)/i.test(host) || host.endsWith('.local');
}

/** Endereço público do ZapFlow, ou null se só roda na máquina/rede local. */
export function enderecoPublico(req = null) {
  const candidatos = [process.env.APP_URL, getTrackingConfig().publicBaseUrl, req ? `${req.protocol}://${req.get('host')}` : ''];
  for (const c of candidatos) {
    try {
      const u = new URL(String(c || '').trim());
      if (!/^https?:$/.test(u.protocol) || ehEnderecoLocal(u.hostname)) continue;
      return u.origin;
    } catch {}
  }
  return null;
}

export function urlDoLink(token, req = null) {
  const base = enderecoPublico(req);
  return base ? `${base}/c/${token}` : null;
}

/** Manda pelo WhatsApp e guarda na conversa (como mensagem da equipe). Devolve o resultado do envio. */
export async function mandarAoCliente(cliente, texto, { quem = 'ZapFlow', meta = {} } = {}) {
  const wa = await sendWhatsAppTextUnified(cliente.phone, texto).catch((e) => ({ sent: false, reason: e.message }));
  const t = new Date().toISOString();
  db.prepare('INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(uid('msg'), cliente.id, 'human', quem, texto, JSON.stringify({ ...meta, ...wa }), t);
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(t, cliente.id);
  return wa;
}

/** Normaliza a resposta do cliente para comparar palavras (sem acento, minúscula, sem pontuação nas pontas). */
export function normalizar(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^[\s.,!?;:"'*_~-]+|[\s.,!?;:"'*_~-]+$/g, '')
    .trim();
}

export const escapar = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
