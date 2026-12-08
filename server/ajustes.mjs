// Ajustes da V2: toda decisão "depende" vira um ajuste com padrão (P13).
//
// Três camadas, de baixo para cima:
//   1. padrão do ZapFlow (aqui, em AJUSTES);
//   2. empresa: o gestor da empresa define o padrão dela e pode TRAVAR (P14);
//   3. unidade: o gestor da unidade ajusta o que não estiver travado.
// Quem lê só chama lerAjuste(chave): a unidade vem do contexto da requisição.
import { getSetting, naUnidade, setSetting, unidadeAtualId } from './db.mjs';
import { redeDb, ehDono } from './rede.mjs';
import { permissoesNaUnidade, pode } from './permissoes.mjs';

export const AJUSTES = {
  'proposta.validade_dias': { tipo: 'numero', padrao: 15, min: 1, max: 365, grupo: 'Vendas', nome: 'Validade da proposta', unidade: 'dias' },
  'contrato.dia_vencimento': { tipo: 'numero', padrao: 10, min: 1, max: 28, grupo: 'Vendas', nome: 'Dia de vencimento padrão das parcelas', unidade: 'dia do mês' },
  'processo.risco_dias': { tipo: 'numero', padrao: 2, min: 0, max: 60, grupo: 'Processos', nome: 'Folga mínima antes do prometido; com menos, o processo fica "em risco"', unidade: 'dias' },
  'aviso.atraso': { tipo: 'sim_nao', padrao: true, grupo: 'Avisos', nome: 'Avisar quando uma etapa passa da data prevista' },
  'aviso.risco': { tipo: 'sim_nao', padrao: true, grupo: 'Avisos', nome: 'Avisar quando um processo fica "em risco"' },
  'aviso.trava_dias': { tipo: 'numero', padrao: 2, min: 0, max: 60, grupo: 'Avisos', nome: 'Avisar quando uma etapa fica travada por', unidade: 'dias (0 = na hora)' },
  'transferencia.encaminhar_mensagens': { tipo: 'sim_nao', padrao: true, grupo: 'Unidades', nome: 'Mensagem nova de cliente transferido vai para a conversa da unidade de destino' },
  'catalogo.preco_proprio': { tipo: 'sim_nao', padrao: false, grupo: 'Catálogo', nome: 'A unidade pode ter preço próprio nos itens do catálogo da empresa' },
  'transferencia.permitida': { tipo: 'sim_nao', padrao: true, grupo: 'Unidades', nome: 'A unidade pode transferir clientes para outra unidade da empresa' },
  'transferencia.copiar_conversa': { tipo: 'sim_nao', padrao: true, grupo: 'Unidades', nome: 'Na transferência, levar o histórico da conversa junto' },
  'validacao.limite_rodadas': { tipo: 'numero', padrao: 2, min: 0, max: 20, grupo: 'Cliente no loop', nome: 'Rodadas de ajuste incluídas por entrega (quando o contrato não diz)', unidade: 'rodadas' },
  'validacao.concluir_etapa': { tipo: 'sim_nao', padrao: true, grupo: 'Cliente no loop', nome: 'Cliente aprovou tudo da etapa: concluir a etapa sozinho' },
  'avaliacao.nota_entrega': { tipo: 'sim_nao', padrao: true, grupo: 'Cliente no loop', nome: 'Pedir uma nota (0 a 10) quando o cliente aprova uma entrega' },
  'avaliacao.nps': { tipo: 'sim_nao', padrao: true, grupo: 'Cliente no loop', nome: 'Pedir o NPS quando um processo termina' },
  'carteira.inativo_dias': { tipo: 'numero', padrao: 180, min: 7, max: 3650, grupo: 'Carteira', nome: 'Sem comprar há mais de (e sem processo ou contrato ativo): cliente inativo', unidade: 'dias' },
  'carteira.risco_parcela_dias': { tipo: 'numero', padrao: 7, min: 0, max: 180, grupo: 'Carteira', nome: 'Parcela vencida há mais de: cliente em risco', unidade: 'dias' },
  'carteira.nota_risco': { tipo: 'numero', padrao: 6, min: 0, max: 10, grupo: 'Carteira', nome: 'Nota até (nos últimos 90 dias): cliente em risco', unidade: 'de 0 a 10' },
  'carteira.recompra_tolerancia': { tipo: 'numero', padrao: 7, min: 0, max: 365, grupo: 'Carteira', nome: 'Folga depois da data esperada de recompra antes de virar "em risco"', unidade: 'dias' },
  'carteira.renovacao_dias': { tipo: 'numero', padrao: 30, min: 1, max: 180, grupo: 'Carteira', nome: 'Abrir a renovação do contrato antes do fim', unidade: 'dias' },
  'comissao.pct_padrao': { tipo: 'numero', padrao: 0, min: 0, max: 100, grupo: 'Comissão', nome: 'Comissão padrão do vendedor sobre o que o cliente paga (0 = só quem tem percentual próprio)', unidade: '%' },
  'aviso.whatsapp': { tipo: 'sim_nao', padrao: true, grupo: 'Avisos', nome: 'Mandar os avisos também no WhatsApp de quem pediu (cada pessoa liga para si no sino)' },
  'aviso.whatsapp_por_hora': { tipo: 'numero', padrao: 10, min: 0, max: 100, grupo: 'Avisos', nome: 'No máximo tantos avisos por hora no WhatsApp de cada pessoa (0 = sem limite)', unidade: 'avisos' },
  'pacote.avisar_restantes': { tipo: 'numero', padrao: 1, min: 0, max: 20, grupo: 'Carteira', nome: 'Avisar o vendedor quando o pacote do cliente tiver tantas sessões sobrando (0 = só quando acabar)', unidade: 'sessões' },
  'horas.jornada_minutos': { tipo: 'numero', padrao: 480, min: 0, max: 1440, grupo: 'Horas', nome: 'Jornada padrão nos dias úteis (quem não tem jornada própria)', unidade: 'minutos (480 = 8h)' },
  'horas.adicional_pct': { tipo: 'numero', padrao: 50, min: 0, max: 300, grupo: 'Horas', nome: 'Adicional da hora extra', unidade: '%' },
  'horas.adicional_domingo_pct': { tipo: 'numero', padrao: 100, min: 0, max: 300, grupo: 'Horas', nome: 'Adicional da hora em domingo e feriado', unidade: '%' },
  'horas.aviso_extra_semana_horas': { tipo: 'numero', padrao: 10, min: 0, max: 80, grupo: 'Horas', nome: 'Avisar quando alguém passa de tantas horas extras na semana (0 = não avisar)', unidade: 'horas' },
  'status.semanal': { tipo: 'sim_nao', padrao: false, grupo: 'Cliente no loop', nome: 'Mandar o status dos processos ao cliente toda segunda (automático)' },
};

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_ajustes (
    empresa_id TEXT NOT NULL,
    chave TEXT NOT NULL,
    valor TEXT,
    travado INTEGER NOT NULL DEFAULT 0,
    atualizado_em TEXT NOT NULL,
    atualizado_por TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (empresa_id, chave)
  );
`);

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

function definicao(chave) {
  const def = AJUSTES[chave];
  if (!def) throw erro(400, `Ajuste desconhecido: ${chave}`);
  return def;
}

/** Valor normalizado, ou undefined se não vale (vazio, fora do tipo). Não lança. */
function normalizar(def, v) {
  if (v === undefined || v === null || v === '') return undefined;
  if (def.tipo === 'sim_nao') {
    if (v === true || v === 'true' || v === 1 || v === '1') return true;
    if (v === false || v === 'false' || v === 0 || v === '0') return false;
    return undefined;
  }
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(def.min, Math.min(def.max, Math.round(n))) : undefined;
}

/** Valida o que alguém mandou salvar. Lança 400 com a explicação. */
function validar(def, v) {
  if (def.tipo === 'sim_nao') {
    const b = normalizar(def, v);
    if (b === undefined) throw erro(400, `${def.nome}: use sim ou não.`);
    return b;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < def.min || n > def.max) throw erro(400, `${def.nome}: use um valor entre ${def.min} e ${def.max}.`);
  return Math.round(n);
}

function empresaDaUnidade(unidadeId) {
  return redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(unidadeId)?.empresa_id || null;
}

function camadaDaEmpresa(empresaId) {
  if (!empresaId) return {};
  const out = {};
  for (const r of redeDb.prepare('SELECT chave, valor, travado FROM rede_ajustes WHERE empresa_id = ?').all(empresaId)) {
    const def = AJUSTES[r.chave];
    if (!def) continue;
    let valor;
    try {
      valor = normalizar(def, JSON.parse(r.valor));
    } catch {
      valor = undefined;
    }
    out[r.chave] = { valor, travado: Boolean(r.travado) };
  }
  return out;
}

function resolver(chave, empresa, unidade) {
  const def = AJUSTES[chave];
  const e = empresa[chave];
  const u = normalizar(def, unidade[chave]);
  if (e?.travado && e.valor !== undefined) return { valor: e.valor, origem: 'empresa', travado: true };
  if (u !== undefined) return { valor: u, origem: 'unidade', travado: false };
  if (e?.valor !== undefined) return { valor: e.valor, origem: 'empresa', travado: false };
  return { valor: def.padrao, origem: 'padrao', travado: false };
}

export function lerAjuste(chave) {
  definicao(chave);
  const empresa = camadaDaEmpresa(empresaDaUnidade(unidadeAtualId()));
  return resolver(chave, empresa, getSetting('ajustes_v2', {}) || {}).valor;
}

/** Tudo o que a tela mostra: padrão, empresa (valor e trava), unidade e o que vale. */
export function listarAjustes() {
  const empresaId = empresaDaUnidade(unidadeAtualId());
  const empresa = camadaDaEmpresa(empresaId);
  const unidade = getSetting('ajustes_v2', {}) || {};
  return Object.entries(AJUSTES).map(([chave, d]) => {
    const r = resolver(chave, empresa, unidade);
    return {
      chave,
      nome: d.nome,
      grupo: d.grupo,
      tipo: d.tipo,
      unidadeMedida: d.unidade || null,
      min: d.min ?? null,
      max: d.max ?? null,
      padrao: d.padrao,
      empresa: empresa[chave]?.valor ?? null,
      travado: Boolean(empresa[chave]?.travado),
      unidade: normalizar(d, unidade[chave]) ?? null,
      valor: r.valor,
      origem: r.origem,
    };
  });
}

/** A unidade muda os seus. O que a empresa travou não muda aqui (409). null volta a herdar. */
// Quem precisa reagir quando uma regra muda (ex.: o catálogo, ao liberar ou travar preço próprio).
const ganchosDeRegra = [];
export function aoMudarRegra(fn) {
  ganchosDeRegra.push(fn);
}
function avisarRegras(empresaId, chaves) {
  for (const fn of ganchosDeRegra) {
    try {
      fn(empresaId, chaves);
    } catch (e) {
      console.error('[ajustes] gancho:', e?.message || e);
    }
  }
}

export function salvarAjustes(patch = {}) {
  const empresa = camadaDaEmpresa(empresaDaUnidade(unidadeAtualId()));
  const atual = { ...(getSetting('ajustes_v2', {}) || {}) };
  for (const [k, v] of Object.entries(patch)) {
    const def = definicao(k);
    if (empresa[k]?.travado) throw erro(409, `“${def.nome}” foi definido pela empresa e está travado.`);
    if (v === null) delete atual[k];
    else atual[k] = validar(def, v);
  }
  setSetting('ajustes_v2', atual);
  avisarRegras(empresaDaUnidade(unidadeAtualId()), Object.keys(patch));
  return listarAjustes();
}

/** A empresa define padrão e trava: { chave: { valor, travado } }. valor null tira o padrão da empresa. */
export function salvarAjustesDaEmpresa(empresaId, patch = {}, autorNome = '') {
  if (!empresaId) throw erro(404, 'Empresa não encontrada.');
  const t = new Date().toISOString();
  const up = redeDb.prepare(
    `INSERT INTO rede_ajustes (empresa_id, chave, valor, travado, atualizado_em, atualizado_por) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(empresa_id, chave) DO UPDATE SET valor = excluded.valor, travado = excluded.travado, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`
  );
  const apaga = redeDb.prepare('DELETE FROM rede_ajustes WHERE empresa_id = ? AND chave = ?');
  for (const [k, corpo] of Object.entries(patch)) {
    const def = definicao(k);
    const valor = corpo?.valor === null || corpo?.valor === undefined || corpo?.valor === '' ? null : validar(def, corpo.valor);
    const travado = Boolean(corpo?.travado);
    if (travado && valor === null) throw erro(400, `${def.nome}: para travar, defina o valor da empresa.`);
    if (valor === null && !travado) apaga.run(empresaId, k);
    else up.run(empresaId, k, JSON.stringify(valor), travado ? 1 : 0, t, String(autorNome || '').slice(0, 120));
  }
  avisarRegras(empresaId, Object.keys(patch));
  return listarAjustes();
}

/** Empresa com 2+ unidades ativas: o padrão dela se define na Central (com 1 só, dentro da própria unidade). */
export function empresaNaCentral(empresaId) {
  if (!empresaId) return false;
  return redeDb.prepare("SELECT COUNT(*) n FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa'").get(empresaId).n > 1;
}
/** Quem pode definir o padrão desta empresa na Central: o dono, ou quem entra pela empresa e edita Configurações numa unidade dela. */
export function podeDefinirEmpresa(user, empresaId) {
  if (!user || !empresaId) return false;
  if (ehDono(user)) return true;
  const temEmpresa = redeDb.prepare("SELECT 1 FROM rede_acessos WHERE user_id = ? AND tipo = 'empresa' AND alvo_id = ?").get(user.id, empresaId);
  if (!temEmpresa) return false;
  const unidades = redeDb.prepare("SELECT id FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa'").all(empresaId).map((r) => r.id);
  return unidades.some((u) => pode(permissoesNaUnidade(user.id, u), 'configuracoes', 'editar'));
}
/** A visão da Central: cada ajuste com o padrão do ZapFlow, o da empresa, a trava e quais unidades mudaram. */
export function listarDaEmpresa(empresaId) {
  const empresa = camadaDaEmpresa(empresaId);
  const unidades = redeDb.prepare("SELECT id, nome FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa' ORDER BY principal DESC, nome").all(empresaId);
  const daUnidade = new Map(unidades.map((u) => [u.id, naUnidade(u.id, () => getSetting('ajustes_v2', {}) || {})]));
  return Object.entries(AJUSTES).map(([chave, d]) => {
    const mudaram = unidades
      .map((u) => ({ id: u.id, nome: u.nome, valor: normalizar(d, daUnidade.get(u.id)[chave]) }))
      .filter((x) => x.valor !== undefined);
    return {
      chave,
      nome: d.nome,
      grupo: d.grupo,
      tipo: d.tipo,
      unidadeMedida: d.unidade || null,
      min: d.min ?? null,
      max: d.max ?? null,
      padrao: d.padrao,
      empresa: empresa[chave]?.valor ?? null,
      travado: Boolean(empresa[chave]?.travado),
      // Com trava, o valor da unidade fica guardado mas não vale.
      unidades: mudaram.map((x) => ({ ...x, valendo: !empresa[chave]?.travado })),
    };
  });
}

/** Quem define pela empresa: o dono, ou quem entra pela empresa inteira e pode editar Configurações. */
export function podeDefinirPelaEmpresa(user, unidadeId) {
  if (!user) return false;
  if (ehDono(user)) return true;
  const empresaId = empresaDaUnidade(unidadeId);
  const temEmpresa = redeDb.prepare("SELECT 1 FROM rede_acessos WHERE user_id = ? AND tipo = 'empresa' AND alvo_id = ?").get(user.id, empresaId);
  return Boolean(temEmpresa) && pode(permissoesNaUnidade(user.id, unidadeId), 'configuracoes', 'editar');
}

export function registerAjustesRoutes(app) {
  const responder = (res, fn) => {
    try {
      res.json(fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha nos ajustes.' });
    }
  };
  const empresaPode = (req) => req.authType !== 'session' || podeDefinirPelaEmpresa(req.authUser, req.unidadeId || unidadeAtualId());
  // Só quem abre a Central (o dono, com 2+ unidades) é mandado para lá; o gestor da empresa sem Central segue definindo aqui.
  const naCentral = (req) => req.authType === 'session' && ehDono(req.authUser) && empresaNaCentral(empresaDaUnidade(req.unidadeId || unidadeAtualId()));
  app.get('/api/ajustes', (req, res) => responder(res, () => ({ ajustes: listarAjustes(), podeEmpresa: empresaPode(req), empresaNaCentral: naCentral(req) })));
  app.patch('/api/ajustes', (req, res) => responder(res, () => ({ ajustes: salvarAjustes(req.body || {}), podeEmpresa: empresaPode(req), empresaNaCentral: naCentral(req) })));
  app.patch('/api/ajustes/empresa', (req, res) =>
    responder(res, () => {
      if (!empresaPode(req)) throw erro(403, 'Só o dono ou o gestor da empresa define o padrão da empresa.');
      const empresaId = empresaDaUnidade(req.unidadeId || unidadeAtualId());
      // Empresa com várias unidades: o padrão dela mora na Central, não dentro de uma unidade.
      if (naCentral(req)) throw erro(409, 'Esta empresa tem mais de uma unidade: o padrão dela se define na Central › Regras.');
      return { ajustes: salvarAjustesDaEmpresa(empresaId, req.body || {}, req.authUser?.name || ''), podeEmpresa: true, empresaNaCentral: false };
    })
  );

  // Central › Regras: o padrão de cada empresa (que trava ou não as unidades dela).
  const empresasQuePode = (user) =>
    redeDb
      .prepare("SELECT id, nome, cor FROM rede_empresas WHERE status = 'ativa' ORDER BY nome")
      .all()
      .filter((e) => podeDefinirEmpresa(user, e.id))
      .map((e) => ({ ...e, unidades: redeDb.prepare("SELECT COUNT(*) n FROM rede_unidades WHERE empresa_id = ? AND status = 'ativa'").get(e.id).n }));
  app.get('/api/rede/regras', (req, res) =>
    responder(res, () => {
      if (req.authType !== 'session' || !req.authUser) throw erro(403, 'Entre com seu login.');
      return { empresas: empresasQuePode(req.authUser) };
    })
  );
  app.get('/api/rede/regras/:empresa', (req, res) =>
    responder(res, () => {
      if (req.authType !== 'session' || !podeDefinirEmpresa(req.authUser, req.params.empresa)) throw erro(403, 'Só o dono ou o gestor da empresa vê as regras dela.');
      return { ajustes: listarDaEmpresa(req.params.empresa) };
    })
  );
  app.patch('/api/rede/regras/:empresa', (req, res) =>
    responder(res, () => {
      if (req.authType !== 'session' || !podeDefinirEmpresa(req.authUser, req.params.empresa)) throw erro(403, 'Só o dono ou o gestor da empresa define as regras dela.');
      if (!redeDb.prepare("SELECT 1 FROM rede_empresas WHERE id = ? AND status = 'ativa'").get(req.params.empresa)) throw erro(404, 'Empresa não encontrada.');
      salvarAjustesDaEmpresa(req.params.empresa, req.body || {}, req.authUser?.name || '');
      return { ajustes: listarDaEmpresa(req.params.empresa) };
    })
  );
}
