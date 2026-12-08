// Número de WhatsApp de mentira, para os testes: fala com o servidor pelo mesmo
// canal do wa-worker.mjs de verdade, mas não conecta em nada.
//
// Comandos só de teste (vêm do servidor de teste por /api/_teste/wa):
//   teste_receber { telefone, texto, nome }  → simula mensagem chegando
//   teste_banir                              → simula o WhatsApp encerrando a sessão
//   teste_quebrar                            → o processo morre do nada
//   teste_envios                             → devolve o que este número mandou
import fs from 'node:fs';
import path from 'node:path';

const avisar = (m) => process.send?.(m);
const envios = [];
const numeroId = process.env.WA_NUMERO_ID;
fs.mkdirSync(process.env.WA_AUTH_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.WA_AUTH_DIR, 'creds.json'), '{}');

setTimeout(() => {
  avisar({ tipo: 'status', status: 'qr', qrDataUrl: 'data:image/png;base64,FALSO' });
  // ZAPFLOW_FALSO_SO_QR=1: fica parado no QR, como quem ainda não leu com o celular.
  if (process.env.ZAPFLOW_FALSO_SO_QR === '1') return;
  setTimeout(() => avisar({ tipo: 'status', status: 'connected', usuario: { id: `55319${String(numeroId).replace(/\D/g, '').padEnd(8, '0').slice(0, 8)}:1@s.whatsapp.net`, name: 'Falso' } }), 20);
}, 20);

process.on('message', (cmd) => {
  if (cmd?.tipo === 'enviar') {
    envios.push({ jid: cmd.jid, texto: cmd.conteudo?.text || null, audio: Boolean(cmd.conteudo?.audio) });
    avisar({ tipo: 'resposta', id: cmd.id, ok: true, waId: `falso_${numeroId}_${envios.length}` });
  }
  if (cmd?.tipo === 'teste_envios') avisar({ tipo: 'resposta', id: cmd.id, ok: true, envios, pid: process.pid });
  if (cmd?.tipo === 'teste_receber') {
    avisar({ tipo: 'entrada', remoteJid: `${cmd.telefone}@s.whatsapp.net`, telefone: cmd.telefone, nome: cmd.nome || 'Cliente', texto: cmd.texto, waId: `in_${Date.now()}_${Math.random()}`, midia: null });
    avisar({ tipo: 'resposta', id: cmd.id, ok: true });
  }
  if (cmd?.tipo === 'teste_banir') {
    avisar({ tipo: 'resposta', id: cmd.id, ok: true });
    avisar({ tipo: 'status', status: 'disconnected', saiu: true, codigo: 403, erro: 'O WhatsApp recusou este número (código 403).' });
    setTimeout(() => process.exit(0), 30);
  }
  if (cmd?.tipo === 'teste_quebrar') process.exit(1);
  if (cmd?.tipo === 'sair') process.exit(0);
});
process.on('disconnect', () => process.exit(0));
