// Padrões da empresa: conexões que as unidades herdam (Fase 2 do norte, regras R1–R5).
//
// - Cada grupo de conexão (IA, voz, transcrição, checkout, e-mail, agenda, mídia, APIs) pode ter
//   um padrão da empresa. Cada unidade escolhe, por grupo: "herdar" (usa o da empresa) ou
//   "própria" (usa a dela).
// - WhatsApp, MCP e Agenda (Google) nunca herdam: o número, o token e o login OAuth são da unidade.
// - Sem modo escolhido: a unidade que já tem conexão própria continua com a dela; a que não tem
//   herda. Assim quem já usa o ZapFlow não percebe nada, e unidade nova já nasce conectada.
// - A IA herda só a credencial (provedor, modelo, chave, URL). O resto do ai_config (resposta
//   automática etc.) continua sendo da unidade.
// - Tudo passa pelo getSetting/setSetting (db.mjs): o resto do sistema não sabe que existe herança.
// - Editar o padrão: a mesma tela de Conexões, com ?nivel=empresa&empresa=ID. Pode o dono e
//   quem tem acesso à empresa inteira com "editar" em Configurações.
import { contextoAtual, definirHerancaDeConfiguracao, getSettingDaUnidade, naUnidade, setSettingDaUnidade, unidadeAtualId } from './db.mjs';
import { ehDono, redeDb } from './rede.mjs';
import { pode } from './permissoes.mjs';
import { empresaNaCentral, podeDefinirEmpresa } from './ajustes.mjs';

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_padroes (
    empresa_id TEXT NOT NULL,
    chave TEXT NOT NULL,
    valor TEXT NOT NULL,
    atualizado_em TEXT NOT NULL,
    PRIMARY KEY (empresa_id, chave)
  );
`);

export const GRUPOS_HERDAVEIS = ['ia', 'voz', 'transcricao', 'checkout', 'email', 'midia', 'apis_externas'];
const NOMES = { ia: 'IA', voz: 'Voz', transcricao: 'Transcrição', checkout: 'Checkout e Pix', email: 'E-mail', agenda: 'Agenda e Meet', midia: 'Mídia paga e analytics', apis_externas: 'APIs e dados públicos' };
// Configurações "nativas" que acompanham o grupo.
const NATIVA = { ai_config: 'ia', voice_config: 'voz', pix_config: 'checkout' };
const CAMPOS_DA_IA = ['provider', 'model', 'apiKey', 'baseUrl'];
const LOJA = 'garimpo_connections';
const LOJA_VAZIA = () => ({ active: {}, providers: {} });
const CHAVE_MODO = 'conexoes_modo';
const CHAVE_TRAVAS = 'conexoes_travas'; // no padrão da empresa: { ia: true } obriga as unidades a herdar
const agora = () => new Date().toISOString();

// ─── Leitura e gravação do padrão ──────────────────────────────────────────────
export function lerPadrao(empresaId, chave) {
  const r = redeDb.prepare('SELECT valor FROM rede_padroes WHERE empresa_id = ? AND chave = ?').get(empresaId, chave);
  if (!r) return null;
  try {
    return JSON.parse(r.valor);
  } catch {
    return null;
  }
}

function gravarPadrao(empresaId, chave, valor) {
  redeDb
    .prepare('INSERT INTO rede_padroes (empresa_id, chave, valor, atualizado_em) VALUES (?, ?, ?, ?) ON CONFLICT(empresa_id, chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em')
    .run(empresaId, chave, JSON.stringify(valor), agora());
}

const empresaDe = (unidadeId) => redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(unidadeId)?.empresa_id || null;
const empresaAtual = () => empresaDe(unidadeAtualId());

/** A empresa tem padrão para este grupo? */
function temPadrao(empresaId, grupo) {
  if (!empresaId) return false;
  if (lerPadrao(empresaId, LOJA)?.active?.[grupo]) return true;
  return Object.entries(NATIVA).some(([chave, g]) => g === grupo && lerPadrao(empresaId, chave) != null);
}

export function travado(empresaId, grupo) {
  return Boolean(empresaId && temPadrao(empresaId, grupo) && lerPadrao(empresaId, CHAVE_TRAVAS)?.[grupo]);
}

// ─── Modo de cada grupo na unidade atual ───────────────────────────────────────
function temPropria(grupo) {
  const loja = getSettingDaUnidade(LOJA, LOJA_VAZIA());
  if (loja?.active?.[grupo]) return true;
  if (grupo === 'ia') return Boolean(getSettingDaUnidade('ai_config', {})?.apiKey);
  if (grupo === 'checkout') return Boolean(getSettingDaUnidade('pix_config', {})?.key);
  if (grupo === 'voz') {
    const v = getSettingDaUnidade('voice_config', null);
    return Boolean(v && v.engine && v.engine !== 'builtin');
  }
  return false;
}

/** O provedor "nativo" em uso quando a unidade configurou fora da tela de Conexões (IA, voz, Pix). */
function nativoAtivo(grupo) {
  if (grupo === 'ia') return getSettingDaUnidade('ai_config', {})?.apiKey ? getSettingDaUnidade('ai_config', {}).provider || null : null;
  if (grupo === 'checkout') return getSettingDaUnidade('pix_config', {})?.key ? 'pix_manual' : null;
  if (grupo === 'voz') {
    const v = getSettingDaUnidade('voice_config', null);
    return v?.engine && v.engine !== 'builtin' ? v.engine : null;
  }
  return null;
}

export function modoDoGrupo(grupo) {
  if (!GRUPOS_HERDAVEIS.includes(grupo)) return 'propria';
  if (travado(empresaAtual(), grupo)) return 'herdar';
  const modos = getSettingDaUnidade(CHAVE_MODO, {}) || {};
  if (modos[grupo] === 'herdar' || modos[grupo] === 'propria') return modos[grupo];
  return temPropria(grupo) ? 'propria' : 'herdar';
}

export function definirModo(grupo, modo) {
  if (!GRUPOS_HERDAVEIS.includes(grupo)) throw Object.assign(new Error('Este grupo é sempre da unidade.'), { status: 400 });
  if (modo !== 'herdar' && modo !== 'propria') throw Object.assign(new Error('Modo inválido.'), { status: 400 });
  if (modo === 'propria' && travado(empresaAtual(), grupo)) throw Object.assign(new Error('A empresa travou esta conexão: todas as unidades usam o padrão dela.'), { status: 403, code: 'TRAVADO_PELA_EMPRESA' });
  const modos = getSettingDaUnidade(CHAVE_MODO, {}) || {};
  setSettingDaUnidade(CHAVE_MODO, { ...modos, [grupo]: modo });
}

/**
 * Antes de gravar na unidade: fixa o modo que vale agora, mas só quando a empresa já tem padrão
 * para o grupo. Sem padrão, a unidade que configura algo fica "própria" (implícito) e não é
 * engolida quando a empresa criar o padrão depois.
 */
function fixarModo(grupo) {
  if (!temPadrao(empresaAtual(), grupo)) return;
  const modos = getSettingDaUnidade(CHAVE_MODO, {}) || {};
  if (!modos[grupo]) setSettingDaUnidade(CHAVE_MODO, { ...modos, [grupo]: modoDoGrupo(grupo) });
}

// ─── O gancho do getSetting/setSetting ─────────────────────────────────────────
function ler(chave, fallback) {
  const nivelEmpresa = contextoAtual()?.nivelEmpresa;
  if (nivelEmpresa) {
    const v = lerPadrao(nivelEmpresa, chave);
    return v ?? (chave === LOJA ? LOJA_VAZIA() : fallback);
  }
  const daUnidade = getSettingDaUnidade(chave, fallback);
  const empresa = empresaAtual();
  if (!empresa) return daUnidade;
  const padrao = lerPadrao(empresa, chave);
  if (padrao == null) return daUnidade;

  if (chave === LOJA) {
    const out = structuredClone(daUnidade || LOJA_VAZIA());
    out.active = out.active || {};
    out.providers = out.providers || {};
    for (const g of GRUPOS_HERDAVEIS) {
      if (modoDoGrupo(g) !== 'herdar' || !padrao.active?.[g]) continue;
      out.active[g] = padrao.active[g];
      out.providers[g] = padrao.providers?.[g] || {};
    }
    return out;
  }
  if (modoDoGrupo(NATIVA[chave]) !== 'herdar') return daUnidade;
  if (chave === 'ai_config') {
    const credencial = Object.fromEntries(CAMPOS_DA_IA.filter((k) => padrao[k] !== undefined).map((k) => [k, padrao[k]]));
    return { ...(daUnidade || fallback || {}), ...credencial };
  }
  return padrao;
}

function gravar(chave, valor) {
  const nivelEmpresa = contextoAtual()?.nivelEmpresa;
  if (nivelEmpresa) {
    gravarPadrao(nivelEmpresa, chave, valor);
    return true;
  }
  const empresa = empresaAtual();
  if (!empresa) return false;
  if (chave === LOJA) {
    // Os grupos herdados não são gravados na unidade (o que está ali é cópia do padrão).
    const v = structuredClone(valor || LOJA_VAZIA());
    for (const g of GRUPOS_HERDAVEIS) {
      fixarModo(g);
      if (modoDoGrupo(g) !== 'herdar' || !lerPadrao(empresa, LOJA)?.active?.[g]) continue;
      const antes = getSettingDaUnidade(LOJA, LOJA_VAZIA()) || LOJA_VAZIA();
      if (antes.active?.[g]) v.active[g] = antes.active[g];
      else delete v.active?.[g];
      if (antes.providers?.[g]) v.providers[g] = antes.providers[g];
      else delete v.providers?.[g];
    }
    setSettingDaUnidade(LOJA, v);
    return true;
  }
  const grupo = NATIVA[chave];
  fixarModo(grupo);
  if (chave === 'ai_config' && modoDoGrupo('ia') === 'herdar' && lerPadrao(empresa, 'ai_config')) {
    // Herdando: a credencial da unidade fica como estava; o resto (resposta automática…) grava.
    const antes = getSettingDaUnidade('ai_config', {}) || {};
    const v = { ...valor };
    for (const k of CAMPOS_DA_IA) {
      if (antes[k] !== undefined) v[k] = antes[k];
      else delete v[k];
    }
    setSettingDaUnidade(chave, v);
    return true;
  }
  return false;
}

definirHerancaDeConfiguracao({ chaves: new Set([LOJA, ...Object.keys(NATIVA)]), ler, gravar });

// ─── Quem edita o padrão da empresa ────────────────────────────────────────────
// A mesma regra da Central › Regras: o dono, ou quem entra pela empresa e edita Configurações.
export function podeEditarPadroes(user, empresaId) {
  return podeDefinirEmpresa(user, empresaId);
}

export function travar(empresaId, grupo, valor) {
  if (!GRUPOS_HERDAVEIS.includes(grupo)) throw Object.assign(new Error('Este grupo é sempre da unidade.'), { status: 400 });
  if (valor && !temPadrao(empresaId, grupo)) throw Object.assign(new Error('Configure o padrão da empresa antes de travar.'), { status: 400 });
  const t = lerPadrao(empresaId, CHAVE_TRAVAS) || {};
  gravarPadrao(empresaId, CHAVE_TRAVAS, { ...t, [grupo]: Boolean(valor) });
}

/** Middleware: /api/system/connections…?nivel=empresa&empresa=ID grava e lê o padrão da empresa. */
export function nivelEmpresaMiddleware(req, res, next) {
  if (req.query?.nivel !== 'empresa' || !/^\/api\/system\/connections(\/|$)/i.test(req.path)) return next();
  const empresaId = String(req.query.empresa || '');
  if (!redeDb.prepare('SELECT 1 FROM rede_empresas WHERE id = ?').get(empresaId)) return res.status(404).json({ ok: false, error: 'Empresa não encontrada.' });
  if (req.authType !== 'session' || !podeEditarPadroes(req.verComoPor ? null : req.authUser, empresaId)) {
    return res.status(403).json({ ok: false, error: 'Só o dono ou quem cuida da empresa inteira mexe nos padrões dela.', code: 'SEM_PERMISSAO' });
  }
  const p = req.params?.group || req.path.split('/')[4];
  if (p && !GRUPOS_HERDAVEIS.includes(p)) return res.status(400).json({ ok: false, error: 'Este grupo é sempre da unidade (WhatsApp, MCP e Agenda).' });
  if (req.contextoUnidade) req.contextoUnidade.nivelEmpresa = empresaId;
  return next();
}

// ─── Visão geral (para a Central e para a tela da unidade) ─────────────────────
function resumoDoGrupo(loja, grupo) {
  const ativo = loja?.active?.[grupo] || null;
  return { ativo };
}

export function visaoDaEmpresa(empresaId) {
  const lojaPadrao = lerPadrao(empresaId, LOJA) || LOJA_VAZIA();
  const unidades = redeDb.prepare("SELECT id, nome FROM rede_unidades WHERE empresa_id = ? AND COALESCE(status, 'ativa') != 'arquivada' ORDER BY nome").all(empresaId);
  return {
    empresaId,
    grupos: GRUPOS_HERDAVEIS.map((g) => ({
      id: g,
      nome: NOMES[g],
      padrao: resumoDoGrupo(lojaPadrao, g).ativo || (g === 'ia' && lerPadrao(empresaId, 'ai_config')?.provider) || null,
      travado: travado(empresaId, g),
      unidades: unidades.map((u) =>
        naUnidade(u.id, () => ({ id: u.id, nome: u.nome, modo: modoDoGrupo(g), temPropria: temPropria(g), propria: resumoDoGrupo(getSettingDaUnidade(LOJA, LOJA_VAZIA()), g).ativo || nativoAtivo(g) }))
      ),
    })),
  };
}

export function visaoDaUnidade(user = null) {
  const empresa = empresaAtual();
  const lojaPadrao = empresa ? lerPadrao(empresa, LOJA) || LOJA_VAZIA() : LOJA_VAZIA();
  const lojaPropria = getSettingDaUnidade(LOJA, LOJA_VAZIA()) || LOJA_VAZIA();
  const unidades = empresa ? redeDb.prepare("SELECT COUNT(*) n FROM rede_unidades WHERE empresa_id = ? AND COALESCE(status, 'ativa') != 'arquivada'").get(empresa).n : 1;
  return {
    empresaId: empresa,
    empresaNome: empresa ? redeDb.prepare('SELECT nome FROM rede_empresas WHERE id = ?').get(empresa)?.nome || '' : '',
    variasUnidades: unidades > 1,
    naCentral: Boolean(empresa && empresaNaCentral(empresa)),
    podeEmpresa: Boolean(user && empresa && podeEditarPadroes(user, empresa)),
    grupos: Object.fromEntries(
      GRUPOS_HERDAVEIS.map((g) => [g, { modo: modoDoGrupo(g), travado: travado(empresa, g), padrao: lojaPadrao.active?.[g] || (g === 'ia' && empresa && lerPadrao(empresa, 'ai_config')?.provider) || null, propria: lojaPropria.active?.[g] || null }])
    ),
  };
}

/**
 * Assistente da 2ª unidade: o que a unidade de origem usa vira padrão da empresa,
 * e ela passa a herdar (uma fonte só). Só grupos que a origem tem configurados.
 */
export function subirParaPadrao(empresaId, unidadeId, grupos) {
  if (empresaDe(unidadeId) !== empresaId) throw Object.assign(new Error('A unidade não é desta empresa.'), { status: 400 });
  const escolhidos = (Array.isArray(grupos) ? grupos : []).filter((g) => GRUPOS_HERDAVEIS.includes(g));
  const feitos = [];
  naUnidade(unidadeId, () => {
    const loja = getSettingDaUnidade(LOJA, LOJA_VAZIA()) || LOJA_VAZIA();
    const padrao = lerPadrao(empresaId, LOJA) || LOJA_VAZIA();
    for (const g of escolhidos) {
      if (!temPropria(g)) continue;
      if (loja.active?.[g]) {
        padrao.active[g] = loja.active[g];
        padrao.providers[g] = loja.providers?.[g] || {};
      }
      for (const [chave, grupo] of Object.entries(NATIVA)) {
        if (grupo !== g) continue;
        const v = getSettingDaUnidade(chave, null);
        if (v != null) gravarPadrao(empresaId, chave, chave === 'ai_config' ? Object.fromEntries(CAMPOS_DA_IA.filter((k) => v[k] !== undefined).map((k) => [k, v[k]])) : v);
      }
      definirModo(g, 'herdar');
      feitos.push(g);
    }
    gravarPadrao(empresaId, LOJA, padrao);
  });
  return { subidos: feitos };
}

export function registerPadroesRoutes(app) {
  const responder = (res, fn) => {
    try {
      res.json({ ok: true, ...fn() });
    } catch (e) {
      res.status(e.status || 500).json({ ok: false, error: e.message, code: e.code });
    }
  };
  const so = (req) => {
    if (req.authType !== 'session' || !req.authUser) throw Object.assign(new Error('Só para quem está logado.'), { status: 403 });
  };

  // Como esta unidade está: por grupo, herdando ou com a própria.
  app.get('/api/padroes/unidade', (req, res) => responder(res, () => (so(req), visaoDaUnidade(req.verComoPor ? null : req.authUser))));

  // Central › Conexões: as empresas cujo padrão a pessoa define.
  app.get('/api/rede/padroes', (req, res) =>
    responder(res, () => {
      so(req);
      const empresas = redeDb
        .prepare("SELECT id, nome, cor FROM rede_empresas WHERE status = 'ativa' ORDER BY nome")
        .all()
        .filter((e) => podeEditarPadroes(req.authUser, e.id))
        .map((e) => ({ ...e, unidades: redeDb.prepare("SELECT COUNT(*) n FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa'").get(e.id).n }));
      return { empresas };
    })
  );

  // Trocar o modo de um grupo nesta unidade (quem edita Configurações da unidade).
  app.put('/api/padroes/unidade/modo', (req, res) =>
    responder(res, () => {
      so(req);
      if (!ehDono(req.authUser) && !pode(req.permissoes, 'configuracoes', 'editar')) throw Object.assign(new Error('Seu cargo não muda as conexões da unidade.'), { status: 403 });
      definirModo(String(req.body?.grupo || ''), String(req.body?.modo || ''));
      return visaoDaUnidade(req.authUser);
    })
  );

  // Visão da empresa: padrão de cada grupo e o modo de cada unidade.
  app.get('/api/padroes/empresa/:id', (req, res) =>
    responder(res, () => {
      so(req);
      if (!podeEditarPadroes(req.authUser, req.params.id)) throw Object.assign(new Error('Só o dono ou quem cuida da empresa inteira vê os padrões dela.'), { status: 403 });
      return visaoDaEmpresa(req.params.id);
    })
  );

  // Travar: todas as unidades usam o padrão (não dá para escolher "própria").
  app.put('/api/padroes/empresa/:id/trava', (req, res) =>
    responder(res, () => {
      so(req);
      if (!podeEditarPadroes(req.authUser, req.params.id)) throw Object.assign(new Error('Só o dono ou quem cuida da empresa inteira mexe nos padrões dela.'), { status: 403 });
      travar(req.params.id, String(req.body?.grupo || ''), Boolean(req.body?.travado));
      return visaoDaEmpresa(req.params.id);
    })
  );

  // Assistente: subir as conexões de uma unidade para o padrão da empresa.
  app.post('/api/padroes/empresa/:id/subir', (req, res) =>
    responder(res, () => {
      so(req);
      if (!podeEditarPadroes(req.authUser, req.params.id)) throw Object.assign(new Error('Só o dono ou quem cuida da empresa inteira mexe nos padrões dela.'), { status: 403 });
      const r = subirParaPadrao(req.params.id, String(req.body?.unidadeId || ''), req.body?.grupos);
      return { ...r, ...visaoDaEmpresa(req.params.id) };
    })
  );
}
