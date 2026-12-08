import crypto from 'crypto';
import { getSetting, setSetting, comUnidade } from './db.mjs';
import { getDecryptedConnectionConfig } from './garimpo-system.mjs';
import { getWhatsAppStatus } from './baileys.mjs';
import {
  enviarPorApi,
  enviarTexto,
  formatarNumero,
  listarNumeros,
  numeroDoTelefone,
  numeroDoWebhook,
  numeroEmentaiAssinado,
  numeroMetaAssinado,
  numeroMetaPorVerifyToken,
  numeroPadrao,
  temNumeros,
  configAberta,
} from './wa-numeros.mjs';
import { assinaturaEmentaiValida, ehEnvelopeEmentai, lerMensagemEmentai, statusEmentaiZap } from './ementaizap.mjs';

// Segredo do webhook: vai na URL cadastrada no gateway (?token=) ou no header X-ZapFlow-Token.
// Sem ele (ou sem a assinatura da Meta), qualquer um que alcançasse o servidor injetava mensagens
// e fazia o número conectado responder para qualquer telefone.
export function getWebhookToken() {
  let t = String(getSetting('webhook_token', '') || '');
  if (!t) {
    t = 'zwh_' + crypto.randomBytes(20).toString('hex');
    setSetting('webhook_token', t);
  }
  return t;
}

function hasValidWebhookToken(req) {
  const provided = String(req.query?.token || req.headers['x-zapflow-token'] || '');
  const t = getWebhookToken();
  const a = Buffer.from(provided);
  const b = Buffer.from(t);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cleanDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/** Botão Testar de Conexões: usa o que está salvo lá. */
export function getEmentaiZapStatus() {
  return statusEmentaiZap(getDecryptedConnectionConfig('whatsapp', 'ementaizap'));
}

export function getActiveWhatsAppProvider() {
  const store = getSetting('garimpo_connections', {}) || {};
  const explicit = store.active?.whatsapp;
  if (explicit) return explicit;
  const metaCfg = getDecryptedConnectionConfig('whatsapp', 'meta');
  if (metaCfg.phoneNumberId && metaCfg.token) return 'meta';
  return 'baileys';
}

export async function sendWhatsAppTextUnified(phone, text, opts = {}) {
  const digits = cleanDigits(phone);
  if (!digits || !text) return { sent: false, reason: 'Telefone ou mensagem vazios.' };

  // Unidade com números cadastrados: sai pelo número da conversa (ou o padrão).
  if (temNumeros()) {
    const r = await enviarTexto(numeroDoTelefone(digits, opts.numeroId || null), digits, text, opts);
    return { ...r, official: r.provider === 'meta' };
  }

  // Configuração antiga (um provedor só, em Conexões).
  const provider = getActiveWhatsAppProvider();
  if (provider === 'baileys') return { sent: false, provider: 'baileys', official: false, reason: 'WhatsApp não conectado (salvo na inbox local).' };
  return enviarPorApi(provider, getDecryptedConnectionConfig('whatsapp', provider), digits, text);
}

export function getWhatsAppStatusUnified() {
  const base = getWhatsAppStatus();
  if (temNumeros()) {
    const padrao = numeroPadrao();
    const numeros = listarNumeros().map(formatarNumero);
    return { ...base, activeProvider: padrao.provedor, official: padrao.provedor === 'meta', numeros, conectados: numeros.filter((n) => n.status === 'connected').length };
  }
  const activeProvider = getActiveWhatsAppProvider();
  if (activeProvider === 'meta') {
    const cfg = getDecryptedConnectionConfig('whatsapp', 'meta');
    const configured = Boolean(cfg.phoneNumberId && cfg.token);
    return {
      ...base,
      activeProvider: 'meta',
      official: true,
      status: configured ? 'connected' : 'disconnected',
      connectedUser: configured ? { id: cfg.phoneNumberId, name: `Meta Cloud API (${cfg.phoneNumberId})` } : null,
    };
  }
  return {
    ...base,
    activeProvider,
    official: false,
  };
}

export function registerWhatsAppWebhookRoutes(app, { onIncomingMessage }) {
  // Official Meta Cloud API Webhook Verification
  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const cfg = getDecryptedConnectionConfig('whatsapp', 'meta');
    if (mode === 'subscribe' && token && numeroMetaPorVerifyToken(String(token))) return res.status(200).send(String(challenge || ''));
    if (mode === 'subscribe' && cfg.verifyToken && token === cfg.verifyToken) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).json({ error: 'Verify token inválido para o webhook da Meta.' });
  });

  // URL do webhook com o token, para o painel (rota autenticada: só a /api/whatsapp/webhook é pública).
  app.get('/api/whatsapp/webhook-info', (req, res) => {
    res.json({ ok: true, token: getWebhookToken(), path: comUnidade('/api/whatsapp/webhook') });
  });

  // Official Meta Cloud API Webhook Receiver (+ generic JSON webhook for Evolution/Z-API/WAHA)
  app.post('/api/whatsapp/webhook', async (req, res) => {
    try {
      const sig = req.headers['x-hub-signature-256'];
      // Unidade com números: cada número tem o próprio token (?n=&token=) ou o App Secret da Meta.
      let numero = null;
      if (temNumeros()) {
        const tokenDado = String(req.query?.token || req.headers['x-zapflow-token'] || '');
        numero = numeroDoWebhook(req.query?.n ? String(req.query.n) : null, tokenDado);
        if (!numero && sig) {
          numero = numeroMetaAssinado(req.rawBody || Buffer.from(JSON.stringify(req.body || {})), String(sig));
          if (!numero) return res.status(401).json({ error: 'Assinatura X-Hub-Signature-256 inválida.' });
        }
        // Ementai Zap: a assinatura HMAC também identifica o número.
        if (!numero && req.headers['x-ementai-signature']) numero = numeroEmentaiAssinado(req);
        // URL antiga (token da unidade): entra pelo número padrão.
        if (!numero && !req.query?.n && hasValidWebhookToken(req)) numero = numeroPadrao();
        if (!numero) return res.status(401).json({ error: 'Webhook sem token válido para este número. Use a URL mostrada em Conexões → WhatsApp.' });
      }
      // Ementai Zap: com o segredo do webhook salvo, a assinatura passa a ser obrigatória.
      let signedByEmentai = false;
      if (req.headers['x-ementai-signature'] && (!numero || numero.provedor === 'ementaizap')) {
        const segredo = numero ? configAberta(numero).webhookSecret : getDecryptedConnectionConfig('whatsapp', 'ementaizap').webhookSecret;
        if (segredo) {
          signedByEmentai = assinaturaEmentaiValida(req, segredo);
          if (!signedByEmentai) return res.status(401).json({ error: 'Assinatura x-ementai-signature inválida ou expirada.' });
        }
      }
      const entrar = (dados) => onIncomingMessage({ ...dados, numero, provider: numero?.provedor || dados.provider });
      const cfg = getDecryptedConnectionConfig('whatsapp', 'meta');
      // Aceita a assinatura da Meta (com o App Secret configurado) OU o token do webhook. Antes, sem o
      // header de assinatura, nada era conferido.
      let signedByMeta = false;
      if (!numero && cfg.appSecret && sig && req.body) {
        const expected = 'sha256=' + crypto.createHmac('sha256', cfg.appSecret).update(req.rawBody || Buffer.from(JSON.stringify(req.body))).digest('hex');
        if (String(sig).length !== expected.length || !crypto.timingSafeEqual(Buffer.from(String(sig)), Buffer.from(expected))) {
          return res.status(401).json({ error: 'Assinatura X-Hub-Signature-256 inválida.' });
        }
        signedByMeta = true;
      }
      if (!numero && !signedByMeta && !signedByEmentai && !hasValidWebhookToken(req)) {
        return res.status(401).json({ error: 'Webhook sem assinatura da Meta e sem token válido. Use a URL mostrada em Conexões → WhatsApp.' });
      }

      const body = req.body || {};
      // 1) Official Meta Cloud API payload
      if (Array.isArray(body.entry)) {
        for (const entry of body.entry) {
          for (const change of entry.changes || []) {
            const val = change.value || {};
            const contacts = val.contacts || [];
            for (const msg of val.messages || []) {
              const from = cleanDigits(msg.from);
              const text = msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || '';
              if (!from || !text) continue;
              const contactName = contacts.find((c) => cleanDigits(c.wa_id) === from)?.profile?.name || from;
              if (typeof onIncomingMessage === 'function') {
                await entrar({ phone: from, name: contactName, text, waId: msg.id, provider: 'meta' });
              }
            }
          }
        }
        return res.status(200).json({ ok: true, provider: 'meta' });
      }

      // Ementai Zap: { event, instanceId, createdAt, data: <evento do Evolution Go> }
      if (ehEnvelopeEmentai(body)) {
        const m = lerMensagemEmentai(body);
        if (m && typeof onIncomingMessage === 'function') await entrar({ ...m, provider: 'ementaizap' });
        return res.status(200).json({ ok: true, provider: 'ementaizap' });
      }

      // 2) WAHA (qualquer motor: WEBJS, NOWEB, GOWS):
      //    { event: 'message', session, payload: { id, from: '5566...@c.us', fromMe, body } }
      //    https://waha.devlike.pro/docs/how-to/events/
      if (typeof body.event === 'string' && body.payload && typeof body.payload === 'object') {
        const p = body.payload;
        const jid = String(p.from || '');
        // @lid não traz o número do cliente; grupos e status não são conversa de atendimento.
        const direct = jid.endsWith('@c.us') || jid.endsWith('@s.whatsapp.net');
        if (body.event === 'message' && !p.fromMe && direct && p.body && typeof onIncomingMessage === 'function') {
          const phone = cleanDigits(jid.split('@')[0]);
          await entrar({
            phone,
            name: p._data?.notifyName || p._data?.pushName || phone,
            text: String(p.body),
            waId: p.id,
            provider: 'waha',
          });
        }
        return res.status(200).json({ ok: true, provider: 'waha' });
      }

      // 3) Generic webhook payload (Evolution / Z-API / UAZAPI)
      const phone = cleanDigits(body.phone || body.from || body.data?.key?.remoteJid || '');
      const text =
        body.text?.message ||
        body.message?.conversation ||
        body.data?.message?.conversation ||
        body.data?.message?.extendedTextMessage?.text ||
        body.body ||
        '';
      // Grupo, status, canal e mensagem que o próprio número mandou não são atendimento:
      // responder geraria conversa em laço ou a IA falando dentro de grupo.
      const chat = String(body.data?.key?.remoteJid || body.message?.chatid || body.chatId || body.phone || body.from || '');
      const fromMe = Boolean(body.fromMe || body.data?.key?.fromMe || body.message?.fromMe);
      const notChat = Boolean(body.isGroup || body.message?.isGroup) || /@g\.us$|@broadcast$|@newsletter$|-group$/i.test(chat);
      if (!fromMe && !notChat && phone && text && typeof onIncomingMessage === 'function') {
        await entrar({
          phone,
          name: body.pushName || body.senderName || phone,
          text: String(text),
          waId: body.data?.key?.id || body.messageId || body.id || undefined,
          provider: getActiveWhatsAppProvider(),
        });
      }
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err?.message || 'Erro ao processar webhook do WhatsApp.' });
    }
  });
}
