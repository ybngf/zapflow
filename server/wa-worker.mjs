// Um número de WhatsApp por QR (Baileys) rodando no próprio processo.
//
// O servidor abre um destes para cada número. Se um número cair, travar ou for
// banido, só este processo sente: os outros números (da mesma unidade ou de
// outras) continuam conectados.
//
// Este processo não abre banco nenhum. Ele só fala com o servidor pelo canal
// do processo (process.send / process.on('message')):
//   servidor → número: { tipo: 'enviar', id, jid, conteudo, digitacao, presenca } | { tipo: 'sair', apagarSessao }
//   número → servidor: { tipo: 'status', ... } | { tipo: 'entrada', ... } | { tipo: 'minha', ... } | { tipo: 'resposta', id, ... }
import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion, downloadMediaMessage } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { filaPorConversa } from './wa-fila.mjs';
import { baixarMidiaRecebida } from './midia-recebida.mjs';

const AUTH_DIR = process.env.WA_AUTH_DIR;
const MEDIA_DIR = process.env.WA_MEDIA_DIR;
const TYPING_MS_PER_CHAR = 35;
const TYPING_MAX_MS = 4000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const avisar = (m) => process.send?.(m);
let sock = null;
let conectado = false;
let tentativas = 0;
let saindo = false;

const enfileirar = filaPorConversa();
// Mensagens que o próprio ZapFlow mandou: quando voltam como "fromMe", não viram duplicata.
const enviadasPorAqui = new Set();
function lembrarEnviada(r) {
  const id = r?.key?.id;
  if (!id) return;
  enviadasPorAqui.add(id);
  if (enviadasPorAqui.size > 2000) enviadasPorAqui.delete(enviadasPorAqui.values().next().value);
}

/** Digita (ou grava) por um tempo proporcional à mensagem antes de mandar, como uma pessoa. */
function enviarComoGente(jid, conteudo, tamanho = 0, presenca = 'composing') {
  return enfileirar(jid, async () => {
    if (!sock || !conectado) throw new Error('WhatsApp não conectado.');
    if (tamanho >= 0) {
      try {
        await sock.presenceSubscribe(jid);
        await sock.sendPresenceUpdate(presenca, jid);
        await sleep(Math.min(TYPING_MAX_MS, 600 + tamanho * TYPING_MS_PER_CHAR));
        await sock.sendPresenceUpdate('paused', jid);
      } catch {}
    }
    return sock.sendMessage(jid, conteudo);
  });
}

/** Baixa áudio, imagem ou documento recebido para a pasta de mídia da unidade (conferido, com limite real). */
const lerMidia = (m) => baixarMidiaRecebida(m, { download: downloadMediaMessage, mediaDir: MEDIA_DIR });

async function conectar() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  avisar({ tipo: 'status', status: 'connecting' });
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  let version;
  try {
    version = (await fetchLatestBaileysVersion()).version;
  } catch {}
  sock = makeWASocket({ version, auth: state, printQRInTerminal: false, logger: pino({ level: 'silent' }), browser: ['ZapFlow OS', 'Chrome', '1.0.0'], syncFullHistory: false });
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      try {
        avisar({ tipo: 'status', status: 'qr', qrDataUrl: await QRCode.toDataURL(qr, { width: 280, margin: 1 }) });
      } catch (err) {
        avisar({ tipo: 'status', status: 'qr', erro: err.message });
      }
    }
    if (connection === 'open') {
      conectado = true;
      tentativas = 0;
      avisar({ tipo: 'status', status: 'connected', usuario: { id: sock?.user?.id || '', name: sock?.user?.name || 'WhatsApp conectado' } });
    }
    if (connection === 'close') {
      conectado = false;
      sock = null;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (saindo) return;
      // Sessão encerrada no celular (ou número bloqueado): não adianta tentar de novo.
      if (code === DisconnectReason.loggedOut || code === 403) {
        avisar({ tipo: 'status', status: 'disconnected', saiu: true, codigo: code, erro: code === 403 ? 'O WhatsApp recusou este número (código 403).' : 'A sessão foi encerrada no celular. Conecte de novo para gerar outro QR.' });
        setTimeout(() => process.exit(0), 50);
        return;
      }
      // 515 (restartRequired) é normal logo depois de ler o QR.
      tentativas += 1;
      const espera = code === DisconnectReason.restartRequired ? 500 : Math.min(30_000, 1000 * 2 ** Math.min(tentativas, 5));
      avisar({ tipo: 'status', status: 'connecting', erro: code === DisconnectReason.restartRequired ? null : `Conexão interrompida (código ${code || 'desconhecido'}). Reconectando…` });
      setTimeout(() => conectar().catch(falhou), espera);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const m of messages) {
      if (!m.message) continue;
      const remoteJid = m.key.remoteJid || '';
      if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') continue;
      if (m.key.fromMe) {
        // Resposta digitada no celular: o servidor registra na conversa como do atendente.
        const texto = m.message.conversation || m.message.extendedTextMessage?.text || '';
        if (texto.trim() && !enviadasPorAqui.has(m.key.id)) avisar({ tipo: 'minha', remoteJid, texto, waId: m.key.id });
        continue;
      }
      if (type !== 'notify') continue;
      const texto = m.message.conversation || m.message.extendedTextMessage?.text || '';
      let midia = null;
      if (!texto.trim()) {
        try {
          midia = await lerMidia(m);
        } catch (err) {
          midia = { kind: 'erro', erro: err?.message || String(err) };
        }
        if (!midia) continue;
      }
      // Contas novas chegam como @lid: o número real vem em senderPn.
      const pnJid = remoteJid.endsWith('@lid') ? m.key.senderPn || remoteJid : remoteJid;
      avisar({ tipo: 'entrada', remoteJid, telefone: pnJid.replace(/[:@].+$/, ''), lid: pnJid.endsWith('@lid'), nome: m.pushName, texto, waId: m.key.id, midia });
    }
  });
}

function falhou(err) {
  avisar({ tipo: 'status', status: 'disconnected', erro: err?.message || String(err) });
  setTimeout(() => process.exit(1), 50);
}

process.on('message', async (cmd) => {
  if (cmd?.tipo === 'enviar') {
    try {
      // O áudio atravessa o canal entre processos como bytes: volta a ser Buffer aqui.
      const conteudo = cmd.conteudo?.audio ? { ...cmd.conteudo, audio: Buffer.from(cmd.conteudo.audio) } : cmd.conteudo;
      const r = await enviarComoGente(cmd.jid, conteudo, cmd.digitacao ?? 0, cmd.presenca || 'composing');
      lembrarEnviada(r);
      avisar({ tipo: 'resposta', id: cmd.id, ok: true, waId: r?.key?.id || null });
    } catch (err) {
      avisar({ tipo: 'resposta', id: cmd.id, ok: false, erro: err?.message || String(err) });
    }
  }
  if (cmd?.tipo === 'sair') {
    saindo = true;
    try {
      if (sock) {
        if (cmd.apagarSessao) await sock.logout().catch(() => {});
        sock.end(undefined);
      }
    } catch {}
    process.exit(0);
  }
});
// O servidor caiu: este número não fica órfão rodando sozinho.
process.on('disconnect', () => process.exit(0));

conectar().catch(falhou);
