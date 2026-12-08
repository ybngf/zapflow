// Entrada única de mensagens do WhatsApp (Baileys/QR e API oficial/webhook).
// Salva o contato e a mensagem, roda a resposta automática por regras
// (palavra-chave, boas-vindas, fora do horário) e, se nada bater, a IA.
import { db, getSetting, setSetting, uid, unidadeAtualId, naUnidade } from './db.mjs';
import { processIncomingMessage } from './ai.mjs';

const FUSO = 'America/Sao_Paulo';

// Busca rápida pelo id da mensagem no WhatsApp, para ignorar reentregas.
db.exec("CREATE INDEX IF NOT EXISTS idx_messages_wa_id ON messages (json_extract(meta_json, '$.waId'))");

// Até quando as respostas automáticas (regras e IA) ficam pausadas neste contato.
try {
  db.exec('ALTER TABLE contacts ADD COLUMN ai_paused_until TEXT');
} catch {}

export const AUTO_REPLY_DEFAULTS = {
  enabled: true,
  aiFallback: true,
  cooldownMin: 60,
  // Quando um atendente responde, a automação para neste contato por esse tempo (0 = não pausa).
  humanPauseHours: 12,
  // Espera o cliente parar de digitar antes de a IA responder (0 = responde cada mensagem na hora).
  aiDebounceSec: 8,
  welcome: {
    enabled: true,
    text: 'Oi, {nome}! 👋 Recebemos sua mensagem e já vamos te atender. Enquanto isso, me conta: como posso te ajudar?',
  },
  away: {
    enabled: false,
    start: '08:00',
    end: '18:00',
    days: [1, 2, 3, 4, 5],
    text: 'Oi, {nome}! Nosso horário é de seg a sex, 08h às 18h. Deixa sua mensagem que respondemos assim que abrir. 🙏',
  },
  // Modelo do botão "Follow-up" da conversa. Com chave de IA, ele serve de base para a IA escrever.
  followup: {
    text: 'Oi, {nome}! Lembrei do que conversamos sobre {assunto}. Consegui separar um horário rápido essa semana para te mostrar como resolvemos isso. Faz sentido para você?',
  },
  keywords: [
    { id: 'kw_preco', words: 'preço, valor, quanto custa', reply: 'Oi, {nome}! Já te passo os valores. Qual produto/serviço você quer saber?', enabled: true },
  ],
};

export function getAutoReplyConfig() {
  const cur = getSetting('auto_reply_rules', {}) || {};
  return {
    ...AUTO_REPLY_DEFAULTS,
    ...cur,
    welcome: { ...AUTO_REPLY_DEFAULTS.welcome, ...(cur.welcome || {}) },
    away: { ...AUTO_REPLY_DEFAULTS.away, ...(cur.away || {}) },
    followup: { ...AUTO_REPLY_DEFAULTS.followup, ...(cur.followup || {}) },
    keywords: Array.isArray(cur.keywords) ? cur.keywords : AUTO_REPLY_DEFAULTS.keywords,
  };
}

export function saveAutoReplyConfig(input = {}) {
  const base = getAutoReplyConfig();
  const next = {
    enabled: input.enabled ?? base.enabled,
    aiFallback: input.aiFallback ?? base.aiFallback,
    cooldownMin: Math.max(0, Number(input.cooldownMin ?? base.cooldownMin) || 0),
    humanPauseHours: Math.max(0, Math.min(720, Number(input.humanPauseHours ?? base.humanPauseHours) || 0)),
    aiDebounceSec: Math.max(0, Math.min(60, Number(input.aiDebounceSec ?? base.aiDebounceSec) || 0)),
    welcome: { ...base.welcome, ...(input.welcome || {}) },
    away: { ...base.away, ...(input.away || {}) },
    followup: { text: String(input.followup?.text ?? base.followup.text).trim() || AUTO_REPLY_DEFAULTS.followup.text },
    keywords: (Array.isArray(input.keywords) ? input.keywords : base.keywords)
      .map((k) => ({
        id: k.id || uid('kw'),
        words: String(k.words || '').trim(),
        reply: String(k.reply || '').trim(),
        enabled: k.enabled !== false,
      }))
      .filter((k) => k.words && k.reply),
  };
  setSetting('auto_reply_rules', next);
  return next;
}

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

function nowParts() {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { day: dias[p.weekday], minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export function isOutsideHours(away) {
  const { day, minutes } = nowParts();
  if (!away.days?.includes(day)) return true;
  const ini = toMin(away.start);
  const fim = toMin(away.end);
  return ini <= fim ? minutes < ini || minutes >= fim : minutes < ini && minutes >= fim;
}

/** Decide qual regra responde. Retorna { kind, text } ou null. */
export function pickRuleReply({ text, name, isNew, lastAutoAt }) {
  const cfg = getAutoReplyConfig();
  if (!cfg.enabled) return null;
  const primeiro = String(name || '').split(' ')[0] || '';
  const fill = (t) => String(t).replaceAll('{nome}', primeiro).trim();
  const t = norm(text);

  for (const k of cfg.keywords) {
    if (k.enabled === false) continue;
    const words = k.words.split(',').map(norm).map((w) => w.trim()).filter(Boolean);
    if (words.some((w) => t.includes(w))) return { kind: 'palavra-chave', text: fill(k.reply) };
  }

  const emCooldown = lastAutoAt && Date.now() - lastAutoAt < cfg.cooldownMin * 60_000;
  if (cfg.away.enabled && isOutsideHours(cfg.away) && !emCooldown) return { kind: 'fora-do-horario', text: fill(cfg.away.text) };
  if (cfg.welcome.enabled && isNew) return { kind: 'boas-vindas', text: fill(cfg.welcome.text) };
  return null;
}

const lastAuto = new Map(); // contactId -> timestamp da última automática de horário

// Envia sem derrubar o fluxo, mas devolve o resultado (o erro não some).
async function sendSafely(send, text) {
  try {
    return (await send(text)) || {};
  } catch (err) {
    console.error('[inbound] falha ao enviar resposta:', err?.message || err);
    return { sent: false, reason: err?.message || 'Erro ao enviar.' };
  }
}

// Grava na mensagem se ela saiu pelo WhatsApp: a conversa mostra "não enviada" em vez de ✓.
// O waId fica junto: quando a mensagem volta como "enviada pelo celular", é reconhecida e ignorada.
function recordSendResult(messageId, result) {
  if (!messageId) return;
  const sent = Boolean(result.sent ?? result.sentViaWhatsApp);
  db.prepare("UPDATE messages SET meta_json = json_set(meta_json, '$.sent', json(?), '$.reason', ?, '$.waId', ?) WHERE id = ?").run(
    sent ? 'true' : 'false',
    sent ? null : result.reason || 'Não enviada pelo WhatsApp.',
    result.waId || null,
    messageId
  );
}

/**
 * Mensagem que o atendente mandou direto do celular (fora do ZapFlow). Entra na conversa como
 * resposta humana e pausa a automação neste contato, como quando se responde pelo ZapFlow.
 * Só para contato que já existe: conversa pessoal do número não vira lead.
 * @param {{ phone: string, text: string, waId?: string }} input
 */
export function recordOutgoingFromPhone({ phone, text, waId, numeroId = null }) {
  const clean = String(phone || '').replace(/\D/g, '');
  const body = String(text || '').trim();
  if (!clean || !body) return null;
  if (waId && db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json, '$.waId') = ? LIMIT 1").get(waId)) {
    return { duplicate: true };
  }
  const contact = db.prepare('SELECT * FROM contacts WHERE phone = ?').get(clean);
  if (!contact) return { ignored: true };
  const now = new Date().toISOString();
  const id = uid('msg');
  db.prepare(
    "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'human', 'Celular', ?, ?, ?)"
  ).run(id, contact.id, body, JSON.stringify({ waId: waId || null, fromPhone: true, sent: true, ...(numeroId ? { numeroId } : {}) }), now);
  db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
  pauseAutomation(contact.id);
  return { contactId: contact.id, messageId: id };
}

/** Atendente assumiu a conversa: regras e IA param de responder este contato por `hours` horas. */
export function pauseAutomation(contactId, hours = getAutoReplyConfig().humanPauseHours) {
  const h = Number(hours) || 0;
  if (h <= 0) return null;
  const until = new Date(Date.now() + h * 3600_000).toISOString();
  db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE id = ?').run(until, contactId);
  return until;
}

/** Devolve a conversa para a automação. */
export function resumeAutomation(contactId) {
  db.prepare('UPDATE contacts SET ai_paused_until = NULL WHERE id = ?').run(contactId);
}

export function isAutomationPaused(contact) {
  return Boolean(contact?.ai_paused_until && Date.parse(contact.ai_paused_until) > Date.now());
}

// Cliente que manda várias mensagens seguidas ("oi" / "tudo bem?" / "quanto custa?") recebe UMA
// resposta da IA, depois de ficar aiDebounceSec sem mandar nada. Cada mensagem nova adia a resposta;
// a IA lê o histórico, então vê todas.
// Limite: fica em memória (um processo só); se o servidor reiniciar durante a espera, essa resposta não sai.
const aiTurn = new Map(); // contactId -> número da última mensagem que agendou resposta

async function replyWithAi(contactId, text, send) {
  // Atendente assumiu durante a espera: a IA não responde por cima dele.
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
  if (isAutomationPaused(contact)) return null;
  const reply = await processIncomingMessage(contactId, pendingClientText(contactId) || text, { live: true }); // já salva a mensagem da IA
  if (reply?.replyText) recordSendResult(reply.messageId, await sendSafely(send, reply.replyText));
  return reply;
}

// Tudo o que o cliente mandou desde a última resposta (nossa ou do atendente), numa mensagem só:
// a IA, a origem do lead e a detecção de intenção ("quanto custa?") veem a sequência inteira.
function pendingClientText(contactId) {
  const rows = db
    .prepare('SELECT sender, body FROM messages WHERE contact_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20')
    .all(contactId);
  const burst = [];
  for (const r of rows) {
    if (r.sender !== 'client') break;
    burst.unshift(String(r.body || '').trim());
  }
  return burst.filter(Boolean).join('\n');
}

function scheduleAiReply(contactId, text, send, waitMs) {
  const chaveTurno = `${unidadeAtualId()}:${contactId}`; // ids se repetem entre unidades
  const ticket = (aiTurn.get(chaveTurno) || 0) + 1;
  aiTurn.set(chaveTurno, ticket);
  setTimeout(async () => {
    if (aiTurn.get(chaveTurno) !== ticket) return; // chegou mensagem mais nova: ela responde
    try {
      await replyWithAi(contactId, text, send);
    } catch (err) {
      console.error('[inbound] falha na resposta da IA:', err?.message || err);
    }
  }, waitMs);
}

// Respostas que o sistema pediu ao cliente (APROVO / AJUSTE, ACEITO / RECUSO, nota de 0 a 10).
// Cada intérprete devolve null (não é com ele) ou { tipo, resposta } (tratou; resposta = confirmação ao cliente).
const interpretes = [];
export function aoResponderAoSistema(fn) {
  interpretes.push(fn);
}

// Quem quer saber que chegou mensagem de cliente (ex.: a distribuição automática do atendimento).
const aoChegar = [];
export function aoChegarMensagemDeCliente(fn) {
  aoChegar.push(fn);
}

/**
 * @param {{ phone: string, name?: string, text: string, waId?: string, send: (text: string) => Promise<any>, meta?: object, skipAutomation?: boolean }} input
 */
function encaminharTransferidos() {
  try {
    return Boolean(lerAjusteTransferencia('transferencia.encaminhar_mensagens'));
  } catch {
    return true;
  }
}
let lerAjusteTransferencia = () => true;
import('./ajustes.mjs').then((m) => (lerAjusteTransferencia = m.lerAjuste)).catch(() => {});

export async function handleInboundMessage({ phone, name, text, waId, send, meta = {}, skipAutomation = false, numeroId = null, respostaAutomatica = true, saltos = 0 }) {
  const clean = String(phone || '').replace(/\D/g, '');
  const body = String(text || '').trim();
  if (!clean || !body) return null;
  // A Meta reenvia o webhook quando não recebe 200 a tempo, e o Baileys pode reentregar
  // mensagens ao reconectar: a mesma mensagem não pode ser salva nem respondida duas vezes.
  if (waId && db.prepare("SELECT 1 FROM messages WHERE json_extract(meta_json, '$.waId') = ? LIMIT 1").get(waId)) {
    return { duplicate: true };
  }
  const now = new Date().toISOString();

  let contact = db.prepare('SELECT * FROM contacts WHERE phone = ?').get(clean);
  // Cliente transferido para outra unidade: a conversa nova vai para lá (V2). Aqui fica só o registro.
  if (contact?.transferido_para && saltos < 3 && encaminharTransferidos()) {
    const { idsDasUnidadesAtivas } = await import('./rede.mjs');
    if (idsDasUnidadesAtivas().includes(contact.transferido_para)) {
      db.prepare(
        "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'client', NULL, ?, ?, ?)"
      ).run(uid('msg'), contact.id, body, JSON.stringify({ ...(waId ? { waId } : {}), ...meta, encaminhadaPara: contact.transferido_para_nome }), now);
      db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
      const destino = contact.transferido_para;
      const deOnde = unidadeAtualId();
      const r = await naUnidade(destino, () =>
        handleInboundMessage({ phone: clean, name, text: body, waId: null, send, meta: { ...meta, ...(waId ? { waIdOrigem: waId } : {}), veioPelaUnidade: deOnde }, skipAutomation, numeroId: null, respostaAutomatica, saltos: saltos + 1 })
      );
      return { ...(r || {}), encaminhada: destino };
    }
  }
  const isNew = !contact;
  if (!contact) {
    const cid = uid('cnt');
    db.prepare(
      "INSERT INTO contacts (id, name, phone, stage, niche, deal_value, dossier_json, last_message_at, created_at) VALUES (?, ?, ?, 'novo', 'geral', 0, '{}', ?, ?)"
    ).run(cid, name || `Lead ${clean.slice(-4)}`, clean, now, now);
    contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(cid);
  } else {
    db.prepare('UPDATE contacts SET last_message_at = ? WHERE id = ?').run(now, contact.id);
    // Lead criado por um site sem assinatura: o nome foi digitado por qualquer um. Quando a
    // pessoa escreve de verdade, vale o nome do WhatsApp dela (e a resposta não usa o outro).
    let dossie = {};
    try {
      dossie = JSON.parse(contact.dossier_json || '{}') || {};
    } catch {}
    if (dossie.nomeNaoConferido) {
      const { nomeNaoConferido: _x, ...resto } = dossie;
      const nomeReal = String(name || '').trim().slice(0, 80) || `Lead ${clean.slice(-4)}`;
      db.prepare('UPDATE contacts SET name = ?, dossier_json = ? WHERE id = ?').run(nomeReal, JSON.stringify(resto), contact.id);
      contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contact.id);
    }
  }
  // A conversa fica no número por onde o cliente escreveu: a resposta sai por ele.
  if (numeroId) db.prepare('UPDATE contacts SET wa_numero_id = ? WHERE id = ?').run(numeroId, contact.id);

  db.prepare(
    "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'client', NULL, ?, ?, ?)"
  ).run(uid('msg'), contact.id, body, JSON.stringify({ ...(waId ? { waId } : {}), ...(numeroId ? { numeroId } : {}), ...meta }), now);
  for (const fn of aoChegar) {
    try {
      fn(contact.id);
    } catch (err) {
      console.error('[inbound] aviso de mensagem nova:', err?.message || err);
    }
  }

  // O cliente respondeu algo que o sistema perguntou (aprovação, aceite, nota): registra antes de qualquer automação.
  // Vale mesmo com um atendente na conversa: é a decisão do cliente, não uma conversa.
  for (const fn of interpretes) {
    let r = null;
    try {
      r = await fn({ contactId: contact.id, texto: body });
    } catch (err) {
      console.error('[inbound] resposta do cliente:', err?.message || err);
    }
    if (!r) continue;
    if (r.resposta && respostaAutomatica && !skipAutomation) {
      const mid = uid('msg');
      db.prepare("INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'ZapFlow', ?, ?, ?)").run(
        mid, contact.id, r.resposta, JSON.stringify({ automatica: true, resposta: r.tipo }), new Date().toISOString()
      );
      recordSendResult(mid, await sendSafely(send, r.resposta));
    }
    return { contactId: contact.id, respostaAoSistema: r.tipo };
  }

  // Número com a resposta automática desligada: só atendente responde.
  if (!respostaAutomatica) return { contactId: contact.id, skipped: true, manual: true };

  // Mídia sem texto (áudio sem transcrição, foto sem legenda): fica salva para o atendente, sem resposta automática.
  if (skipAutomation) return { contactId: contact.id, skipped: true };

  // Conversa com um atendente: a mensagem fica salva, mas nada responde por cima dele.
  if (isAutomationPaused(contact)) return { contactId: contact.id, paused: true };

  const rule = pickRuleReply({ text: body, name: contact.name, isNew, lastAutoAt: lastAuto.get(`${unidadeAtualId()}:${contact.id}`) });
  if (rule) {
    if (rule.kind === 'fora-do-horario') lastAuto.set(`${unidadeAtualId()}:${contact.id}`, Date.now());
    const ruleMsgId = uid('msg');
    db.prepare(
      "INSERT INTO messages (id, contact_id, sender, agent_name, body, meta_json, created_at) VALUES (?, ?, 'ai', 'Resposta automática', ?, ?, ?)"
    ).run(ruleMsgId, contact.id, rule.text, JSON.stringify({ automatica: true, regra: rule.kind }), new Date().toISOString());
    recordSendResult(ruleMsgId, await sendSafely(send, rule.text));
    // Boas-vindas não bloqueia a IA; palavra-chave e fora do horário sim.
    if (rule.kind !== 'boas-vindas') return { contactId: contact.id, rule };
  }

  const cfg = getAutoReplyConfig();
  const aiCfg = getSetting('ai_config', {});
  if (cfg.aiFallback && aiCfg.autoReply !== false) {
    const waitMs = Math.max(0, Number(cfg.aiDebounceSec) || 0) * 1000;
    if (waitMs > 0) {
      scheduleAiReply(contact.id, body, send, waitMs);
      return { contactId: contact.id, rule, aiScheduled: true };
    }
    const reply = await replyWithAi(contact.id, body, send);
    return { contactId: contact.id, rule, ai: Boolean(reply?.replyText) };
  }
  return { contactId: contact.id, rule };
}
