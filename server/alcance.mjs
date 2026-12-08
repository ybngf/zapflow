// Cargos 2.0: alcance e valores, aplicados no servidor.
//
// O cargo diz, por módulo, de quem a pessoa enxerga os registros:
//   meus    → o que é dela (cliente da carteira dela ou que ela atende, processo que ela toca)
//   equipe  → o dela + o de quem está abaixo dela na hierarquia, nesta unidade
//   unidade → tudo da unidade
// e se ela vê valores em R$ (verValores). Isso vale na API: listas saem filtradas,
// fichas de fora do alcance respondem 403, e valores saem zerados para quem não vê.
// Dono, integração (token) e cargo com alcance "unidade" passam direto.
import { db } from './db.mjs';
import { ehDono, redeDb } from './rede.mjs';
import { alcanceNoModulo, permissoesNaUnidade, pode, temEspecial } from './permissoes.mjs';
import { setorLiberaPara } from './setores.mjs';
import { isClosedCommercialStage, isLostCommercialStage } from './metrics-unified.mjs';

const MODULOS_DO_CLIENTE = ['clientes', 'conversas', 'funil', 'propostas', 'contratos', 'processos', 'agenda'];

function contexto(req) {
  // Guardado na requisição (inclusive o "é o dono"): roda uma vez por cliente da lista, e
  // o ehDono é uma consulta ao banco. Com 10 mil clientes eram 10 mil consultas.
  const quem = req.authUser?.id || '';
  if (req._alcance !== undefined && req._alcanceDe === quem) return req._alcance;
  req._alcanceDe = quem;
  if (req.authType !== 'session' || !req.authUser || ehDono(req.authUser)) return (req._alcance = null);
  const perm = req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId);
  req._alcance = { perm, eu: req.authUser.id, pessoas: new Map() };
  return req._alcance;
}

/** Pessoas no alcance de quem tem `perm` nesta unidade. null = a unidade toda. (Também usado pela Gestão.) */
export function pessoasNoAlcanceDe(userId, unidadeId, perm, modulo) {
  const a = alcanceNoModulo(perm, modulo);
  if (a === 'unidade') return null;
  const set = new Set([userId]);
  if (a === 'equipe') {
    const unidade = redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(unidadeId);
    const ids = redeDb
      .prepare(
        `SELECT DISTINCT a.user_id FROM rede_acessos a JOIN auth_users u ON u.id = a.user_id
         WHERE u.dono = 0 AND ((a.tipo = 'unidade' AND a.alvo_id = ?) OR (a.tipo = 'empresa' AND a.alvo_id = ?))`
      )
      .all(unidadeId, unidade?.empresa_id || '')
      .map((r) => r.user_id);
    for (const id of ids) if ((permissoesNaUnidade(id, unidadeId).nivel ?? 99) > (perm.nivel ?? 99)) set.add(id);
  }
  return set;
}

/** Pessoas cujos registros entram no alcance do módulo. null = a unidade toda. */
export function pessoasDoAlcance(req, modulo) {
  const ctx = contexto(req);
  if (!ctx) return null;
  const a = alcanceNoModulo(ctx.perm, modulo);
  if (a === 'unidade') return null;
  if (!ctx.pessoas.has(a)) ctx.pessoas.set(a, pessoasNoAlcanceDe(ctx.eu, req.unidadeId, ctx.perm, modulo));
  return ctx.pessoas.get(a);
}

/** Quem atende a fila vê (e pega) as conversas e os leads que ainda não têm dono. */
export function atendeFila(req) {
  const ctx = contexto(req);
  return !ctx || alcanceNoModulo(ctx.perm, 'conversas') === 'unidade' || temEspecial(ctx.perm, 'atender_fila');
}

/** O cliente entra no alcance do módulo? */
function clienteNoModulo(req, modulo, c) {
  const p = pessoasDoAlcance(req, modulo);
  if (!p) return true;
  if (!c) return false;
  if (p.has(c.vendedor_id) || p.has(c.atendente_id)) return true;
  // Sem dono nenhum (lead que ainda não fechou, ninguém atende): é da unidade, fica à vista
  // de quem abre o módulo. Nas conversas, só se o setor deixar (a fila de sempre).
  if (!c.vendedor_id && !c.atendente_id && modulo !== 'conversas') return atendeFila(req);
  // Conversa sem atendente na fila de um setor meu: é da minha mão (como já era).
  // Cliente da carteira de outra pessoa não vira "fila livre" só porque ninguém atende agora.
  if (modulo === 'conversas' && !c.atendente_id && (p.has(c.vendedor_id) || (!c.vendedor_id && atendeFila(req)))) return setorLiberaPara(c.setor_id, req.authUser.id);
  return false;
}

/**
 * O cliente aparece na lista e na ficha? Quem manda é o alcance de Clientes (e o de Conversas,
 * para a conversa de quem ela atende). Os outros módulos filtram só os próprios registros:
 * a agenda da unidade não abre a carteira inteira. Sem Clientes nem Conversas, vale o primeiro
 * módulo com cliente que o cargo abre.
 */
export function clienteVisivel(req, c) {
  const ctx = contexto(req);
  if (!ctx) return true;
  const guias = ['clientes', 'conversas'].filter((m) => pode(ctx.perm, m, 'ver'));
  const mods = guias.length ? guias : MODULOS_DO_CLIENTE.filter((m) => pode(ctx.perm, m, 'ver'));
  return mods.some((m) => clienteNoModulo(req, m, c));
}

const lerCliente = (id) => (id ? db.prepare('SELECT id, vendedor_id, atendente_id, setor_id FROM contacts WHERE id = ?').get(id) : null);

function contratoVisivel(req, k) {
  if (!k) return true;
  const p = pessoasDoAlcance(req, 'contratos');
  if (!p) return true;
  return p.has(k.vendedor_id) || clienteNoModulo(req, 'contratos', lerCliente(k.contact_id));
}

function processoVisivel(req, pr) {
  if (!pr) return true;
  const p = pessoasDoAlcance(req, 'processos');
  if (!p) return true;
  if (p.has(pr.responsavel_id)) return true;
  try {
    if (db.prepare('SELECT 1 FROM processo_etapas WHERE processo_id = ? AND responsavel_id IN (' + [...p].map(() => '?').join(',') + ') LIMIT 1').get(pr.id, ...p)) return true;
  } catch {}
  return clienteNoModulo(req, 'processos', lerCliente(pr.cliente_id));
}

// Um SELECT por item (proposta, pedido, reunião) virava milhares de consultas no bootstrap:
// os clientes lidos ficam guardados na requisição.
const porCliente = (req, modulo) => {
  if (!req._clientesLidos) req._clientesLidos = new Map();
  const cache = req._clientesLidos;
  return (x) => {
    const id = x?.contact_id ?? x?.cliente_id ?? x?.contactId;
    if (!cache.has(id)) cache.set(id, lerCliente(id));
    return clienteNoModulo(req, modulo, cache.get(id));
  };
};

// ─── Valores em R$ ───────────────────────────────────────────────────────────
// Chaves de dinheiro que saem zeradas para quem não vê valores. Lista explícita:
// nada de "zerar tudo que é número".
const CHAVES_DE_VALOR = new Set([
  'deal_value', 'total_amount', 'refunded_amount', 'unit_cost', 'total_cost', 'amount', 'amount_cents', 'paid_cents', 'discount_cents',
  'price', 'cost', 'valor', 'valor_total', 'valorTotal', 'totalCents', 'total_cents', 'value_cents', 'valor_cents',
  'recorrenteMes', 'recebido', 'aReceber', 'a_receber', 'receita', 'margem', 'custo', 'custo_real', 'lucro', 'ticketMedio',
  'ltv', 'saldo', 'contratado', 'em_aberto', 'emAberto', 'vencido_valor', 'comissao', 'comissao_cents',
  // As mesmas em camelCase (a Consulta e algumas telas devolvem assim).
  'dealValue', 'totalAmount', 'refundedAmount', 'unitCost', 'totalCost', 'amountCents', 'paidCents', 'discountCents',
  'valueCents', 'valorCents', 'aReceberCents', 'vencidoValor', 'comissaoCents', 'custoReal', 'receitaTotal', 'valorDoNegocio',
]);

function semValores(v, fundo = 0) {
  if (fundo > 12 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => semValores(x, fundo + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = CHAVES_DE_VALOR.has(k) && typeof x === 'number' ? 0 : semValores(x, fundo + 1);
  return out;
}

// ─── Consulta IA ─────────────────────────────────────────────────────────────
// A Consulta lê a unidade inteira (busca, ficha, conversas, números). Para cargo que vê só
// parte dos clientes, ela mostraria o que a ficha esconde: fica para quem vê Clientes da unidade.
export function consultaLiberada(req) {
  const ctx = contexto(req);
  if (!ctx) return true;
  return pode(ctx.perm, 'clientes', 'ver') && alcanceNoModulo(ctx.perm, 'clientes') === 'unidade';
}

/** Ação confirmada na Consulta: pede a mesma permissão (e o mesmo alcance) da tela normal. */
export function motivoContraAcaoDaConsulta(req, action, payload = {}) {
  const ctx = contexto(req);
  if (!ctx) return null;
  const precisa = {
    create_lead: payload.contactId ? ['funil', 'editar'] : ['clientes', 'criar'],
    pipeline: ['funil', 'editar'],
    link_customer: ['clientes', 'editar'],
    propose_followup: ['conversas', 'ver'],
  }[action];
  if (precisa && !pode(ctx.perm, precisa[0], precisa[1])) return 'Seu cargo não dá acesso a isto.';
  const id = payload.contactId || payload.contact_id;
  if (id) {
    const c = lerCliente(String(id));
    const modulo = precisa?.[0] || 'clientes';
    if (c && !(modulo === 'clientes' ? clienteVisivel(req, c) : clienteNoModulo(req, modulo, c))) return 'Isto está fora do alcance do seu cargo.';
  }
  return null;
}

/** Tira os valores em R$ de um texto (resposta da Consulta para quem não vê valores). */
export function semReais(v) {
  if (typeof v === 'string') return v.replace(/R\$\s?-?[\d.,]+(\s?(mil|milhões|milhão|k))?/gi, 'R$ •••');
  if (Array.isArray(v)) return v.map(semReais);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, semReais(x)]));
  return v;
}

export function veValores(req) {
  const ctx = contexto(req);
  return !ctx || ctx.perm.verValores !== false;
}

// ─── Fichas: 403 fora do alcance ──────────────────────────────────────────────
// As rotas da conversa (mensagens, enviar, assumir…) já têm o porteiro do atendimento.
const ROTA_DA_CONVERSA = /^\/api\/contacts\/[^/]+\/(messages|send|send-audio|audio-upload|image-upload|pix|followup|automation|notas)(\/|$)/i;
const FICHAS = [
  [/^\/api\/(contacts|customers|clientes)\/([^/]+)(\/|$)/i, (req, id) => {
    const c = lerCliente(id);
    if (!c) return true;
    // Na conversa, o porteiro do atendimento decide (com os códigos dele); aqui só o caso que ele
    // não cobre: ninguém atende e o cliente é da carteira de outra pessoa, fora do alcance.
    if (ROTA_DA_CONVERSA.test(req.path)) return Boolean(c.atendente_id) || (!c.vendedor_id && atendeFila(req)) || clienteVisivel(req, c);
    return clienteVisivel(req, c);
  }],
  [/^\/api\/contratos\/([^/]+)(\/|$)/i, (req, id) => contratoVisivel(req, db.prepare('SELECT contact_id, vendedor_id FROM fin_contracts WHERE id = ?').get(id))],
  [/^\/api\/proposals\/([^/]+)(\/|$)/i, (req, id) => {
    const pr = db.prepare('SELECT contact_id FROM proposals WHERE id = ?').get(id);
    return !pr || clienteNoModulo(req, 'propostas', lerCliente(pr.contact_id));
  }],
  [/^\/api\/processos\/([^/]+)(\/|$)/i, (req, id) => {
    if (['modelos', 'equipe'].includes(id)) return true;
    let pr = null;
    try {
      pr = db.prepare('SELECT id, cliente_id, responsavel_id FROM processos WHERE id = ?').get(id);
    } catch {}
    return processoVisivel(req, pr);
  }],
];

// ─── Rotas irmãs: o registro aponta para um cliente ─────────────────────────────
// Pedido, reunião, cartão do funil, pós-venda, pacote, negociação, campos e rastro são do
// cliente: valem as mesmas regras da ficha. Sem isto, "só os meus" levava 403 na ficha do
// cliente do colega, mas mexia no pedido, na reunião e no funil dele pela rota ao lado.
const um = (sql, id) => {
  try {
    return id ? db.prepare(sql).get(id) || null : null;
  } catch {
    return null;
  }
};
// Registro que não existe passa: a rota responde 404/400 do jeito dela.
const doCliente = (req, modulo, registro, campo = 'contact_id') => !registro || clienteNoModulo(req, modulo, lerCliente(registro[campo]));
const clienteDoCorpo = (req, modulo, id) => {
  if (!id) return true;
  const c = lerCliente(String(id));
  return !c || (modulo === 'clientes' ? clienteVisivel(req, c) : clienteNoModulo(req, modulo, c));
};
const pedido = (id) => um('SELECT contact_id FROM orders WHERE id = ?', id);
const reuniao = (id) => um('SELECT contact_id FROM meetings WHERE id = ?', id);
const contrato = (id) => um('SELECT contact_id, vendedor_id FROM fin_contracts WHERE id = ?', id);
const processo = (id) => um('SELECT id, cliente_id, responsavel_id FROM processos WHERE id = ?', id);
const fichaDoCliente = (req, id) => {
  const c = lerCliente(id);
  return !c || clienteVisivel(req, c);
};
const cartaoDoFunil = (req, board, id) => {
  if (!id) return true;
  if (board === 'operational') return doCliente(req, 'funil', pedido(id));
  if (board === 'commercial') return clienteDoCorpo(req, 'funil', id);
  // Sem quadro (histórico): o id pode ser de cliente ou de pedido.
  const c = lerCliente(id);
  return c ? clienteNoModulo(req, 'funil', c) : doCliente(req, 'funil', pedido(id));
};

// [métodos (null = todos), caminho, (req, ...grupos) => pode?]
const REGISTROS = [
  [['POST'], /^\/api\/kanban\/move$/i, (req) => cartaoDoFunil(req, String(req.body?.board || ''), String(req.body?.entityId || ''))],
  [['GET'], /^\/api\/kanban\/history$/i, (req) => cartaoDoFunil(req, String(req.query?.board || ''), req.query?.entityId ? String(req.query.entityId) : '')],
  [['POST'], /^\/api\/orders$/i, (req) => clienteDoCorpo(req, 'funil', req.body?.contact_id)],
  [null, /^\/api\/orders\/([^/]+)(\/|$)/i, (req, id) => doCliente(req, 'funil', pedido(id))],
  [['POST'], /^\/api\/meetings$/i, (req) => clienteDoCorpo(req, 'agenda', req.body?.contactId || req.body?.contact_id)],
  // Reunião sem cliente (interna) segue a lista: fica à vista de quem abre a Agenda.
  [null, /^\/api\/meetings\/(?!availability$)([^/]+)(\/|$)/i, (req, id) => {
    const m = reuniao(id);
    return !m?.contact_id || doCliente(req, 'agenda', m);
  }],
  [['POST'], /^\/api\/proposals$/i, (req) => clienteDoCorpo(req, 'propostas', req.body?.contact_id)],
  [['POST'], /^\/api\/pos-venda$/i, (req) => clienteDoCorpo(req, 'clientes', req.body?.cliente_id)],
  [null, /^\/api\/pos-venda\/([^/]+)\//i, (req, id) => {
    const pv = um('SELECT cliente_id FROM pos_venda WHERE id = ?', id);
    return !pv || fichaDoCliente(req, pv.cliente_id);
  }],
  [null, /^\/api\/pacotes\/usos\/([^/]+)\//i, (req, id) => {
    const p = um('SELECT p.cliente_id FROM pacote_usos u JOIN pacotes p ON p.id = u.pacote_id WHERE u.id = ?', id);
    return !p || fichaDoCliente(req, p.cliente_id);
  }],
  [null, /^\/api\/pacotes\/(?!usos\/)([^/]+)\//i, (req, id) => {
    const p = um('SELECT cliente_id FROM pacotes WHERE id = ?', id);
    return !p || fichaDoCliente(req, p.cliente_id);
  }],
  [['POST'], /^\/api\/negociacoes$/i, (req) => clienteDoCorpo(req, 'contratos', req.body?.cliente_id)],
  [null, /^\/api\/negociacoes\/([^/]+)(\/|$)/i, (req, id) => doCliente(req, 'contratos', um('SELECT cliente_id FROM negociacoes WHERE id = ?', id), 'cliente_id')],
  [null, /^\/api\/campos\/cliente\/([^/]+)$/i, (req, id) => fichaDoCliente(req, id)],
  [null, /^\/api\/campos\/processo\/([^/]+)$/i, (req, id) => processoVisivel(req, processo(id))],
  [null, /^\/api\/campos\/contrato\/([^/]+)$/i, (req, id) => contratoVisivel(req, contrato(id))],
  [['GET'], /^\/api\/rastro\/([^/]+)\/([^/]+)$/i, (req, tipo, id) => {
    switch (String(tipo).toLowerCase()) {
      case 'cliente': return fichaDoCliente(req, id);
      case 'proposta': return doCliente(req, 'propostas', um('SELECT contact_id FROM proposals WHERE id = ?', id));
      case 'contrato': return contratoVisivel(req, contrato(id));
      case 'parcela': {
        const e = um('SELECT contact_id FROM fin_entries WHERE id = ?', id);
        return !e?.contact_id || fichaDoCliente(req, e.contact_id);
      }
      case 'pedido': return doCliente(req, 'funil', pedido(id));
      case 'processo': return processoVisivel(req, processo(id));
      default: return true;
    }
  }],
];

// ─── Números do Painel no alcance ─────────────────────────────────────────────
/** Para o computeUnifiedMetrics: null quando o cargo vê a unidade toda. */
export function filtroClienteDasMetricas(req) {
  if (!contexto(req) || !algumRestrito(req)) return null;
  const visiveis = new Set(
    db.prepare('SELECT id, vendedor_id, atendente_id, setor_id FROM contacts').all().filter((c) => clienteVisivel(req, c)).map((c) => c.id)
  );
  return (id) => visiveis.has(id);
}

// ─── Contagens do menu no alcance ───────────────────────────────────────────────
// Os números da barra lateral (clientes, funil, propostas) contam só o que a pessoa enxerga.
function algumRestrito(req) {
  return ['clientes', 'conversas', 'funil', 'propostas'].some((m) => pessoasDoAlcance(req, m));
}

function contagensNoAlcance(req) {
  const contatos = db.prepare('SELECT id, stage, vendedor_id, atendente_id, setor_id FROM contacts').all();
  const visiveis = contatos.filter((c) => clienteVisivel(req, c));
  const noFunil = contatos.filter((c) => clienteNoModulo(req, 'funil', c));
  const idsFunil = new Set(noFunil.map((c) => c.id));
  const pedidos = db.prepare("SELECT contact_id FROM orders WHERE COALESCE(op_stage, '') NOT IN ('concluido', 'cancelado')").all().filter((o) => idsFunil.has(o.contact_id));
  const propostas = db.prepare('SELECT contact_id FROM proposals').all().filter(porCliente(req, 'propostas'));
  return {
    customers: visiveis.length,
    inboxTotal: visiveis.length,
    proposals: propostas.length,
    kanbanActive: noFunil.filter((c) => !isClosedCommercialStage(c.stage) && !isLostCommercialStage(c.stage)).length + pedidos.length,
  };
}

function ajustarMetricas(req, m) {
  if (!m?.sidebar || !algumRestrito(req)) return m;
  return { ...m, sidebar: { ...m.sidebar, ...contagensNoAlcance(req) } };
}

// ─── Listas: filtradas na saída ───────────────────────────────────────────────
function filtrarLista(req, caminho, corpo) {
  if (!corpo || typeof corpo !== 'object') return corpo;
  if (caminho === '/api/bootstrap') {
    const out = { ...corpo };
    if (Array.isArray(out.contacts)) out.contacts = out.contacts.filter((c) => clienteVisivel(req, c));
    if (Array.isArray(out.proposals)) out.proposals = out.proposals.filter(porCliente(req, 'propostas'));
    if (Array.isArray(out.orders)) out.orders = out.orders.filter(porCliente(req, 'funil'));
    if (Array.isArray(out.meetings)) out.meetings = out.meetings.filter((m) => !(m.contact_id || m.contactId) || porCliente(req, 'agenda')(m));
    if (Array.isArray(out.kanbanHistory)) out.kanbanHistory = out.kanbanHistory.filter((h) => !(h.contact_id || h.contactId) || porCliente(req, 'funil')(h));
    if (out.unifiedMetrics) out.unifiedMetrics = ajustarMetricas(req, out.unifiedMetrics);
    return out;
  }
  if (caminho === '/api/metrics/unified') return corpo.metrics ? { ...corpo, metrics: ajustarMetricas(req, corpo.metrics) } : ajustarMetricas(req, corpo);
  if (caminho === '/api/contacts' && Array.isArray(corpo)) return corpo.filter((c) => clienteVisivel(req, c));
  if (caminho === '/api/contratos' && Array.isArray(corpo.contratos)) {
    return { ...corpo, contratos: corpo.contratos.filter((k) => contratoVisivel(req, { contact_id: k.contact_id ?? k.contactId, vendedor_id: k.vendedor_id ?? k.vendedorId })) };
  }
  if (caminho === '/api/processos' && Array.isArray(corpo.processos)) {
    return { ...corpo, processos: corpo.processos.filter((p) => processoVisivel(req, { id: p.id, cliente_id: p.cliente_id ?? p.clienteId, responsavel_id: p.responsavel_id ?? p.responsavelId })) };
  }
  if (caminho === '/api/consult/contacts' && Array.isArray(corpo.items)) {
    return { ...corpo, items: corpo.items.filter((c) => clienteVisivel(req, lerCliente(c.id))) };
  }
  if (caminho === '/api/negociacoes' && Array.isArray(corpo.negociacoes)) {
    return { ...corpo, negociacoes: corpo.negociacoes.filter((n) => clienteNoModulo(req, 'contratos', lerCliente(n.clienteId ?? n.cliente_id))) };
  }
  if (caminho === '/api/kanban/history' && Array.isArray(corpo.history)) {
    return { ...corpo, history: corpo.history.filter((h) => cartaoDoFunil(req, h.board, h.entity_id ?? h.entityId)) };
  }
  if (caminho === '/api/meetings' && Array.isArray(corpo.meetings)) {
    return { ...corpo, meetings: corpo.meetings.filter((m) => !(m.contact_id || m.contactId) || porCliente(req, 'agenda')(m)) };
  }
  return corpo;
}

export function alcanceMiddleware(req, res, next) {
  const ctx = contexto(req);
  // Mesmo caminho que o roteador e a tabela de permissões enxergam: sem diferença de
  // maiúscula nem barra no fim (o roteador já recusa variações; aqui é a segunda trava).
  const caminho = req.path.replace(/\/+$/, '') || '/';
  if (!ctx || !/^\/api\//i.test(caminho)) return next();
  for (const [re, ok] of FICHAS) {
    const m = caminho.match(re);
    if (!m) continue;
    const id = decodeURIComponent(m[m.length - 2]);
    if (!ok(req, id)) {
      req.negadoPor = 'fora do alcance do cargo';
      return res.status(403).json({ error: 'Isto está fora do alcance do seu cargo.', code: 'FORA_DO_ALCANCE' });
    }
    break;
  }
  for (const [metodos, re, ok] of REGISTROS) {
    if (metodos && !metodos.includes(req.method)) continue;
    const m = caminho.match(re);
    if (!m) continue;
    const grupos = m.slice(1).filter((g) => g !== undefined && g !== '/' && g !== '').map((g) => decodeURIComponent(g));
    if (!ok(req, ...grupos)) {
      req.negadoPor = 'fora do alcance do cargo';
      return res.status(403).json({ error: 'Isto está fora do alcance do seu cargo.', code: 'FORA_DO_ALCANCE' });
    }
  }
  const json = res.json.bind(res);
  const valores = veValores(req);
  res.json = (corpo) => {
    if (res.statusCode >= 400) return json(corpo);
    let out = req.method === 'GET' ? filtrarLista(req, caminho.toLowerCase(), corpo) : corpo;
    if (!valores) out = semValores(out);
    return json(out);
  };
  return next();
}
