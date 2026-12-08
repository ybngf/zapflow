// Combinados com o cliente (V2, Fase 2): o que vale só para este cliente.
// Ex.: "aprova só às sextas, com 2 pessoas", "reunião quinzenal às terças", "paga todo dia 15", "falar com a Ana, não com o dono".
// - Aparece na cabine do cliente para toda a equipe (e para a IA, que lê os combinados antes de responder).
// - Não se apaga: encerra (fica no histórico). Cada mudança vira evento na linha do tempo.
import { db, uid } from './db.mjs';
import { registrarEvento, autorDaRequisicao } from './rastro.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS combinados (
    id TEXT PRIMARY KEY,
    cliente_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    texto TEXT NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1,
    criado_por TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_combinados_cliente ON combinados (cliente_id, ativo);
`);

export const TIPOS_DE_COMBINADO = { reuniao: 'Reunião', aprovacao: 'Quem aprova', prazo: 'Prazo', pagamento: 'Pagamento', contato: 'Com quem falar', outro: 'Outro' };
const MAX_ATIVOS = 30;
const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

const formatar = (r) => ({ id: r.id, tipo: r.tipo, tipoNome: TIPOS_DE_COMBINADO[r.tipo] || 'Outro', texto: r.texto, ativo: Boolean(r.ativo), criadoPor: r.criado_por, criadoEm: r.criado_em, atualizadoEm: r.atualizado_em });

function conferirCliente(id) {
  if (!db.prepare('SELECT 1 FROM contacts WHERE id = ?').get(String(id || ''))) throw erro(404, 'Cliente não encontrado.');
}

export function listarCombinados(clienteId, { encerrados = false } = {}) {
  conferirCliente(clienteId);
  return db.prepare(`SELECT * FROM combinados WHERE cliente_id = ? ${encerrados ? '' : 'AND ativo = 1'} ORDER BY ativo DESC, criado_em`).all(clienteId).map(formatar);
}

/** Texto curto para a IA e para a ficha impressa. */
export function combinadosEmTexto(clienteId) {
  try {
    return listarCombinados(clienteId).map((c) => `- ${c.tipoNome}: ${c.texto}`).join('\n');
  } catch {
    return '';
  }
}

function limpar(corpo) {
  const tipo = TIPOS_DE_COMBINADO[corpo?.tipo] ? corpo.tipo : 'outro';
  const texto = String(corpo?.texto || '').trim().slice(0, 500);
  if (!texto) throw erro(400, 'Escreva o combinado (ex.: "aprova só às sextas").');
  return { tipo, texto };
}

export function criarCombinado(clienteId, corpo, req) {
  conferirCliente(clienteId);
  const { tipo, texto } = limpar(corpo);
  if (db.prepare('SELECT COUNT(*) n FROM combinados WHERE cliente_id = ? AND ativo = 1').get(clienteId).n >= MAX_ATIVOS) throw erro(400, `No máximo ${MAX_ATIVOS} combinados ativos por cliente.`);
  const autor = autorDaRequisicao(req);
  const id = uid('cmb');
  const t = new Date().toISOString();
  db.prepare('INSERT INTO combinados (id, cliente_id, tipo, texto, ativo, criado_por, criado_em, atualizado_em) VALUES (?, ?, ?, ?, 1, ?, ?, ?)').run(id, clienteId, tipo, texto, autor.autorNome || '', t, t);
  registrarEvento({ clienteId, entidade: { tipo: 'cliente', id: clienteId }, tipo: 'combinado.criado', resumo: `Combinado (${TIPOS_DE_COMBINADO[tipo]}): ${texto}`, autor });
  return listarCombinados(clienteId);
}

export function editarCombinado(clienteId, id, corpo, req) {
  conferirCliente(clienteId);
  const r = db.prepare('SELECT * FROM combinados WHERE id = ? AND cliente_id = ?').get(String(id), clienteId);
  if (!r) throw erro(404, 'Combinado não encontrado.');
  const autor = autorDaRequisicao(req);
  const t = new Date().toISOString();
  if (corpo?.ativo === false) {
    if (!r.ativo) return listarCombinados(clienteId);
    db.prepare('UPDATE combinados SET ativo = 0, atualizado_em = ? WHERE id = ?').run(t, r.id);
    registrarEvento({ clienteId, entidade: { tipo: 'cliente', id: clienteId }, tipo: 'combinado.encerrado', resumo: `Combinado encerrado (${TIPOS_DE_COMBINADO[r.tipo] || 'Outro'}): ${r.texto}`, motivo: String(corpo?.motivo || '').slice(0, 300) || null, autor });
    return listarCombinados(clienteId);
  }
  if (!r.ativo) throw erro(409, 'Este combinado foi encerrado. Crie um novo.');
  const { tipo, texto } = limpar({ tipo: corpo?.tipo ?? r.tipo, texto: corpo?.texto ?? r.texto });
  if (tipo === r.tipo && texto === r.texto) return listarCombinados(clienteId);
  db.prepare('UPDATE combinados SET tipo = ?, texto = ?, atualizado_em = ? WHERE id = ?').run(tipo, texto, t, r.id);
  registrarEvento({ clienteId, entidade: { tipo: 'cliente', id: clienteId }, tipo: 'combinado.alterado', resumo: `Combinado mudou: "${r.texto}" → "${texto}"`, antes: { tipo: r.tipo, texto: r.texto }, depois: { tipo, texto }, autor });
  return listarCombinados(clienteId);
}

export function registerCombinadosRoutes(app) {
  const responder = (res, fn) => {
    try {
      res.json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha nos combinados.' });
    }
  };
  app.get('/api/contacts/:id/combinados', (req, res) => responder(res, () => ({ combinados: listarCombinados(req.params.id, { encerrados: req.query.encerrados === '1' }), tipos: TIPOS_DE_COMBINADO })));
  app.post('/api/contacts/:id/combinados', (req, res) => responder(res, () => ({ combinados: criarCombinado(req.params.id, req.body || {}, req), tipos: TIPOS_DE_COMBINADO })));
  app.put('/api/contacts/:id/combinados/:cid', (req, res) => responder(res, () => ({ combinados: editarCombinado(req.params.id, req.params.cid, req.body || {}, req), tipos: TIPOS_DE_COMBINADO })));
}
