// Funis de oportunidade (V2, Fase 2): quantos a empresa quiser, e cada cliente anda no dele.
//
// - O funil "Principal" é o de sempre (commercial_stages): nada do que existia muda.
// - Os outros funis ficam na tabela `funis`. As etapas deles têm id próprio (fx…), que nunca
//   bate com as do Principal: o id da etapa já diz em que funil o cliente está.
// - contacts.funil_id vazio = Principal.
// - Funil não se apaga: arquiva, e só quando não tem cliente nele.
import { db, getSetting, uid } from './db.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS funis (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    etapas_json TEXT NOT NULL DEFAULT '[]',
    ordem INTEGER NOT NULL DEFAULT 0,
    arquivado INTEGER NOT NULL DEFAULT 0,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
`);
try {
  db.exec('ALTER TABLE contacts ADD COLUMN funil_id TEXT');
} catch {}

export const PRINCIPAL = 'principal';
const MAX_FUNIS = 30;
const MAX_ETAPAS = 20;
const PADRAO = [
  { id: 'novo', label: 'Novo' },
  { id: 'qualificacao', label: 'Em análise' },
  { id: 'proposta', label: 'Proposta' },
  { id: 'reuniao', label: 'Reunião' },
  { id: 'fechado', label: 'Fechado' },
];

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

function etapasDoPrincipal() {
  const s = getSetting('commercial_stages', []);
  return Array.isArray(s) && s.length ? s : PADRAO;
}

function ler(r) {
  let etapas = [];
  try {
    etapas = JSON.parse(r.etapas_json || '[]');
  } catch {}
  return { id: r.id, nome: r.nome, etapas, arquivado: Boolean(r.arquivado), principal: false };
}

/** Todos os funis (o Principal primeiro). */
export function listarFunis({ arquivados = false } = {}) {
  const extras = db.prepare(`SELECT * FROM funis ${arquivados ? '' : 'WHERE arquivado = 0'} ORDER BY ordem, criado_em`).all().map(ler);
  const contagem = new Map(db.prepare("SELECT COALESCE(NULLIF(funil_id, ''), ?) f, COUNT(*) n FROM contacts GROUP BY 1").all(PRINCIPAL).map((r) => [r.f, Number(r.n)]));
  return [{ id: PRINCIPAL, nome: 'Principal', etapas: etapasDoPrincipal(), arquivado: false, principal: true }, ...extras].map((f) => ({ ...f, clientes: contagem.get(f.id) || 0 }));
}

export function lerFunil(id) {
  if (!id || id === PRINCIPAL) return { id: PRINCIPAL, nome: 'Principal', etapas: etapasDoPrincipal(), arquivado: false, principal: true };
  const r = db.prepare('SELECT * FROM funis WHERE id = ?').get(String(id));
  if (!r) throw erro(404, 'Funil não encontrado.');
  return ler(r);
}

/** Etapas de todos os funis (para validar e dar nome a uma etapa de qualquer funil). */
export function todasAsEtapas() {
  return listarFunis({ arquivados: true }).flatMap((f) => f.etapas.map((e) => ({ ...e, funilId: f.id, funilNome: f.nome })));
}

/** Em que funil fica esta etapa (null se não existe). */
export function funilDaEtapa(etapaId) {
  return todasAsEtapas().find((e) => e.id === etapaId)?.funilId ?? null;
}

/** As etapas do funil em que o cliente está. */
export function etapasDoCliente(contato) {
  try {
    return lerFunil(contato?.funil_id).etapas;
  } catch {
    return etapasDoPrincipal();
  }
}

function limparEtapas(lista, atuais = []) {
  if (!Array.isArray(lista) || !lista.length) throw erro(400, 'O funil precisa de ao menos uma etapa.');
  if (lista.length > MAX_ETAPAS) throw erro(400, `No máximo ${MAX_ETAPAS} etapas.`);
  const ids = new Set(atuais.map((e) => e.id));
  const vistos = new Set();
  return lista.map((e, i) => {
    const label = String(typeof e === 'string' ? e : e?.label || '').trim().slice(0, 60);
    if (!label) throw erro(400, `Etapa ${i + 1}: dê um nome.`);
    // Etapa que já existia mantém o id (os clientes nela não se perdem); nova ganha um id fx….
    let id = typeof e === 'object' && ids.has(e?.id) ? e.id : `fx${uid('').replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase()}${i}`;
    if (vistos.has(id)) id = `${id}${i}`;
    vistos.add(id);
    return { id, label };
  });
}

export function criarFunil({ nome, etapas }) {
  const n = String(nome || '').trim().slice(0, 60);
  if (!n) throw erro(400, 'Dê um nome ao funil (ex.: Corporativo, Rápido, Indicação).');
  if (n.toLowerCase() === 'principal' || db.prepare('SELECT 1 FROM funis WHERE lower(nome) = lower(?) AND arquivado = 0').get(n)) throw erro(409, `Já existe um funil "${n}".`);
  if (db.prepare('SELECT COUNT(*) n FROM funis WHERE arquivado = 0').get().n >= MAX_FUNIS) throw erro(400, `No máximo ${MAX_FUNIS} funis.`);
  const limpas = limparEtapas(etapas && etapas.length ? etapas : ['Novo', 'Em conversa', 'Proposta', 'Fechado']);
  const id = uid('fun');
  const t = new Date().toISOString();
  const ordem = db.prepare('SELECT COALESCE(MAX(ordem), 0) + 1 o FROM funis').get().o;
  db.prepare('INSERT INTO funis (id, nome, etapas_json, ordem, arquivado, criado_em, atualizado_em) VALUES (?, ?, ?, ?, 0, ?, ?)').run(id, n, JSON.stringify(limpas), ordem, t, t);
  return lerFunil(id);
}

export function editarFunil(id, { nome, etapas, arquivado }) {
  if (id === PRINCIPAL) throw erro(400, 'As etapas do funil Principal se mudam pelo quadro do funil.');
  const atual = lerFunil(id);
  const n = nome === undefined ? atual.nome : String(nome || '').trim().slice(0, 60);
  if (!n) throw erro(400, 'Dê um nome ao funil.');
  if (n.toLowerCase() === 'principal' || db.prepare('SELECT 1 FROM funis WHERE lower(nome) = lower(?) AND arquivado = 0 AND id != ?').get(n, id)) throw erro(409, `Já existe um funil "${n}".`);
  let novas = atual.etapas;
  if (etapas !== undefined) {
    novas = limparEtapas(etapas, atual.etapas);
    const ficam = new Set(novas.map((e) => e.id));
    for (const e of atual.etapas) {
      if (ficam.has(e.id)) continue;
      const qtd = db.prepare('SELECT COUNT(*) n FROM contacts WHERE funil_id = ? AND stage = ?').get(id, e.id).n;
      if (qtd) throw erro(409, `A etapa "${e.label}" ainda tem ${qtd} cliente(s). Mova antes de tirar.`);
    }
  }
  const arq = arquivado === undefined ? atual.arquivado : Boolean(arquivado);
  if (arq && !atual.arquivado) {
    const qtd = db.prepare('SELECT COUNT(*) n FROM contacts WHERE funil_id = ?').get(id).n;
    if (qtd) throw erro(409, `O funil tem ${qtd} cliente(s). Passe para outro funil antes de arquivar.`);
  }
  db.prepare('UPDATE funis SET nome = ?, etapas_json = ?, arquivado = ?, atualizado_em = ? WHERE id = ?').run(n, JSON.stringify(novas), arq ? 1 : 0, new Date().toISOString(), id);
  return lerFunil(id);
}
