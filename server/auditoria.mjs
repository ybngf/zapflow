// Auditoria do ZapFlow Rede: quem fez o quê, quando, de onde e em qual unidade.
//
// - Só de inclusão: gatilhos no banco recusam UPDATE e DELETE.
// - Encadeada: cada registro guarda o hash do anterior. Se alguém mexer no
//   arquivo por fora, a verificação aponta onde a corrente quebrou.
// - Alterações nas entidades principais guardam o antes e o depois.
// - Leituras sensíveis (ficha do cliente, conversa, exportação, auditoria) também entram.
import crypto from 'node:crypto';
import { AsyncResource } from 'node:async_hooks';
import { db } from './db.mjs';
import { redeDb } from './rede.mjs';
import { permissaoDaRota } from './permissoes.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_auditoria (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    em TEXT NOT NULL,
    tipo TEXT NOT NULL,
    user_id TEXT,
    user_nome TEXT,
    unidade_id TEXT,
    modulo TEXT,
    acao TEXT,
    metodo TEXT,
    caminho TEXT,
    status INTEGER,
    entidade TEXT,
    entidade_id TEXT,
    antes TEXT,
    depois TEXT,
    detalhe TEXT,
    ip TEXT,
    agente TEXT,
    hash_anterior TEXT NOT NULL,
    hash TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_aud_em ON rede_auditoria(em);
  CREATE INDEX IF NOT EXISTS idx_aud_user ON rede_auditoria(user_id, em);
  CREATE INDEX IF NOT EXISTS idx_aud_unidade ON rede_auditoria(unidade_id, em);

  CREATE TRIGGER IF NOT EXISTS aud_sem_update BEFORE UPDATE ON rede_auditoria
  BEGIN SELECT RAISE(ABORT, 'A auditoria é só de inclusão: registros não podem ser alterados.'); END;
  CREATE TRIGGER IF NOT EXISTS aud_sem_delete BEFORE DELETE ON rede_auditoria
  BEGIN SELECT RAISE(ABORT, 'A auditoria é só de inclusão: registros não podem ser apagados.'); END;
`);

const CAMPOS = ['em', 'tipo', 'user_id', 'user_nome', 'unidade_id', 'modulo', 'acao', 'metodo', 'caminho', 'status', 'entidade', 'entidade_id', 'antes', 'depois', 'detalhe', 'ip', 'agente'];

function calcularHash(anterior, reg) {
  return crypto.createHash('sha256').update(anterior + '␞' + JSON.stringify(CAMPOS.map((c) => reg[c] ?? null))).digest('hex');
}

const SEGREDO = /senha|password|token|secret|apikey|api_key|chave|key$|authorization|cookie|pix|cvv|cartao/i;

/** Tira senha, token e afins antes de guardar; corta textos enormes. */
export function limparParaAuditoria(v, prof = 0) {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return v.length > 500 ? `${v.slice(0, 500)}…` : v;
  if (typeof v !== 'object') return v;
  if (prof > 4) return '[…]';
  if (Array.isArray(v)) return v.slice(0, 30).map((x) => limparParaAuditoria(x, prof + 1));
  const out = {};
  for (const [k, x] of Object.entries(v).slice(0, 60)) {
    if (/base64|conteudo|content$|file|imagem|audio|buffer/i.test(k) && typeof x === 'string' && x.length > 200) out[k] = `[${x.length} caracteres omitidos]`;
    else out[k] = SEGREDO.test(k) ? (x ? '••••' : x) : limparParaAuditoria(x, prof + 1);
  }
  return out;
}

const json = (v) => (v === undefined || v === null ? null : JSON.stringify(v).slice(0, 20000));

/** Grava um registro. Nunca derruba a requisição: falha de auditoria vai pro terminal. */
export function registrarAuditoria(dados) {
  try {
    const reg = {
      em: new Date().toISOString(),
      tipo: dados.tipo || 'escrita',
      user_id: dados.userId ?? null,
      user_nome: dados.userNome ?? null,
      unidade_id: dados.unidadeId ?? null,
      modulo: dados.modulo ?? null,
      acao: dados.acao ?? null,
      metodo: dados.metodo ?? null,
      caminho: dados.caminho ? String(dados.caminho).slice(0, 300) : null,
      status: dados.status ?? null,
      entidade: dados.entidade ?? null,
      entidade_id: dados.entidadeId ?? null,
      antes: json(limparParaAuditoria(dados.antes)),
      depois: json(limparParaAuditoria(dados.depois)),
      detalhe: json(limparParaAuditoria(dados.detalhe)),
      ip: dados.ip ? String(dados.ip).slice(0, 80) : null,
      agente: dados.agente ? String(dados.agente).slice(0, 220) : null,
    };
    redeDb.exec('BEGIN IMMEDIATE');
    try {
      const anterior = redeDb.prepare('SELECT hash FROM rede_auditoria ORDER BY seq DESC LIMIT 1').get()?.hash || 'inicio';
      reg.hash_anterior = anterior;
      reg.hash = calcularHash(anterior, reg);
      const cols = [...CAMPOS, 'hash_anterior', 'hash'];
      redeDb.prepare(`INSERT INTO rede_auditoria (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => reg[c]));
      redeDb.exec('COMMIT');
    } catch (err) {
      redeDb.exec('ROLLBACK');
      throw err;
    }
  } catch (err) {
    console.error('[auditoria] não registrou:', err?.message || err);
  }
}

/** Confere a corrente inteira. Devolve o primeiro registro quebrado, se houver. */
export function verificarAuditoria() {
  let anterior = 'inicio';
  let total = 0;
  for (const r of redeDb.prepare('SELECT * FROM rede_auditoria ORDER BY seq').iterate()) {
    total += 1;
    if (r.hash_anterior !== anterior || calcularHash(anterior, r) !== r.hash) return { integra: false, total, quebradoEm: r.seq };
    anterior = r.hash;
  }
  return { integra: true, total };
}

// ─── Antes e depois das entidades principais ────────────────────────────────
const ENTIDADES = [
  [/^\/api\/contacts\/([^/]+)$/i, 'contacts', 'cliente'],
  [/^\/api\/customers\/([^/]+)$/i, 'contacts', 'cliente'],
  [/^\/api\/orders\/([^/]+)$/i, 'orders', 'pedido'],
  [/^\/api\/proposals\/([^/]+)$/i, 'proposals', 'proposta'],
  [/^\/api\/products\/([^/]+)$/i, 'products', 'produto'],
  [/^\/api\/suppliers\/([^/]+)$/i, 'suppliers', 'fornecedor'],
  [/^\/api\/meetings\/([^/]+)$/i, 'meetings', 'reunião'],
  [/^\/api\/expenses\/([^/]+)$/i, 'expenses', 'despesa'],
  [/^\/api\/agents\/([^/]+)$/i, 'agents', 'agente'],
  [/^\/api\/workflows\/([^/]+)$/i, 'workflows', 'fluxo'],
  [/^\/api\/finance\/v3\/entries\/([^/]+)$/i, 'fin_entries', 'lançamento'],
];

function lerEntidade(tabela, id) {
  try {
    return db.prepare(`SELECT * FROM ${tabela} WHERE id = ?`).get(id) || null;
  } catch {
    return null;
  }
}

// ─── Fotos da configuração (R17): cargo, pessoa, empresa, unidade, regras, padrões, conexões ──
// Lê o estado antes e depois da escrita e guarda só os campos que mudaram.
const jsonOu = (v) => {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
};
const linhaDaRede = (sql, ...args) => {
  try {
    return redeDb.prepare(sql).get(...args) || null;
  } catch {
    return null;
  }
};
const fotoDoCargo = (id) => {
  const c = linhaDaRede('SELECT nome, icone, cor, descricao, empresa_id, permissoes_json FROM rede_cargos WHERE id = ?', id);
  if (!c) return null;
  const { permissoes_json, ...resto } = c;
  return { ...resto, ...(jsonOu(permissoes_json) || {}) };
};
const fotoDaPessoa = (id) => {
  const p = linhaDaRede('SELECT name, email, ativo FROM auth_users WHERE id = ?', id);
  if (!p) return null;
  const acessos = redeDb.prepare('SELECT tipo, alvo_id, cargo_id FROM rede_acessos WHERE user_id = ? ORDER BY tipo, alvo_id').all(id);
  return { nome: p.name, email: p.email, ativo: Boolean(p.ativo), acessos: acessos.map((a) => `${a.tipo}:${a.alvo_id} → ${a.cargo_id || 'sem cargo'}`) };
};
const fotoDeLinhas = (sql, id, valor) => {
  try {
    return Object.fromEntries(redeDb.prepare(sql).all(id).map((r) => [r.chave, valor(r)]));
  } catch {
    return {};
  }
};
const fotoDasRegras = (empresaId) => fotoDeLinhas('SELECT chave, valor, travado FROM rede_ajustes WHERE empresa_id = ?', empresaId, (r) => ({ valor: jsonOu(r.valor), travado: Boolean(r.travado) }));
const fotoDosPadroes = (empresaId) => fotoDeLinhas('SELECT chave, valor FROM rede_padroes WHERE empresa_id = ?', empresaId, (r) => jsonOu(r.valor));
const fotoDaUnidadeNaRede = (id) => linhaDaRede('SELECT nome, cep, endereco, cidade, uf, raio_km, meta_mes, status, empresa_id FROM rede_unidades WHERE id = ?', id);
const fotoDosAjustesDaUnidade = () => {
  try {
    return Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, jsonOu(r.value)]));
  } catch {
    return {};
  }
};
const unidadeDaReq = (req) => req.unidadeId || req.contextoUnidade?.unidadeId || null;
const empresaDaReq = (req) => linhaDaRede('SELECT empresa_id FROM rede_unidades WHERE id = ?', unidadeDaReq(req))?.empresa_id || null;

const FOTOS = [
  // O próprio perfil (nome, e-mail): a foto da pessoa antes e depois.
  [/^\/api\/perfil(\/email)?$/, 'pessoa', (m, req) => [req.authUser?.id, fotoDaPessoa(req.authUser?.id)]],
  [/^\/api\/rede\/cargos\/([^/]+)$/, 'cargo', (m) => [m[1], fotoDoCargo(m[1])]],
  [/^\/api\/rede\/pessoas\/([^/]+)\/(acessos|desativar|reativar)$/, 'pessoa', (m) => [m[1], fotoDaPessoa(m[1])]],
  [/^\/api\/rede\/empresas\/([^/]+)$/, 'empresa', (m) => [m[1], linhaDaRede('SELECT nome, segmento, cor, status FROM rede_empresas WHERE id = ?', m[1])]],
  [/^\/api\/rede\/unidades\/([^/]+)(\/arquivar|\/reativar)?$/, 'unidade', (m) => [m[1], fotoDaUnidadeNaRede(m[1])]],
  [/^\/api\/rede\/unidade-atual\/ajustes$/, 'unidade', (m, req) => [unidadeDaReq(req), fotoDaUnidadeNaRede(unidadeDaReq(req))]],
  [/^\/api\/rede\/catalogo\/[^/]+\/([^/]+)$/, 'item do catálogo', (m) => [m[1], linhaDaRede('SELECT nome, categoria, tipo, preco, descricao, ativo FROM rede_catalogo WHERE id = ?', m[1])]],
  [/^\/api\/rede\/rateios\/([^/]+)$/, 'rateio', (m) => [m[1], linhaDaRede('SELECT nome, valor_mensal_cents, criterio, unidades_json, percentuais_json, ativo FROM rede_rateios WHERE id = ?', m[1])]],
  [/^\/api\/rede\/regras\/([^/]+)$/, 'regras da empresa', (m) => [m[1], fotoDasRegras(m[1])]],
  [/^\/api\/ajustes\/empresa$/, 'regras da empresa', (m, req) => [empresaDaReq(req), fotoDasRegras(empresaDaReq(req))]],
  [/^\/api\/padroes\/empresa\/([^/]+)\/(trava|subir)$/, 'padrão da empresa', (m) => [m[1], fotoDosPadroes(m[1])]],
  // Conexões no nível da empresa (?nivel=empresa&empresa=…) gravam o padrão; sem isso, a unidade.
  [/^\/api\/system\/connections(\/|$)/, 'conexões', (m, req) => (req.query?.nivel === 'empresa' ? [String(req.query.empresa || ''), fotoDosPadroes(String(req.query.empresa || ''))] : [unidadeDaReq(req), fotoDosAjustesDaUnidade()])],
  [/^\/api\/(settings\/|ajustes$|padroes\/unidade\/modo$|integrations\/)/, 'configuração da unidade', (m, req) => [unidadeDaReq(req), fotoDosAjustesDaUnidade()]],
];

/** Só o que mudou entre duas fotos (campos de data de atualização não contam). */
export function soOQueMudou(antes, depois) {
  const a = {};
  const d = {};
  for (const k of new Set([...Object.keys(antes || {}), ...Object.keys(depois || {})])) {
    if (/^(updated_at|atualizado_em)$/.test(k)) continue;
    if (JSON.stringify(antes?.[k] ?? null) !== JSON.stringify(depois?.[k] ?? null)) {
      a[k] = antes?.[k] ?? null;
      d[k] = depois?.[k] ?? null;
    }
  }
  return Object.keys(a).length ? { antes: a, depois: d } : null;
}

// Leituras que entram na auditoria (dado sensível ou saída de dados).
const LEITURAS_SENSIVEIS = [
  /^\/api\/customers\/[^/]+\/360$/i,
  /^\/api\/contacts\/[^/]+\/messages$/i,
  /\.csv$/i,
  /^\/api\/rede\/unidades\/[^/]+\/exportar$/i,
  /^\/api\/rede\/auditoria(\.csv|\/verificar)$/i,
  /^\/api\/auth\/audit$/i,
];

/**
 * Registra, quando a resposta termina, toda escrita feita por uma pessoa
 * logada, as leituras sensíveis e os acessos negados.
 */
export function auditoriaMiddleware(req, res, next) {
  const caminho = req.path.replace(/\/+$/, '') || '/';
  if (!caminho.toLowerCase().startsWith('/api/') || /^\/api\/auth\//i.test(caminho)) return next();
  const escrita = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const leituraSensivel = !escrita && LEITURAS_SENSIVEIS.some((r) => r.test(caminho));
  if (!escrita && !leituraSensivel) {
    // Leitura comum só entra se for negada.
    res.on('finish', () => {
      if (res.statusCode === 403 && req.authUser) registrar(req, res, 'acesso_negado');
    });
    return next();
  }
  let ent = null;
  if (escrita && ['PATCH', 'PUT', 'DELETE', 'POST'].includes(req.method)) {
    for (const [re, tabela, nome] of ENTIDADES) {
      const m = caminho.match(re);
      if (m) {
        ent = { tabela, nome, id: decodeURIComponent(m[1]), antes: lerEntidade(tabela, decodeURIComponent(m[1])) };
        break;
      }
    }
    if (!ent) {
      for (const [re, nome, foto] of FOTOS) {
        const m = caminho.match(re);
        if (!m) continue;
        try {
          const [id, antes] = foto(m, req);
          ent = { foto: () => foto(m, req)[1], nome, id, antes };
        } catch {}
        break;
      }
    }
  }
  // O 'finish' chega fora do contexto da requisição: volta para a unidade dela.
  res.on(
    'finish',
    AsyncResource.bind(() => {
      if (!req.authUser && req.authType !== 'bearer') return;
      if (req.auditoriaPropria) return;
      const tipo = res.statusCode === 403 ? 'acesso_negado' : escrita ? 'escrita' : 'leitura';
      let dados = null;
      if (ent?.foto) {
        let mudou = null;
        try {
          mudou = res.statusCode < 400 ? soOQueMudou(ent.antes, ent.foto()) : null;
        } catch {}
        dados = { entidade: ent.nome, entidadeId: ent.id, ...(mudou || {}) };
      } else if (ent) {
        dados = { entidade: ent.nome, entidadeId: ent.id, antes: ent.antes, depois: lerEntidade(ent.tabela, ent.id) };
      }
      registrar(req, res, tipo, dados);
    })
  );
  return next();
}

function registrar(req, res, tipo, ent = null) {
  const exigida = req.permissaoExigida || permissaoDaRota(req.method, req.path);
  registrarAuditoria({
    tipo,
    // No "ver como", quem fez é quem está olhando (não a pessoa vista).
    userId: req.verComoPor?.id || req.authUser?.id || (req.authType === 'bearer' ? 'integracao' : null),
    userNome: req.verComoPor ? `${req.verComoPor.name} (vendo como ${req.authUser?.name})` : req.authUser?.name || (req.authType === 'bearer' ? 'Integração (token)' : null),
    unidadeId: req.unidadeId || req.contextoUnidade?.unidadeId || null,
    modulo: exigida?.modulo || null,
    acao: exigida?.especial || exigida?.acao || null,
    metodo: req.method,
    caminho: req.originalUrl.split('?')[0],
    status: res.statusCode,
    entidade: ent?.entidade,
    entidadeId: ent?.entidadeId,
    antes: ent?.antes ?? undefined,
    depois: ent?.depois ?? undefined,
    // Do chat interno fica só que a mensagem foi enviada; o texto é de quem conversou.
    detalhe:
      tipo === 'acesso_negado'
        ? { motivo: req.negadoPor || 'sem acesso' }
        : /^\/api\/rede\/chat\//.test(req.path)
          ? req.method !== 'GET' && req.body?.texto !== undefined
            ? { pedido: { texto: `[${String(req.body.texto).length} caracteres, não guardados]` } }
            : undefined
          : Buffer.isBuffer(req.body)
            ? { pedido: `[arquivo de ${req.body.length} bytes, não guardado]` }
          : req.method !== 'GET' && req.body && Object.keys(req.body).length
            ? { pedido: req.body, ...(req.contextoUnidade?.nivelEmpresa ? { padraoDaEmpresa: req.contextoUnidade.nivelEmpresa } : {}) }
            : undefined,
    ip: req.ip,
    agente: req.headers['user-agent'],
  });
}
