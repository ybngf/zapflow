// Mídia que chega pelo WhatsApp (áudio, imagem, documento): baixa com limite real de bytes,
// confere se o arquivo é o que diz ser e grava com um nome que não sai da pasta.
// Roda dentro do processo de cada número (wa-worker.mjs): não abre banco nenhum.
import fs from 'node:fs';
import path from 'node:path';

export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const EXT = { 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/**
 * O tipo que o remetente declara não vale nada: qualquer um manda um HTML dizendo que é PDF.
 * Confere os primeiros bytes. Se não bate com o tipo declarado, o arquivo vira .bin (só download).
 */
const MAGIC = {
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  webp: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  pdf: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  ogg: (b) => b.subarray(0, 4).toString('latin1') === 'OggS',
  mp3: (b) => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  m4a: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
};

export function safeMediaExt(mimetype, buffer) {
  const ext = EXT[String(mimetype || '').split(';')[0].trim().toLowerCase()];
  if (!ext || !buffer || buffer.length < 12) return 'bin';
  return MAGIC[ext](buffer) ? ext : 'bin';
}

/** Lê o download com limite real de bytes: o tamanho declarado na mensagem pode ser mentira. */
async function readCapped(stream, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > max) {
      stream.destroy?.();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const KIND_EXT = { image: ['jpg', 'png', 'webp'], audio: ['ogg', 'mp3', 'm4a'], document: ['pdf', 'jpg', 'png', 'webp'] };

/**
 * Baixa a mídia da mensagem para `mediaDir`. Devolve null se não for mídia; senão
 * { kind, mimetype, caption, fileName, arquivo?, grandeDemais?, unverified? }.
 * `download(m, 'stream', {})` é o downloadMediaMessage do Baileys (trocável nos testes).
 */
export async function baixarMidiaRecebida(m, { download, mediaDir }) {
  const msg = m.message || {};
  const doc = msg.documentMessage || msg.documentWithCaptionMessage?.message?.documentMessage;
  const kind = msg.audioMessage ? 'audio' : msg.imageMessage ? 'image' : doc ? 'document' : null;
  if (!kind) return null;
  const part = msg.audioMessage || msg.imageMessage || doc;
  const mimetype = String(part.mimetype || '');
  const fileName = String(part.fileName || '').replace(/[\u0000-\u001f]/g, '').slice(0, 120);
  const base = { kind, mimetype, caption: String(part.caption || '').trim().slice(0, 4000), fileName };
  // Arquivo grande demais não é baixado (vai inteiro para a memória): fica o aviso na conversa.
  const declarado = Number(part.fileLength?.toString?.() ?? part.fileLength ?? 0);
  if (declarado > MAX_MEDIA_BYTES) return { ...base, grandeDemais: Math.round(declarado / 1048576) };
  const buffer = await readCapped(await download(m, 'stream', {}), MAX_MEDIA_BYTES);
  if (!buffer) return { ...base, grandeDemais: Math.round(MAX_MEDIA_BYTES / 1048576) };
  let ext = safeMediaExt(mimetype, buffer);
  if (!KIND_EXT[kind].includes(ext)) ext = 'bin';
  fs.mkdirSync(mediaDir, { recursive: true });
  const arquivo = `wa_${String(m.key?.id || '').replace(/[^\w-]/g, '').slice(0, 80) || Date.now()}.${ext}`;
  fs.writeFileSync(path.join(mediaDir, arquivo), buffer);
  // Arquivo que não é o que diz ser (ex.: HTML fingindo ser foto ou áudio): nunca é exibido, só baixado.
  return ext === 'bin' ? { ...base, arquivo, unverified: true } : { ...base, arquivo };
}

/**
 * Texto e meta da mensagem na conversa, a partir do que baixarMidiaRecebida devolveu.
 * `transcription`: texto do áudio, quando há provedor de transcrição.
 */
export function mensagemDaMidia(md, { transcription = null } = {}) {
  if (!md || md.kind === 'erro') return { text: '📎 Mídia recebida (não foi possível baixar)', hasText: false, meta: {} };
  if (md.grandeDemais) return { text: `📎 ${md.fileName || 'Arquivo'} (${md.grandeDemais} MB): grande demais, veja no celular`, hasText: false, meta: {} };
  const url = `/api/media/${md.arquivo}`;
  if (md.unverified) {
    return { text: md.caption || `📄 ${md.fileName || 'Arquivo recebido'} (formato não confirmado)`, hasText: Boolean(md.caption), meta: { fileUrl: url, fileName: md.fileName, unverified: true } };
  }
  if (md.kind === 'audio') return { text: transcription || '🎤 Áudio recebido (sem transcrição)', hasText: Boolean(transcription), meta: { audioUrl: url, transcription } };
  if (md.kind === 'image') return { text: md.caption || '📷 Imagem recebida', hasText: Boolean(md.caption), meta: { imageUrl: url, caption: md.caption } };
  return { text: md.caption || `📄 ${md.fileName || 'Documento recebido'}`, hasText: Boolean(md.caption), meta: { fileUrl: url, fileName: md.fileName } };
}
