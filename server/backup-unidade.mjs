// Backup e restauração da unidade inteira (clientes, conversas, funil, propostas, contratos,
// processos, financeiro, agenda, catálogo, agentes, configurações…).
//
// O arquivo é um JSON compactado (gzip) com todas as tabelas do banco da unidade. Ficam de fora
// as configurações com segredo (chave de API, token, senha): o backup pode ir para um pendrive
// ou para o e-mail sem levar a chave da empresa junto, e na restauração as chaves de hoje ficam.
// Fotos e áudios (pasta de mídia) não vão no arquivo.
//
// Quem pode: o dono e o cargo com "backup_unidade" (o Gestor de unidade vem com ela).
// Restaurar pede a senha de quem está restaurando, só aceita backup desta mesma unidade
// (o dono pode trazer de outra), guarda uma cópia do estado atual antes de trocar (dá para voltar)
// e fica na auditoria.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { db, BANCO_EM_MEMORIA, unidadeAtualId } from './db.mjs';
import { ehDono, obterUnidade, redeDb, manterUnidade } from './rede.mjs';
import crypto from 'node:crypto';
import { permissoesNaUnidade, temAcessoTotal, temEspecial } from './permissoes.mjs';
import { conferirSenhaDaPessoa } from './auth-security.mjs';
import { registrarAuditoria } from './auditoria.mjs';

const FORMATO = 'zapflow-backup-unidade';
const VERSAO = 1;
const PASTA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'backups');
const MAX_BYTES = 200 * 1024 * 1024;
// Chave de configuração com cara de segredo, em qualquer nível do valor.
const SEGREDO = /(api_?key|apikey|token|secret|segredo|senha|password|client_secret|private|credencial|credential|webhook_?secret|access)/i;
// Integrações guardam segredo fora de settings: cabeçalhos das ferramentas HTTP (Authorization),
// token do webhook e chaves dos números de WhatsApp, chaves da API pública. No arquivo vão sem o
// segredo; na restauração as de hoje ficam como estão (e quem não tem acesso total nem acrescenta).
const INTEGRACOES = new Set(['custom_tools', 'wa_numeros', 'api_keys']);
const FORA_SEMPRE = new Set(['api_keys']); // só o hash da chave: não serve fora daqui e vira porta se voltar

function semSegredoNoJson(json, apagar) {
  let v;
  try {
    v = JSON.parse(json || '{}');
  } catch {
    return '{}';
  }
  if (!v || typeof v !== 'object') return '{}';
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = apagar(k) ? '' : x;
  return JSON.stringify(out);
}
/** A linha da integração sem o segredo (para o arquivo e para trazer de um arquivo). */
function linhaSemSegredo(t, r) {
  if (t === 'custom_tools') return { ...r, headers_json: semSegredoNoJson(r.headers_json, () => true) };
  if (t === 'wa_numeros') return { ...r, webhook_token: '', config_json: semSegredoNoJson(r.config_json, (k) => SEGREDO.test(k) || /verify/i.test(k)) };
  return r;
}

// Cópias "antes de restaurar" quando o banco é de memória (testes): só nesta execução.
const copiasEmMemoria = new Map();

function podeBackup(req) {
  if (req.authType !== 'session' || !req.authUser) return false;
  if (req.verComoPor) return false;
  if (ehDono(req.authUser)) return true;
  return temEspecial(req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId), 'backup_unidade');
}

function temSegredo(v, prof = 0) {
  if (!v || typeof v !== 'object' || prof > 5) return false;
  for (const [k, x] of Object.entries(v)) {
    if (SEGREDO.test(k) && x !== '' && x !== null && x !== undefined && x !== false) return true;
    if (temSegredo(x, prof + 1)) return true;
  }
  return false;
}
function configComSegredo(row) {
  if (SEGREDO.test(row.key)) return true;
  try {
    return temSegredo(JSON.parse(row.value));
  } catch {
    return false;
  }
}

// Tabelas de verdade + as virtuais de busca (FTS5). As internas da busca (_data, _idx…) o
// próprio SQLite refaz quando a virtual recebe as linhas: não entram.
function tabelas() {
  const todas = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const virtuais = todas.filter((t) => /^CREATE VIRTUAL TABLE/i.test(t.sql || '')).map((t) => t.name);
  return todas.map((t) => t.name).filter((n) => !virtuais.some((v) => n.startsWith(`${v}_`)));
}
const colunasDe = (t) => db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
const valorParaJson = (v) => (v instanceof Uint8Array ? { $b64: Buffer.from(v).toString('base64') } : typeof v === 'bigint' ? Number(v) : v);
const valorDoJson = (v) => (v && typeof v === 'object' && typeof v.$b64 === 'string' ? Buffer.from(v.$b64, 'base64') : v);

/** Monta o backup da unidade aberta. */
export function montarBackup(autor = null) {
  const u = obterUnidade(unidadeAtualId());
  const out = { formato: FORMATO, versao: VERSAO, unidadeId: u?.id || unidadeAtualId(), unidadeNome: u?.nome || '', criadoEm: new Date().toISOString(), criadoPor: autor, tabelas: {}, foraDoBackup: [] };
  for (const t of tabelas()) {
    if (FORA_SEMPRE.has(t)) {
      out.foraDoBackup.push(t);
      continue;
    }
    const colunas = colunasDe(t);
    let linhas = db.prepare(`SELECT * FROM "${t}"`).all();
    if (t === 'settings') {
      out.foraDoBackup.push(...linhas.filter(configComSegredo).map((r) => r.key));
      linhas = linhas.filter((r) => !configComSegredo(r));
    }
    if (INTEGRACOES.has(t)) linhas = linhas.map((r) => linhaSemSegredo(t, r));
    out.tabelas[t] = { colunas, linhas: linhas.map((r) => colunas.map((c) => valorParaJson(r[c]))) };
  }
  return out;
}

const compactar = (obj) => zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'), { level: 6 });
function abrirArquivo(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw Object.assign(new Error('Envie o arquivo do backup.'), { status: 400 });
  if (buf.length > MAX_BYTES) throw Object.assign(new Error('Arquivo grande demais (máximo 200 MB).'), { status: 413 });
  let texto;
  try {
    texto = (buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf, { maxOutputLength: 1024 * 1024 * 1024 }) : buf).toString('utf8');
  } catch {
    throw Object.assign(new Error('Não consegui abrir: o arquivo não é um backup do ZapFlow.'), { status: 400 });
  }
  let b;
  try {
    b = JSON.parse(texto);
  } catch {
    throw Object.assign(new Error('Não consegui ler: o arquivo não é um backup do ZapFlow.'), { status: 400 });
  }
  if (b?.formato !== FORMATO || typeof b.tabelas !== 'object' || !b.tabelas) throw Object.assign(new Error('Este arquivo não é um backup de unidade do ZapFlow.'), { status: 400 });
  if (Number(b.versao) > VERSAO) throw Object.assign(new Error('Backup feito numa versão mais nova do ZapFlow: atualize antes de restaurar.'), { status: 400 });
  return b;
}

/**
 * Troca os dados da unidade aberta pelos do backup. Tudo ou nada.
 * O arquivo não é assinado: ele nunca troca segredo nem integração de hoje. Configuração com
 * segredo (ou que hoje tem segredo) fica a de hoje; integrações de hoje ficam; integração que
 * só existe no arquivo volta sem o segredo, e só para quem tem acesso total.
 */
export function aplicarBackup(b, { integracoes = false } = {}) {
  const atuais = new Set(tabelas());
  const resumo = {};
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [t, dados] of Object.entries(b.tabelas)) {
      if (!atuais.has(t) || !Array.isArray(dados?.colunas) || !Array.isArray(dados?.linhas)) continue;
      const existentes = new Set(colunasDe(t));
      const usar = dados.colunas.map((c, i) => [c, i]).filter(([c]) => existentes.has(c));
      if (!usar.length) continue;
      if (FORA_SEMPRE.has(t)) continue;
      if (INTEGRACOES.has(t)) {
        if (!integracoes) continue;
        const temId = existentes.has('id') && usar.some(([c]) => c === 'id');
        if (!temId) continue;
        const ins = db.prepare(`INSERT OR IGNORE INTO "${t}" (${usar.map(([c]) => `"${c}"`).join(', ')}) VALUES (${usar.map(() => '?').join(', ')})`);
        let n = 0;
        for (const linha of dados.linhas) {
          const obj = Object.fromEntries(usar.map(([c, i]) => [c, valorDoJson(linha[i] ?? null)]));
          const limpa = linhaSemSegredo(t, obj);
          // Número que volta ganha token novo (token vazio não pode valer como senha).
          if (t === 'wa_numeros') limpa.webhook_token = `zwn_${crypto.randomBytes(24).toString('base64url')}`;
          n += Number(ins.run(...usar.map(([c]) => limpa[c] ?? null)).changes || 0);
        }
        resumo[t] = n;
        continue;
      }
      let segredosDeHoje = null;
      if (t === 'settings') {
        // As configurações com segredo (que não vão no backup) ficam como estão hoje.
        const hoje = db.prepare('SELECT key, value FROM settings').all();
        const manter = hoje.filter(configComSegredo).map((r) => r.key);
        segredosDeHoje = new Set(manter);
        if (manter.length) db.prepare(`DELETE FROM settings WHERE key NOT IN (${manter.map(() => '?').join(', ')})`).run(...manter);
        else db.exec('DELETE FROM settings');
      } else {
        db.exec(`DELETE FROM "${t}"`);
      }
      const ins = db.prepare(`INSERT OR REPLACE INTO "${t}" (${usar.map(([c]) => `"${c}"`).join(', ')}) VALUES (${usar.map(() => '?').join(', ')})`);
      let n = 0;
      const iKey = usar.find(([c]) => c === 'key')?.[1];
      const iVal = usar.find(([c]) => c === 'value')?.[1];
      for (const linha of dados.linhas) {
        // Configuração com segredo vinda do arquivo (token do MCP, chave da IA…) não entra,
        // nem por cima de uma configuração que hoje guarda segredo.
        if (segredosDeHoje && iKey !== undefined) {
          const row = { key: String(linha[iKey] ?? ''), value: iVal !== undefined ? linha[iVal] : null };
          if (segredosDeHoje.has(row.key) || configComSegredo(row)) continue;
        }
        ins.run(...usar.map(([, i]) => valorDoJson(linha[i] ?? null)));
        n++;
      }
      resumo[t] = n;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  return resumo;
}

function guardarCopiaAntes(unidadeId, autor) {
  const buf = compactar(montarBackup(autor));
  const nome = `antes-de-restaurar-${new Date().toISOString().replace(/[:.]/g, '-')}.zapflow-backup`;
  if (BANCO_EM_MEMORIA) {
    copiasEmMemoria.set(`${unidadeId}/${nome}`, buf);
  } else {
    const pasta = path.join(PASTA, unidadeId.replace(/[^a-zA-Z0-9_-]/g, ''));
    fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(pasta, nome), buf, { mode: 0o600 });
  }
  return nome;
}
function lerCopiaAntes(unidadeId, nome) {
  if (!/^antes-de-restaurar-[0-9TZ-]+\.zapflow-backup$/.test(nome)) return null;
  if (BANCO_EM_MEMORIA) return copiasEmMemoria.get(`${unidadeId}/${nome}`) || null;
  const f = path.join(PASTA, unidadeId.replace(/[^a-zA-Z0-9_-]/g, ''), nome);
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}
function listarCopias(unidadeId) {
  if (BANCO_EM_MEMORIA) return [...copiasEmMemoria.keys()].filter((k) => k.startsWith(`${unidadeId}/`)).map((k) => k.slice(unidadeId.length + 1)).sort().reverse();
  const pasta = path.join(PASTA, unidadeId.replace(/[^a-zA-Z0-9_-]/g, ''));
  return fs.existsSync(pasta) ? fs.readdirSync(pasta).filter((n) => n.endsWith('.zapflow-backup')).sort().reverse().slice(0, 10) : [];
}

const auditar = (req, acao, detalhe) =>
  registrarAuditoria({ tipo: 'backup', userId: req.authUser?.id, userNome: req.authUser?.name, unidadeId: req.unidadeId, modulo: 'configuracoes', acao, metodo: req.method, caminho: req.path, status: 200, entidade: 'unidade', entidadeId: req.unidadeId, detalhe, ip: req.ip, agente: req.get?.('user-agent') });

export function registerBackupRoutes(app, express) {
  const negar = (res) => res.status(403).json({ error: 'Só o dono e quem tem "backup da unidade" no cargo fazem backup.', code: 'SEM_BACKUP' });

  app.get('/api/backup-unidade', (req, res) => {
    if (!podeBackup(req)) return negar(res);
    const u = obterUnidade(req.unidadeId);
    res.json({ ok: true, unidade: u ? { id: u.id, nome: u.nome } : null, copias: listarCopias(req.unidadeId) });
  });

  // Baixa o arquivo.
  app.get('/api/backup-unidade/arquivo', (req, res) => {
    if (!podeBackup(req)) return negar(res);
    const b = montarBackup({ id: req.authUser.id, nome: req.authUser.name });
    const buf = compactar(b);
    const nomeUni = String(b.unidadeNome || 'unidade').normalize('NFD').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').slice(0, 40);
    auditar(req, 'baixar_backup', { tabelas: Object.keys(b.tabelas).length, bytes: buf.length, foraDoBackup: b.foraDoBackup.length });
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="zapflow-${nomeUni}-${b.criadoEm.slice(0, 10)}.zapflow-backup"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  });

  // Restaura: corpo = o arquivo (application/octet-stream); senha no cabeçalho X-Senha.
  // Permissão e senha antes de receber o arquivo: sem isso, qualquer pessoa logada fazia o
  // servidor guardar até 200 MB na memória por requisição só para levar um 403 no fim.
  let restaurando = false;
  const antesDoArquivo = (req, res, next) => {
    if (!podeBackup(req)) return negar(res);
    const u = redeDb.prepare('SELECT password_hash FROM auth_users WHERE id = ?').get(req.authUser.id);
    let senha = '';
    try {
      senha = decodeURIComponent(String(req.get('x-senha') || ''));
    } catch {}
    if (!conferirSenhaDaPessoa(req, res, senha, u?.password_hash, 'Senha incorreta. Para restaurar, confirme com a sua senha.')) return;
    if (restaurando) return res.status(429).json({ error: 'Já tem uma restauração em andamento. Espere terminar.' });
    restaurando = true;
    res.on('close', () => (restaurando = false));
    return next();
  };
  app.post('/api/backup-unidade/restaurar', antesDoArquivo, manterUnidade(express.raw({ type: () => true, limit: MAX_BYTES })), (req, res) => {
    let b;
    try {
      b = abrirArquivo(req.body);
    } catch (e) {
      return res.status(e.status || 400).json({ error: e.message });
    }
    if (b.unidadeId !== req.unidadeId && !ehDono(req.authUser)) {
      return res.status(409).json({ error: `Este backup é de outra unidade (${b.unidadeNome || b.unidadeId}). Só o dono restaura backup de uma unidade em outra.` });
    }
    try {
      const copia = guardarCopiaAntes(req.unidadeId, { id: req.authUser.id, nome: req.authUser.name });
      const resumo = aplicarBackup(b, { integracoes: ehDono(req.authUser) || temAcessoTotal(req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId)) });
      const linhas = Object.values(resumo).reduce((n, x) => n + x, 0);
      auditar(req, 'restaurar_backup', { de: b.unidadeNome || b.unidadeId, feitoEm: b.criadoEm, tabelas: Object.keys(resumo).length, linhas, copiaAntes: copia });
      res.json({ ok: true, tabelas: Object.keys(resumo).length, linhas, feitoEm: b.criadoEm, copiaAntes: copia });
    } catch (e) {
      res.status(500).json({ error: `Não restaurou (nada foi trocado): ${e.message}` });
    }
  });

  // Volta para a cópia guardada logo antes de uma restauração.
  app.post('/api/backup-unidade/desfazer', (req, res) => {
    if (!podeBackup(req)) return negar(res);
    const u = redeDb.prepare('SELECT password_hash FROM auth_users WHERE id = ?').get(req.authUser.id);
    if (!conferirSenhaDaPessoa(req, res, req.body?.senha, u?.password_hash)) return;
    const buf = lerCopiaAntes(req.unidadeId, String(req.body?.copia || ''));
    if (!buf) return res.status(404).json({ error: 'Não achei essa cópia.' });
    try {
      const resumo = aplicarBackup(abrirArquivo(buf));
      auditar(req, 'desfazer_restauracao', { copia: req.body.copia });
      res.json({ ok: true, tabelas: Object.keys(resumo).length });
    } catch (e) {
      res.status(500).json({ error: `Não voltou (nada foi trocado): ${e.message}` });
    }
  });
}
