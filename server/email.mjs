// Envio de e-mail pelo provedor ativo em Conexões → E-mail (SMTP ou Resend).
// Nunca lança: devolve { sent, provider, reason }.
import nodemailer from 'nodemailer';
import { getSetting } from './db.mjs';
import { getDecryptedConnectionConfig } from './garimpo-system.mjs';

const FORMATO = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
export const emailValido = (v) => {
  const s = String(v || '').trim();
  return s.length <= 254 && FORMATO.test(s);
};

export function provedorDeEmail() {
  const ativo = (getSetting('garimpo_connections', {}) || {}).active?.email;
  if (ativo) return ativo;
  return getDecryptedConnectionConfig('email', 'resend').apiKey ? 'resend' : null;
}

const escapar = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** O texto (markdown simples das propostas) num HTML legível. Tudo é escapado antes. */
export function textoParaHtml(texto) {
  const corpo = escapar(texto)
    .replace(/^#{1,6}\s+(.*)$/gm, '<strong>$1</strong>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, '$1<strong>$2</strong>')
    .replace(/\r?\n/g, '<br>\n');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a">${corpo}</div>`;
}

export function opcoesSmtp(cfg) {
  const porta = Number(cfg.porta) || 587;
  const host = String(cfg.host || '').trim();
  const local = /^(localhost|127\.|\[?::1)/i.test(host);
  return {
    host,
    port: porta,
    secure: porta === 465, // 465 = SSL direto; nas outras, STARTTLS
    auth: cfg.usuario ? { user: cfg.usuario, pass: cfg.senha || '' } : undefined,
    // Com senha, só segue se a conversa for cifrada (a não ser num servidor na própria máquina).
    requireTLS: porta !== 465 && Boolean(cfg.usuario) && !local,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  };
}

async function porSmtp(cfg, msg) {
  if (!cfg.host) return { sent: false, provider: 'smtp', reason: 'Informe o servidor SMTP.' };
  const de = cfg.remetente || cfg.usuario;
  if (!de) return { sent: false, provider: 'smtp', reason: 'Informe o remetente.' };
  const transporte = nodemailer.createTransport(opcoesSmtp(cfg));
  try {
    const info = await transporte.sendMail({ from: de, ...msg, disableFileAccess: true, disableUrlAccess: true });
    return { sent: true, provider: 'smtp', messageId: info.messageId || null };
  } catch (err) {
    const dica = err?.code === 'EAUTH' ? 'Usuário ou senha recusados pelo servidor.' : err?.message || 'Falha no servidor SMTP.';
    return { sent: false, provider: 'smtp', reason: `SMTP: ${dica}` };
  } finally {
    transporte.close();
  }
}

export async function porResend(cfg, msg) {
  if (!cfg.apiKey || !cfg.remetente) return { sent: false, provider: 'resend', reason: 'Resend sem API key ou remetente.' };
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: cfg.remetente, to: [msg.to], bcc: msg.bcc, reply_to: msg.replyTo, subject: msg.subject, text: msg.text, html: msg.html }),
      signal: AbortSignal.timeout(15000),
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) return { sent: false, provider: 'resend', reason: `Resend: ${json?.message || `HTTP ${resp.status}`}` };
    return { sent: true, provider: 'resend', messageId: json?.id || null };
  } catch (err) {
    return { sent: false, provider: 'resend', reason: err?.message || 'Erro de rede no Resend.' };
  }
}

export async function enviarEmail({ para, assunto, texto, responderPara, provedor }) {
  const prov = provedor || provedorDeEmail();
  if (!prov) return { sent: false, reason: 'E-mail não configurado: abra Conexões → E-mail.' };
  if (!emailValido(para)) return { sent: false, provider: prov, reason: 'E-mail do destinatário inválido.' };
  const msg = {
    to: String(para).trim(),
    subject: String(assunto || 'ZapFlow').replace(/[\r\n]+/g, ' ').slice(0, 200),
    text: String(texto || ''),
    html: textoParaHtml(texto || ''),
    replyTo: emailValido(responderPara) ? responderPara : undefined,
  };
  const cfg = getDecryptedConnectionConfig('email', prov);
  if (prov === 'smtp') return porSmtp(cfg, msg);
  if (prov === 'resend') return porResend(cfg, msg);
  return { sent: false, provider: prov, reason: 'Provedor de e-mail desconhecido.' };
}

/** Botão Testar de Conexões: manda um e-mail de verdade para quem está logado. */
export async function testarEmail(provedor, para) {
  if (!emailValido(para)) return { ok: false, error: 'Sua conta não tem um e-mail válido para receber o teste.' };
  const r = await enviarEmail({ provedor, para, assunto: 'ZapFlow · teste de e-mail', texto: 'Se você recebeu esta mensagem, o envio de e-mail do ZapFlow está funcionando.' });
  return r.sent ? { ok: true, message: `E-mail de teste enviado para ${para}.` } : { ok: false, error: r.reason };
}
