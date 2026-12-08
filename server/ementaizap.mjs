// Ementai Zap (https://zap.ementai.com.br), gateway de WhatsApp com API key por número.
// Envio: POST {base}/v1/send com x-api-key e { recipient, text }. Status: GET {base}/v1/status.
// Webhook: envelope { event, instanceId, createdAt, data } assinado com
// x-ementai-signature = sha256=HMAC(segredo, `${x-ementai-timestamp}.${corpo}`).
import crypto from 'node:crypto';

const URL_PADRAO = 'https://zap.ementai.com.br/api';
const IDADE_MAXIMA_DA_ASSINATURA_SEG = 300;
const digitos = (v) => String(v || '').replace(/\D/g, '');

export function ementaiZapBaseUrl(url) {
  let base = String(url || '').trim().replace(/\/+$/, '');
  if (!base) return URL_PADRAO;
  // Quem cola só o domínio do painel (https://zap.ementai.com.br) recebe o prefixo /api do gateway.
  base = base.replace(/\/v1(\/send|\/status)?$/i, '');
  try {
    const u = new URL(base);
    if (u.pathname === '/' || u.pathname === '') return `${u.origin}/api`;
  } catch {
    return URL_PADRAO;
  }
  return base;
}

function motivo(json, status) {
  const e = json?.error;
  const msg = (e && typeof e === 'object' ? e.message || e.code : e) || json?.message;
  return msg ? `Ementai Zap: ${msg}` : `Ementai Zap HTTP ${status}`;
}

export async function enviarEmentaiZap(cfg, phone, text, { idempotencyKey } = {}) {
  const falha = (reason) => ({ sent: false, provider: 'ementaizap', reason });
  if (!cfg.apiKey) return falha('Ementai Zap sem API key.');
  try {
    const headers = { 'x-api-key': cfg.apiKey, 'Content-Type': 'application/json' };
    // Repetir o mesmo envio não duplica a mensagem no WhatsApp.
    if (idempotencyKey) headers['Idempotency-Key'] = String(idempotencyKey).slice(0, 128);
    const resp = await fetch(`${ementaiZapBaseUrl(cfg.url)}/v1/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ recipient: digitos(phone), text: String(text) }),
      signal: AbortSignal.timeout(20000),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || json?.success === false) return falha(motivo(json, resp.status));
    return { sent: true, provider: 'ementaizap', official: false, messageId: json?.messageId || null, waId: json?.messageId || null };
  } catch (err) {
    return falha(err?.message || 'Erro de rede no Ementai Zap.');
  }
}

export async function statusEmentaiZap(cfg) {
  if (!cfg.apiKey) return { ok: false, error: 'Salve a API key do Ementai Zap antes de testar.' };
  try {
    const resp = await fetch(`${ementaiZapBaseUrl(cfg.url)}/v1/status`, {
      headers: { 'x-api-key': cfg.apiKey },
      signal: AbortSignal.timeout(12000),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) return { ok: false, error: motivo(json, resp.status) };
    if (json.connection !== 'connected') {
      return { ok: false, error: 'A API key é válida, mas o número está desconectado no Ementai Zap. Leia o QR Code no painel de lá.' };
    }
    const limite = json.usage?.monthlyLimit ? ` de ${json.usage.monthlyLimit}` : '';
    return { ok: true, message: `Número conectado (plano ${json.plan || '?'}; ${json.usage?.month ?? 0}${limite} mensagens no mês).` };
  } catch (err) {
    return { ok: false, error: err?.message || 'Ementai Zap fora do ar.' };
  }
}

export function assinaturaEmentaiValida(req, segredo) {
  const sig = String(req.headers['x-ementai-signature'] || '');
  const ts = String(req.headers['x-ementai-timestamp'] || '');
  if (!segredo || !sig || !/^\d+$/.test(ts)) return false;
  // Assinatura velha não vale: impede reenviar um evento capturado.
  if (Math.abs(Date.now() / 1000 - Number(ts)) > IDADE_MAXIMA_DA_ASSINATURA_SEG) return false;
  const cru = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const esperado = 'sha256=' + crypto.createHmac('sha256', segredo).update(`${ts}.`).update(cru).digest('hex');
  return sig.length === esperado.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(esperado));
}

export function ehEnvelopeEmentai(body) {
  return typeof body?.event === 'string' && typeof body?.instanceId === 'string' && body.data && typeof body.data === 'object';
}

// O evento do Evolution Go chega dentro do envelope: data.data.{Info, Message} (às vezes data.{Info, Message}).
export function lerMensagemEmentai(body) {
  const ev = body?.data?.data && typeof body.data.data === 'object' ? body.data.data : body?.data || {};
  const info = ev.Info || ev.info || {};
  const msg = ev.Message || ev.message || {};
  if (info.IsFromMe || info.IsGroup) return null;
  if (/@g\.us$|@broadcast$|@newsletter$/i.test(String(info.Chat || ''))) return null;
  // Sender pode ser @lid (anônimo); o número real fica em SenderAlt.
  let phone = '';
  for (const jid of [info.Sender, info.SenderAlt, info.Chat, info.RecipientAlt]) {
    const s = String(jid || '');
    if (!s || /@lid$|@g\.us$/i.test(s)) continue;
    const d = digitos(s.split('@')[0].split(':')[0]);
    if (d.length >= 10 && d.length <= 15) {
      phone = d;
      break;
    }
  }
  const text =
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.buttonsResponseMessage?.selectedDisplayText ||
    msg.templateButtonReplyMessage?.selectedDisplayText ||
    msg.listResponseMessage?.title ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    msg.documentMessage?.caption ||
    '';
  if (!phone || !text) return null; // recibos, presença, reações: nada a responder
  return { phone, name: info.PushName || phone, text: String(text), waId: info.ID || info.Id || undefined };
}
