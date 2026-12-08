// Rotas dos números de WhatsApp da unidade (Conexões → WhatsApp).
import { unidadeAtualId } from './db.mjs';
import { ehDono } from './rede.mjs';
import { permissoesNaUnidade, temAcessoTotal } from './permissoes.mjs';
import {
  PROVEDORES,
  criarNumero,
  definirPadrao,
  editarNumero,
  formatarNumero,
  iniciarNumero,
  _comandoParaTeste,
  estadoDoProcesso,
  lerNumero,
  listarNumeros,
  pararNumero,
  removerNumero,
} from './wa-numeros.mjs';

const falhou = (res, r) => res.status(r.status || 400).json({ error: r.erro });
// O endereço do webhook leva o token: só para quem tem acesso total (ou o dono, ou integração).
const veToken = (req) => req.authType !== 'session' || ehDono(req.authUser) || temAcessoTotal(req.permissoes || permissoesNaUnidade(req.authUser?.id, req.unidadeId));

export function registerNumerosRoutes(app) {
  app.get('/api/whatsapp/numeros', (req, res) => {
    res.json({
      ok: true,
      numeros: listarNumeros().map((n) => formatarNumero(n, { comToken: veToken(req) })),
      provedores: PROVEDORES.map((p) => ({ id: p.id, nome: p.nome, oficial: p.oficial, qr: p.qr, ondePegar: p.ondePegar, campos: p.campos.map((c) => ({ id: c.id, rotulo: c.rotulo, secreto: Boolean(c.secreto), opcional: Boolean(c.opcional), exemplo: c.exemplo || '', dica: c.dica || '' })) })),
    });
  });

  app.post('/api/whatsapp/numeros', (req, res) => {
    const r = criarNumero(req.body || {});
    if (r.erro) return falhou(res, r);
    res.json({ ok: true, numero: formatarNumero(r.numero, { comToken: veToken(req) }) });
  });

  app.patch('/api/whatsapp/numeros/:id', (req, res) => {
    const r = editarNumero(req.params.id, req.body || {});
    if (r.erro) return falhou(res, r);
    res.json({ ok: true, numero: formatarNumero(r.numero, { comToken: veToken(req) }) });
  });

  app.post('/api/whatsapp/numeros/:id/padrao', (req, res) => {
    const n = lerNumero(req.params.id);
    if (!n) return res.status(404).json({ error: 'Número não encontrado.' });
    definirPadrao(n.id);
    res.json({ ok: true });
  });

  app.post('/api/whatsapp/numeros/:id/conectar', (req, res) => {
    const n = lerNumero(req.params.id);
    if (!n) return res.status(404).json({ error: 'Número não encontrado.' });
    if (n.provedor === 'baileys') iniciarNumero(unidadeAtualId(), n.id);
    res.json({ ok: true, numero: formatarNumero(n, { comToken: veToken(req) }) });
  });

  app.post('/api/whatsapp/numeros/:id/desconectar', async (req, res) => {
    const n = lerNumero(req.params.id);
    if (!n) return res.status(404).json({ error: 'Número não encontrado.' });
    await pararNumero(unidadeAtualId(), n.id, { apagarSessao: Boolean(req.body?.apagarSessao) });
    res.json({ ok: true, numero: formatarNumero(n, { comToken: veToken(req) }) });
  });

  // Só existe nos testes com o WhatsApp de mentira (scripts/lib/wa-worker-falso.mjs).
  if (process.env.NODE_ENV === 'test' && process.env.ZAPFLOW_WA_WORKER) {
    app.post('/api/_teste/wa/:id', async (req, res) => {
      const r = await _comandoParaTeste(unidadeAtualId(), req.params.id, req.body || {}, Number(req.body?.prazoMs) || 2000);
      res.json({ ...r, estado: estadoDoProcesso(unidadeAtualId(), req.params.id) });
    });
  }

  app.delete('/api/whatsapp/numeros/:id', async (req, res) => {
    const r = await removerNumero(req.params.id);
    if (r.erro) return falhou(res, r);
    res.json({ ok: true });
  });
}
