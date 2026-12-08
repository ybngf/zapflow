// Números de WhatsApp de cada unidade.
//
// Cada unidade cadastra quantos números quiser. Cada número escolhe o próprio
// jeito de conectar (API oficial da Meta, QR/Baileys, WAHA, Evolution, Z-API,
// UAZAPI), o nome, a cor, se responde sozinho e se assina as mensagens.
//
// Blindagem:
// - Números por QR rodam cada um no próprio processo (wa-worker.mjs), com a
//   sessão numa pasta só dele. Um número que cai, trava ou é bloqueado não
//   derruba os outros, e o processo dele reinicia sozinho.
// - Cada número tem o próprio token de webhook: a mensagem que chega por ele
//   vai para a unidade e o número certos, e só para eles.
// - Os dados do número (tabela, sessão, mídia recebida) ficam na unidade.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { aoAbrirUnidade, comUnidade, db, ehUnidadePrincipal, getSetting, naUnidade, uid, unidadeAtualId } from './db.mjs';
import { ID_UNIDADE_PRINCIPAL } from './rede.mjs';
import { CONNECTION_GROUPS, decryptSecret, encryptSecret } from './garimpo-system.mjs';
import { handleInboundMessage, recordOutgoingFromPhone } from './inbound.mjs';
import { mensagemDaMidia } from './midia-recebida.mjs';
import { transcribeAudio } from './transcribe.mjs';
import { assinaturaEmentaiValida, enviarEmentaiZap } from './ementaizap.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const EM_MEMORIA = process.env.ZAPFLOW_TEST_MEMORY === '1';
// Nos testes, sessões e mídia vão para uma pasta temporária: nunca encostam nas de verdade.
// Nos testes: pasta temporária (ou a que o teste pedir, para conferir os arquivos servidos).
const RAIZ = EM_MEMORIA ? process.env.ZAPFLOW_TESTE_PASTA_WA || fs.mkdtempSync(path.join(os.tmpdir(), 'zapflow-wa-')) : DATA_DIR;
const SESSAO_ANTIGA = path.join(DATA_DIR, 'baileys-auth');
const WORKER = process.env.ZAPFLOW_WA_WORKER || path.join(__dirname, 'wa-worker.mjs');
const COR = /^#[0-9a-fA-F]{6}$/;
const agora = () => new Date().toISOString();
const digitos = (v) => String(v || '').replace(/\D/g, '');

db.exec(`
  CREATE TABLE IF NOT EXISTS wa_numeros (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    cor TEXT NOT NULL DEFAULT '#16a34a',
    provedor TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    telefone TEXT,
    padrao INTEGER NOT NULL DEFAULT 0,
    resposta_automatica INTEGER NOT NULL DEFAULT 1,
    assinar INTEGER NOT NULL DEFAULT 0,
    webhook_token TEXT NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS wa_jids (phone TEXT PRIMARY KEY, jid TEXT NOT NULL, updated_at TEXT NOT NULL);
`);
for (const col of ['wa_numero_id TEXT', 'atendente_id TEXT', 'atendente_nome TEXT', 'atendente_em TEXT']) {
  try {
    db.exec(`ALTER TABLE contacts ADD COLUMN ${col}`);
  } catch {}
}

// ─── Conversa @lid ───────────────────────────────────────────────────────────
// Sem o número real (senderPn), o contato fica com os dígitos do LID e a
// resposta tem que ir para o JID @lid.
export function rememberJid(phone, jid) {
  db.prepare('INSERT INTO wa_jids (phone, jid, updated_at) VALUES (?, ?, ?) ON CONFLICT(phone) DO UPDATE SET jid = excluded.jid, updated_at = excluded.updated_at').run(phone, jid, agora());
}
export function jidForPhone(phone) {
  const clean = digitos(phone);
  return db.prepare('SELECT jid FROM wa_jids WHERE phone = ?').get(clean)?.jid || `${clean}@s.whatsapp.net`;
}

// ─── Provedores e configuração ──────────────────────────────────────────────
export const PROVEDORES = CONNECTION_GROUPS.find((g) => g.id === 'whatsapp').provedores.map((p) => ({ id: p.id, nome: p.nome, oficial: Boolean(p.oficial), qr: p.id === 'baileys', campos: p.campos || [], ondePegar: p.ondePegar || null }));
const provedor = (id) => PROVEDORES.find((p) => p.id === id);
const OBRIGATORIOS = { meta: ['phoneNumberId', 'token'], evolution: ['url', 'apiKey', 'instancia'], zapi: ['instancia', 'token'], uazapi: ['url', 'token'], waha: ['url'], ementaizap: ['apiKey'], baileys: [] };

/** Junta o que veio da tela com o que já estava salvo. Segredo vazio = mantém o atual. Segredos ficam cifrados. */
function montarConfig(prov, entrada = {}, atualCru = {}) {
  const out = {};
  const campos = provedor(prov)?.campos || [];
  // O token foi dado para um servidor: trocou a URL, o token salvo não vai junto.
  const enderecoMudou = campos.some((c) => c.tipo === 'url' && !c.secreto && typeof entrada?.[c.id] === 'string' && entrada[c.id].trim() && entrada[c.id].trim() !== String(atualCru[c.id] ?? ''));
  for (const c of campos) {
    const v = entrada?.[c.id];
    if (c.secreto) {
      if (typeof v === 'string' && v.trim()) out[c.id] = encryptSecret(v.trim().slice(0, 2000));
      else if (atualCru[c.id] && !enderecoMudou) out[c.id] = atualCru[c.id];
    } else if (v !== undefined) {
      out[c.id] = String(v ?? '').trim().slice(0, 500);
    } else if (atualCru[c.id] !== undefined) {
      out[c.id] = atualCru[c.id];
    }
  }
  return out;
}

function configCrua(n) {
  try {
    return JSON.parse(n.config_json || '{}');
  } catch {
    return {};
  }
}

/** Configuração com os segredos abertos. Só para enviar: nunca vai para a tela. */
export function configAberta(n) {
  const cru = configCrua(n);
  const out = {};
  for (const c of provedor(n.provedor)?.campos || []) out[c.id] = c.secreto ? decryptSecret(cru[c.id]) : String(cru[c.id] ?? '');
  return out;
}

function configurado(n) {
  const cfg = configAberta(n);
  return (OBRIGATORIOS[n.provedor] || []).every((k) => cfg[k]);
}

// ─── Leitura ─────────────────────────────────────────────────────────────────
export function listarNumeros({ inativos = false } = {}) {
  return db.prepare(`SELECT * FROM wa_numeros ${inativos ? '' : 'WHERE ativo = 1'} ORDER BY padrao DESC, criado_em`).all();
}
export function lerNumero(id) {
  return db.prepare('SELECT * FROM wa_numeros WHERE id = ?').get(String(id || '')) || null;
}
export function temNumeros() {
  return Boolean(db.prepare('SELECT 1 FROM wa_numeros WHERE ativo = 1 LIMIT 1').get());
}
export function numeroPadrao() {
  return db.prepare('SELECT * FROM wa_numeros WHERE ativo = 1 ORDER BY padrao DESC, criado_em LIMIT 1').get() || null;
}

/** Por qual número falar com este telefone: o da conversa, senão o padrão. */
export function numeroDoTelefone(phone, numeroId = null) {
  if (numeroId) {
    const n = lerNumero(numeroId);
    if (n?.ativo) return n;
  }
  const c = db.prepare('SELECT wa_numero_id FROM contacts WHERE phone = ?').get(digitos(phone));
  const daConversa = c?.wa_numero_id ? lerNumero(c.wa_numero_id) : null;
  return daConversa?.ativo ? daConversa : numeroPadrao();
}

/** O número como a tela vê: sem nenhum segredo. */
export function formatarNumero(n, { comToken = false } = {}) {
  const cru = configCrua(n);
  const p = provedor(n.provedor);
  const config = {};
  const segredos = {};
  for (const c of p?.campos || []) {
    if (c.secreto) segredos[c.id] = Boolean(cru[c.id]);
    else config[c.id] = String(cru[c.id] ?? '');
  }
  const est = processos.get(chave(unidadeAtualId(), n.id));
  const viaQr = n.provedor === 'baileys';
  const status = viaQr ? est?.status || 'disconnected' : configurado(n) ? 'connected' : 'disconnected';
  return {
    id: n.id,
    nome: n.nome,
    cor: n.cor,
    provedor: n.provedor,
    provedorNome: p?.nome || n.provedor,
    oficial: Boolean(p?.oficial),
    telefone: n.telefone || null,
    padrao: Boolean(n.padrao),
    respostaAutomatica: Boolean(n.resposta_automatica),
    assinar: Boolean(n.assinar),
    ativo: Boolean(n.ativo),
    config,
    segredos,
    status,
    qrDataUrl: viaQr ? est?.qrDataUrl || null : null,
    usuario: viaQr ? est?.usuario || null : null,
    erro: viaQr ? est?.erro || null : configurado(n) ? null : 'Preencha os dados de acesso.',
    sessaoSalva: viaQr ? temSessao(unidadeAtualId(), n.id) : false,
    // O token do webhook prova que a mensagem veio do provedor: com ele, qualquer um injeta
    // mensagem "de cliente". Só quem tem acesso total (ou o dono) vê.
    webhook: viaQr || !comToken ? null : comUnidade(`/api/whatsapp/webhook?n=${encodeURIComponent(n.id)}&token=${encodeURIComponent(n.webhook_token)}`),
    webhookOculto: !viaQr && !comToken,
    criadoEm: n.criado_em,
  };
}

// ─── Gravação ────────────────────────────────────────────────────────────────
function validar(entrada, atual = null) {
  const nome = entrada.nome !== undefined ? String(entrada.nome || '').trim().slice(0, 60) : atual?.nome;
  if (!nome || nome.length < 2) return { erro: 'Dê um nome ao número (ex.: Comercial).' };
  const cor = entrada.cor !== undefined ? (COR.test(String(entrada.cor)) ? entrada.cor : null) : atual?.cor;
  if (!cor) return { erro: 'Cor inválida.' };
  const prov = entrada.provedor !== undefined ? String(entrada.provedor) : atual?.provedor;
  if (!provedor(prov)) return { erro: 'Escolha como este número se conecta.' };
  return { nome, cor, prov };
}

export function criarNumero(entrada = {}, { token = null } = {}) {
  const v = validar(entrada);
  if (v.erro) return v;
  const id = uid('wan');
  const t = agora();
  const primeiro = !temNumeros();
  db.prepare(
    `INSERT INTO wa_numeros (id, nome, cor, provedor, config_json, padrao, resposta_automatica, assinar, webhook_token, ativo, criado_em, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    v.nome,
    v.cor,
    v.prov,
    JSON.stringify(montarConfig(v.prov, entrada.config)),
    primeiro || entrada.padrao ? 1 : 0,
    entrada.respostaAutomatica === false ? 0 : 1,
    entrada.assinar ? 1 : 0,
    token || 'zwn_' + crypto.randomBytes(20).toString('hex'),
    t,
    t
  );
  if (entrada.padrao && !primeiro) definirPadrao(id);
  return { numero: lerNumero(id) };
}

export function editarNumero(id, entrada = {}) {
  const atual = lerNumero(id);
  if (!atual) return { erro: 'Número não encontrado.', status: 404 };
  const v = validar(entrada, atual);
  if (v.erro) return v;
  const mudouProvedor = v.prov !== atual.provedor;
  const config = montarConfig(v.prov, entrada.config, mudouProvedor ? {} : configCrua(atual));
  db.prepare('UPDATE wa_numeros SET nome = ?, cor = ?, provedor = ?, config_json = ?, resposta_automatica = ?, assinar = ?, atualizado_em = ? WHERE id = ?').run(
    v.nome,
    v.cor,
    v.prov,
    JSON.stringify(config),
    entrada.respostaAutomatica === undefined ? atual.resposta_automatica : entrada.respostaAutomatica ? 1 : 0,
    entrada.assinar === undefined ? atual.assinar : entrada.assinar ? 1 : 0,
    agora(),
    id
  );
  // Deixou de ser QR: o processo dele para.
  if (mudouProvedor && atual.provedor === 'baileys') pararNumero(unidadeAtualId(), id, { apagarSessao: true });
  return { numero: lerNumero(id) };
}

export function definirPadrao(id) {
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE wa_numeros SET padrao = 0').run();
    db.prepare('UPDATE wa_numeros SET padrao = 1 WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Remove o número: desconecta, apaga a sessão e solta as conversas (o histórico fica). */
export async function removerNumero(id) {
  const n = lerNumero(id);
  if (!n) return { erro: 'Número não encontrado.', status: 404 };
  await pararNumero(unidadeAtualId(), id, { apagarSessao: true });
  db.prepare('UPDATE contacts SET wa_numero_id = NULL WHERE wa_numero_id = ?').run(id);
  db.prepare('DELETE FROM wa_numeros WHERE id = ?').run(id);
  if (n.padrao) {
    const outro = db.prepare('SELECT id FROM wa_numeros WHERE ativo = 1 ORDER BY criado_em LIMIT 1').get();
    if (outro) definirPadrao(outro.id);
  }
  return { ok: true };
}

// ─── Processos dos números por QR ───────────────────────────────────────────
const processos = new Map(); // `${unidade}:${numero}` → estado
const chave = (u, n) => `${u}:${n}`;

export function pastaDaSessao(unidadeId, numeroId) {
  return path.join(RAIZ, 'wa', String(unidadeId).replace(/[^\w-]/g, ''), String(numeroId).replace(/[^\w-]/g, ''));
}
export function temSessao(unidadeId, numeroId) {
  return fs.existsSync(path.join(pastaDaSessao(unidadeId, numeroId), 'creds.json'));
}
/** Mídia recebida: cada unidade na própria pasta (a principal mantém a de sempre). */
export function pastaDeMidia(unidadeId) {
  if (EM_MEMORIA) return path.join(RAIZ, 'media', String(unidadeId).replace(/[^\w-]/g, ''));
  return unidadeId === ID_UNIDADE_PRINCIPAL ? path.join(DATA_DIR, 'media') : path.join(DATA_DIR, 'unidades', String(unidadeId).replace(/[^\w-]/g, ''), 'media');
}

export function estadoDoProcesso(unidadeId, numeroId) {
  const e = processos.get(chave(unidadeId, numeroId));
  return e ? { status: e.status, erro: e.erro, usuario: e.usuario, pid: e.proc?.pid || null, reinicios: e.reinicios } : null;
}

/** Liga o processo do número (se já está ligado, não faz nada). */
export function iniciarNumero(unidadeId, numeroId) {
  const k = chave(unidadeId, numeroId);
  if (processos.get(k)?.proc) return processos.get(k);
  const est = processos.get(k) || { unidadeId, numeroId, status: 'connecting', qrDataUrl: null, usuario: null, erro: null, proc: null, parado: false, saiu: false, pendentes: new Map(), reinicios: 0, seq: 0 };
  est.parado = false;
  est.saiu = false;
  processos.set(k, est);
  abrirProcesso(est);
  return est;
}

function abrirProcesso(est) {
  const proc = fork(WORKER, [], {
    env: { ...process.env, WA_AUTH_DIR: pastaDaSessao(est.unidadeId, est.numeroId), WA_MEDIA_DIR: pastaDeMidia(est.unidadeId), WA_NUMERO_ID: est.numeroId },
    serialization: 'advanced',
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  est.proc = proc;
  est.status = 'connecting';
  proc.on('message', (m) =>
    naUnidade(est.unidadeId, () => tratarMensagemDoProcesso(est, m)).catch?.((err) => console.error('[whatsapp] erro no número', est.numeroId, err?.message || err))
  );
  proc.on('exit', () => {
    if (est.proc !== proc) return;
    est.proc = null;
    for (const [, p] of est.pendentes) p.resolve({ ok: false, erro: 'O número desconectou durante o envio.' });
    est.pendentes.clear();
    if (est.parado || est.saiu) {
      est.status = 'disconnected';
      est.qrDataUrl = null;
      return;
    }
    // Caiu sozinho: só este número reinicia, com espera crescente.
    est.reinicios += 1;
    est.status = 'connecting';
    est.erro = 'A conexão deste número caiu. Reconectando…';
    const espera = Math.min(60_000, 1000 * 2 ** Math.min(est.reinicios, 6));
    setTimeout(() => {
      if (!est.parado && !est.proc && processos.get(chave(est.unidadeId, est.numeroId)) === est) abrirProcesso(est);
    }, espera).unref?.();
  });
}

async function tratarMensagemDoProcesso(est, m) {
  if (m?.tipo === 'status') {
    est.status = m.status;
    est.qrDataUrl = m.status === 'qr' ? m.qrDataUrl || null : null;
    if (m.erro !== undefined) est.erro = m.erro;
    if (m.status === 'connected') {
      est.usuario = m.usuario || null;
      est.erro = null;
      est.reinicios = 0;
      const tel = digitos(String(m.usuario?.id || '').split(':')[0].split('@')[0]);
      if (tel) db.prepare('UPDATE wa_numeros SET telefone = ? WHERE id = ?').run(tel, est.numeroId);
    }
    if (m.saiu) {
      // Sessão encerrada no celular ou número recusado: a sessão velha não serve mais.
      est.saiu = true;
      est.usuario = null;
      fs.rmSync(pastaDaSessao(est.unidadeId, est.numeroId), { recursive: true, force: true });
    }
    return;
  }
  if (m?.tipo === 'resposta') {
    const p = est.pendentes.get(m.id);
    if (p) {
      est.pendentes.delete(m.id);
      p.resolve(m);
    }
    return;
  }
  const numero = lerNumero(est.numeroId);
  if (!numero?.ativo) return;
  if (m?.tipo === 'minha') {
    const phone = m.remoteJid.endsWith('@lid') ? db.prepare('SELECT phone FROM wa_jids WHERE jid = ?').get(m.remoteJid)?.phone : m.remoteJid.replace(/[:@].+$/, '');
    if (phone) recordOutgoingFromPhone({ phone, text: m.texto, waId: m.waId, numeroId: numero.id });
    return;
  }
  if (m?.tipo === 'entrada') await receberDoQr(numero, m);
}

async function receberDoQr(numero, m) {
  if (m.lid) rememberJid(m.telefone, m.remoteJid);
  let texto = String(m.texto || '');
  let meta = {};
  let semTexto = false;
  if (!texto.trim()) {
    const md = m.midia || { kind: 'erro' };
    let transcription = null;
    if (md.kind === 'audio' && md.arquivo && !md.unverified && !md.grandeDemais) {
      try {
        transcription = await transcribeAudio(fs.readFileSync(path.join(pastaDeMidia(unidadeAtualId()), path.basename(md.arquivo))), md.mimetype);
      } catch (err) {
        console.error('[whatsapp] falha ao transcrever áudio:', err?.message || err);
      }
    }
    const r = mensagemDaMidia(md, { transcription });
    texto = r.text;
    meta = r.meta;
    semTexto = !r.hasText;
  }
  await handleInboundMessage({
    phone: m.telefone,
    name: m.nome,
    text: texto,
    waId: m.waId,
    meta,
    skipAutomation: semTexto,
    numeroId: numero.id,
    respostaAutomatica: Boolean(numero.resposta_automatica),
    send: async (text) => {
      const r = await enviarTexto(numero, m.telefone, text, { jid: m.remoteJid });
      return { sent: r.sent, waId: r.waId, reason: r.reason };
    },
  });
}

function pedirAoProcesso(est, cmd, prazoMs = 90_000) {
  return new Promise((resolve) => {
    if (!est?.proc) return resolve({ ok: false, erro: 'Número não conectado.' });
    const id = ++est.seq;
    const timer = setTimeout(() => {
      est.pendentes.delete(id);
      resolve({ ok: false, erro: 'O número não respondeu a tempo.' });
    }, prazoMs);
    timer.unref?.();
    est.pendentes.set(id, { resolve: (r) => (clearTimeout(timer), resolve(r)) });
    try {
      est.proc.send({ ...cmd, id });
    } catch (err) {
      est.pendentes.delete(id);
      clearTimeout(timer);
      resolve({ ok: false, erro: err?.message || 'Falha ao falar com o número.' });
    }
  });
}

/** Para o processo do número. Com apagarSessao, sai do WhatsApp e apaga a sessão salva. */
export async function pararNumero(unidadeId, numeroId, { apagarSessao = false } = {}) {
  const k = chave(unidadeId, numeroId);
  const est = processos.get(k);
  if (est) {
    est.parado = true;
    const proc = est.proc;
    if (proc) {
      const saiu = new Promise((r) => proc.once('exit', r));
      try {
        proc.send({ tipo: 'sair', apagarSessao });
      } catch {}
      const t = setTimeout(() => proc.kill('SIGKILL'), 4000);
      await saiu;
      clearTimeout(t);
    }
    est.status = 'disconnected';
    est.qrDataUrl = null;
    est.usuario = null;
    est.erro = null;
  }
  if (apagarSessao) fs.rmSync(pastaDaSessao(unidadeId, numeroId), { recursive: true, force: true });
  return { ok: true };
}

/** Para todos os números de uma unidade (unidade arquivada). */
export async function pararUnidade(unidadeId) {
  await Promise.all([...processos.values()].filter((e) => e.unidadeId === unidadeId).map((e) => pararNumero(unidadeId, e.numeroId)));
}

/** Ao subir o servidor: reconecta os números por QR que têm sessão salva. */
export function retomarNumerosDaUnidade(unidadeId) {
  return naUnidade(unidadeId, () => {
    for (const n of listarNumeros()) if (n.provedor === 'baileys' && temSessao(unidadeId, n.id)) iniciarNumero(unidadeId, n.id);
  });
}

/** Só nos testes: manda um comando direto ao processo de um número. */
export function _comandoParaTeste(unidadeId, numeroId, cmd, prazoMs = 2000) {
  return pedirAoProcesso(processos.get(chave(unidadeId, numeroId)), cmd, prazoMs);
}

// ─── Envio ──────────────────────────────────────────────────────────────────
/** Envio por API HTTP (Meta, Evolution, Z-API, UAZAPI, WAHA). */
export async function enviarPorApi(prov, cfg, phone, text) {
  const digits = digitos(phone);
  const falha = (reason) => ({ sent: false, provider: prov, reason });
  const pedir = async (url, opts, nome) => {
    const resp = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) return falha(json?.error?.message || `${nome} HTTP ${resp.status}`);
    return { sent: true, provider: prov, official: prov === 'meta', messageId: json?.messages?.[0]?.id || null, waId: json?.messages?.[0]?.id || null };
  };
  try {
    if (prov === 'meta') {
      if (!cfg.phoneNumberId || !cfg.token) return falha('API Oficial da Meta não configurada (Phone Number ID ou Token ausente).');
      return await pedir(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: digits, type: 'text', text: { preview_url: false, body: String(text) } }),
        },
        'Meta Cloud API'
      );
    }
    if (prov === 'evolution') {
      if (!cfg.url || !cfg.apiKey || !cfg.instancia) return falha('Evolution API incompleta.');
      return await pedir(`${cfg.url.replace(/\/+$/, '')}/message/sendText/${encodeURIComponent(cfg.instancia)}`, { method: 'POST', headers: { apikey: cfg.apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ number: digits, text: String(text) }) }, 'Evolution');
    }
    if (prov === 'zapi') {
      if (!cfg.instancia || !cfg.token) return falha('Z-API incompleta.');
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.clientToken) headers['Client-Token'] = cfg.clientToken;
      return await pedir(`https://api.z-api.io/instances/${encodeURIComponent(cfg.instancia)}/token/${encodeURIComponent(cfg.token)}/send-text`, { method: 'POST', headers, body: JSON.stringify({ phone: digits, message: String(text) }) }, 'Z-API');
    }
    if (prov === 'uazapi') {
      if (!cfg.url || !cfg.token) return falha('UAZAPI incompleta.');
      return await pedir(`${cfg.url.replace(/\/+$/, '')}/send/text`, { method: 'POST', headers: { token: cfg.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ number: digits, text: String(text) }) }, 'UAZAPI');
    }
    if (prov === 'ementaizap') return await enviarEmentaiZap(cfg, digits, text);
    if (prov === 'waha') {
      if (!cfg.url) return falha('WAHA não configurado.');
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers['X-Api-Key'] = cfg.apiKey;
      return await pedir(`${cfg.url.replace(/\/+$/, '')}/api/sendText`, { method: 'POST', headers, body: JSON.stringify({ session: cfg.session || 'default', chatId: `${digits}@c.us`, text: String(text) }) }, 'WAHA');
    }
  } catch (err) {
    return falha(err?.message || 'Erro de rede.');
  }
  return falha('Provedor desconhecido.');
}

/** Manda texto por um número. Nunca lança: devolve { sent, reason }. */
export async function enviarTexto(numero, phone, text, { typing = true, jid = null } = {}) {
  if (!numero) return { sent: false, reason: 'Nenhum número de WhatsApp cadastrado nesta unidade.' };
  if (numero.provedor !== 'baileys') return { ...(await enviarPorApi(numero.provedor, configAberta(numero), phone, text)), numeroId: numero.id };
  const est = processos.get(chave(unidadeAtualId(), numero.id));
  if (!est?.proc || est.status !== 'connected') return { sent: false, provider: 'baileys', numeroId: numero.id, reason: `O número "${numero.nome}" não está conectado (mensagem salva na conversa).` };
  const r = await pedirAoProcesso(est, { tipo: 'enviar', jid: jid || jidForPhone(phone), conteudo: { text: String(text) }, digitacao: typing ? String(text).length : -1 });
  return r.ok ? { sent: true, provider: 'baileys', numeroId: numero.id, waId: r.waId || null } : { sent: false, provider: 'baileys', numeroId: numero.id, reason: r.erro };
}

/** Áudio (mensagem de voz). Só os números por QR mandam áudio por enquanto. */
export async function enviarAudio(numero, phone, filePath) {
  if (!numero) return { sent: false, reason: 'Nenhum número de WhatsApp cadastrado nesta unidade.' };
  if (numero.provedor !== 'baileys') return { sent: false, numeroId: numero.id, reason: `Áudio ainda não sai por ${provedor(numero.provedor)?.nome || numero.provedor} (salvo na conversa).` };
  const est = processos.get(chave(unidadeAtualId(), numero.id));
  if (!est?.proc || est.status !== 'connected') return { sent: false, numeroId: numero.id, reason: `O número "${numero.nome}" não está conectado (áudio salvo na conversa).` };
  const r = await pedirAoProcesso(est, { tipo: 'enviar', jid: jidForPhone(phone), conteudo: { audio: fs.readFileSync(filePath), mimetype: 'audio/mpeg', ptt: true }, digitacao: 40, presenca: 'recording' });
  return r.ok ? { sent: true, numeroId: numero.id, waId: r.waId || null } : { sent: false, numeroId: numero.id, reason: r.erro };
}

// ─── Webhook ────────────────────────────────────────────────────────────────
function tokenIgual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
/** O número dono deste webhook (pelo id e token da URL). */
export function numeroDoWebhook(numeroId, token) {
  const n = numeroId ? lerNumero(numeroId) : null;
  if (n?.ativo && tokenIgual(token, n.webhook_token)) return n;
  // URL sem ?n= (cadastrada antes dos números): acha pelo token.
  if (!numeroId && token) return listarNumeros().find((x) => tokenIgual(token, x.webhook_token)) || null;
  return null;
}
/** Número da Meta cujo App Secret assina este corpo. */
export function numeroMetaAssinado(corpoCru, assinatura) {
  if (!assinatura) return null;
  for (const n of listarNumeros().filter((x) => x.provedor === 'meta')) {
    const cfg = configAberta(n);
    if (!cfg.appSecret) continue;
    const esperado = 'sha256=' + crypto.createHmac('sha256', cfg.appSecret).update(corpoCru).digest('hex');
    if (tokenIgual(assinatura, esperado)) return n;
  }
  return null;
}
/** Número do Ementai Zap cujo segredo assina este pedido. */
export function numeroEmentaiAssinado(req) {
  return listarNumeros().find((n) => n.provedor === 'ementaizap' && assinaturaEmentaiValida(req, configAberta(n).webhookSecret)) || null;
}
export function numeroMetaPorVerifyToken(token) {
  return listarNumeros().find((n) => n.provedor === 'meta' && configAberta(n).verifyToken && configAberta(n).verifyToken === token) || null;
}

// ─── Migração da configuração antiga ────────────────────────────────────────
// Unidade que já usava o WhatsApp (um provedor só, em Conexões) ganha o
// primeiro número com a mesma configuração, o mesmo token de webhook e, no
// caso do QR da unidade principal, uma cópia da sessão salva.
aoAbrirUnidade(() => {
  if (db.prepare('SELECT 1 FROM wa_numeros LIMIT 1').get()) return;
  const store = getSetting('garimpo_connections', {}) || {};
  const salvos = store.providers?.whatsapp || {};
  const unidadeId = unidadeAtualId();
  const temQr = !EM_MEMORIA && ehUnidadePrincipal() && fs.existsSync(path.join(SESSAO_ANTIGA, 'creds.json'));
  const ativo = store.active?.whatsapp || (salvos.meta?.phoneNumberId && salvos.meta?.token ? 'meta' : temQr ? 'baileys' : null);
  if (!ativo) return;
  if (ativo !== 'baileys' && !(OBRIGATORIOS[ativo] || []).every((k) => salvos[ativo]?.[k])) return;
  if (ativo === 'baileys' && !temQr) return;
  const id = uid('wan');
  const t = agora();
  const token = String(getSetting('webhook_token', '') || '') || 'zwn_' + crypto.randomBytes(20).toString('hex');
  db.prepare(
    `INSERT INTO wa_numeros (id, nome, cor, provedor, config_json, padrao, resposta_automatica, assinar, webhook_token, ativo, criado_em, atualizado_em)
     VALUES (?, 'WhatsApp principal', '#16a34a', ?, ?, 1, 1, 0, ?, 1, ?, ?)`
  ).run(id, ativo, JSON.stringify(ativo === 'baileys' ? {} : salvos[ativo]), token, t, t);
  if (ativo === 'baileys') fs.cpSync(SESSAO_ANTIGA, pastaDaSessao(unidadeId, id), { recursive: true });
  console.log(`[whatsapp] configuração antiga virou o número "WhatsApp principal" (${ativo}).`);
});
