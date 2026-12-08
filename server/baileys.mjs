// Compatibilidade: as funções de sempre do WhatsApp, agora por cima dos números
// da unidade (wa-numeros.mjs). Quem chamava sendWhatsAppText(telefone, texto)
// continua chamando igual: a mensagem sai pelo número da conversa, ou pelo
// número padrão da unidade.
import { unidadeAtualId } from './db.mjs';
import { baixarMidiaRecebida, mensagemDaMidia } from './midia-recebida.mjs';
import {
  criarNumero,
  enviarAudio,
  enviarTexto,
  formatarNumero,
  iniciarNumero,
  listarNumeros,
  numeroDoTelefone,
  numeroPadrao,
  pararNumero,
  retomarNumerosDaUnidade,
  temSessao,
} from './wa-numeros.mjs';

export { createSendQueue } from './wa-fila.mjs';
export { jidForPhone, rememberJid } from './wa-numeros.mjs';
export { safeMediaExt } from './midia-recebida.mjs';

/**
 * Mídia recebida por QR, do jeito que entra na conversa: baixa conferida e vira texto + meta.
 * No servidor de verdade isso roda dentro do processo de cada número (wa-worker.mjs);
 * aqui fica exposto para os testes de segurança chamarem com um download de mentira.
 */
export async function readIncomingMedia(m, { download, mediaDir }) {
  const md = await baixarMidiaRecebida(m, { download, mediaDir });
  return md ? mensagemDaMidia(md) : null;
}

const desconectado = (lastError = null) => ({ status: 'disconnected', qrDataUrl: null, connectedUser: null, lastError });

/** Status do número padrão da unidade, no formato antigo. */
export function getWhatsAppStatus() {
  const n = numeroPadrao();
  if (!n) return desconectado();
  const f = formatarNumero(n);
  return { status: f.status, qrDataUrl: f.qrDataUrl, connectedUser: f.usuario || (f.status === 'connected' ? { id: f.telefone || '', name: f.nome } : null), lastError: f.erro };
}

export function hasSavedSession() {
  return listarNumeros().some((n) => n.provedor === 'baileys' && temSessao(unidadeAtualId(), n.id));
}

export async function resumeSavedSession() {
  retomarNumerosDaUnidade(unidadeAtualId());
  return getWhatsAppStatus();
}

/** Botão "Conectar" antigo: conecta o número padrão por QR (cria um, se a unidade ainda não tem). */
export async function connectWhatsApp() {
  let n = numeroPadrao();
  if (!n) n = criarNumero({ nome: 'WhatsApp', cor: '#16a34a', provedor: 'baileys' }).numero;
  if (n.provedor !== 'baileys') return { ...getWhatsAppStatus(), lastError: `O número padrão "${n.nome}" não usa QR. Gerencie em Conexões → WhatsApp.` };
  iniciarNumero(unidadeAtualId(), n.id);
  return getWhatsAppStatus();
}

export async function disconnectWhatsApp(wipeSession = false) {
  const n = numeroPadrao();
  if (n?.provedor === 'baileys') await pararNumero(unidadeAtualId(), n.id, { apagarSessao: wipeSession });
  return getWhatsAppStatus();
}

/** @param {{ typing?: boolean, numeroId?: string }} [opts] typing=false: escrita por uma pessoa, sai sem simular digitação. */
export async function sendWhatsAppText(phone, text, { typing = true, numeroId = null } = {}) {
  const r = await enviarTexto(numeroDoTelefone(phone, numeroId), phone, text, { typing });
  return { sentViaWhatsApp: Boolean(r.sent), waId: r.waId || null, reason: r.reason, numeroId: r.numeroId || null };
}

export async function sendWhatsAppAudio(phone, filePath, { numeroId = null } = {}) {
  const r = await enviarAudio(numeroDoTelefone(phone, numeroId), phone, filePath);
  return { sentViaWhatsApp: Boolean(r.sent), waId: r.waId || null, reason: r.reason, numeroId: r.numeroId || null };
}
