// Minha mesa (V2): a tela inicial de cada pessoa, montada pelo cargo dela.
//
// Cada cargo diz quais blocos aparecem (permissoes.mesa). Sem lista própria, o padrão sai das
// permissões: quem gerencia a equipe vê a equipe e os gargalos; quem cuida da agenda sem vender
// vê a recepção; quem vende vê propostas e comissões; o financeiro vê o caixa do dia. Um bloco só
// aparece se o cargo tem o módulo que ele mostra: a mesa nunca abre dado que a pessoa não veria.
import { aoAbrirUnidade, db, getSetting, horaLocal, inicioDoDiaLocal, localDate, marcosDoMes } from './db.mjs';
import { ehDono, redeDb, unidadeDaRequisicao } from './rede.mjs';
import { permissoesNaUnidade, pode, temEspecial } from './permissoes.mjs';
import { agendaDaEquipe, muralDe, pessoasDoEscopo } from './equipe.mjs';
import { gestaoDaUnidade } from './central-gestao.mjs';
import { horasDaPessoa, cronometroDe, inicioDaSemana } from './horas.mjs';
import { listarComissoes } from './comissoes.mjs';
import { criarAviso } from './avisos.mjs';

export const BLOCOS_DA_MESA = [
  { id: 'agenda', nome: 'Minha agenda de hoje', exige: null },
  { id: 'recepcao', nome: 'Recepção: quem vem hoje na unidade', exige: ['agenda', 'ver'] },
  { id: 'conversas', nome: 'Conversas esperando resposta', exige: ['conversas', 'ver'] },
  { id: 'etapas', nome: 'Minhas etapas e prazos', exige: ['processos', 'ver'] },
  { id: 'propostas', nome: 'Propostas esperando o cliente', exige: ['propostas', 'ver'] },
  { id: 'comissoes', nome: 'Minhas comissões', exige: null },
  { id: 'caixa', nome: 'Caixa do dia', exige: ['financeiro', 'ver'] },
  { id: 'equipe', nome: 'Equipe hoje', exige: 'gerenciar_equipe' },
  { id: 'gargalos', nome: 'O que está travando a unidade', exige: ['processos', 'ver'] },
  { id: 'mural', nome: 'Mural de avisos', exige: null },
  { id: 'horas', nome: 'Minhas horas', exige: ['processos', 'ver'] },
  { id: 'vendas', nome: 'Vendas do mês e funil', exige: ['funil', 'ver'] },
  { id: 'cobranca', nome: 'Cobrança: quem deve e o que entra', exige: ['financeiro', 'ver'] },
  { id: 'atendimento', nome: 'Meu atendimento hoje', exige: ['conversas', 'ver'] },
];
const IDS = new Set(BLOCOS_DA_MESA.map((b) => b.id));

aoAbrirUnidade(() => {
  try {
    db.exec('ALTER TABLE meetings ADD COLUMN chegou_em TEXT');
  } catch {}
});

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });

function permitido(perm, dono, b) {
  if (dono || !b.exige) return true;
  if (typeof b.exige === 'string') return temEspecial(perm, b.exige);
  return pode(perm, b.exige[0], b.exige[1]);
}

/** O padrão de cada perfil quando o cargo não escolheu os blocos. */
export function blocosPadrao(perm, dono) {
  if (dono) return ['equipe', 'gargalos', 'caixa', 'conversas', 'mural', 'agenda'];
  const g = temEspecial(perm, 'gerenciar_equipe');
  const vende = pode(perm, 'funil', 'criar') || pode(perm, 'propostas', 'criar');
  const fin = pode(perm, 'financeiro', 'editar');
  const recepcao = pode(perm, 'agenda', 'criar') && !vende && !fin;
  const atende = pode(perm, 'conversas', 'editar') || pode(perm, 'conversas', 'criar');
  if (g) return ['equipe', 'vendas', 'gargalos', 'conversas', 'agenda', 'etapas', 'mural'];
  if (fin) return ['cobranca', 'caixa', 'agenda', 'etapas', 'mural'];
  if (vende) return ['vendas', 'propostas', 'conversas', 'agenda', 'comissoes', 'etapas', 'mural'];
  if (atende) return ['atendimento', 'conversas', 'agenda', 'etapas', 'horas', 'mural'];
  if (recepcao) return MESA_RECEPCAO;
  return ['etapas', 'agenda', 'horas', 'mural', 'conversas'];
}

// O modelo "Recepcionista" nasceu com esta lista; quem não mexeu nela ganha a nova (com o atendimento).
const MESA_ANTIGA_RECEPCAO = 'recepcao,conversas,agenda,mural';
export const MESA_RECEPCAO = ['recepcao', 'atendimento', 'conversas', 'agenda', 'mural'];

export function blocosDaPessoa(user, unidadeId) {
  const dono = ehDono(user);
  const perm = permissoesNaUnidade(user.id, unidadeId);
  const lista = Array.isArray(perm.mesa) && perm.mesa.join() === MESA_ANTIGA_RECEPCAO ? MESA_RECEPCAO : perm.mesa;
  const escolhidos = Array.isArray(lista) && lista.length ? lista.filter((id) => IDS.has(id)) : blocosPadrao(perm, dono);
  // Blocos que são só dinheiro da unidade somem para quem o cargo esconde os valores em R$
  // (as comissões ficam: são o dinheiro da própria pessoa).
  const soDinheiro = new Set(['caixa', 'cobranca']);
  const semValores = !dono && perm?.verValores === false;
  return { perm, dono, blocos: escolhidos.filter((id) => permitido(perm, dono, BLOCOS_DA_MESA.find((b) => b.id === id)) && !(semValores && soDinheiro.has(id))) };
}

const hojeLocal = () => localDate();
const nomeContato = (id) => db.prepare('SELECT name FROM contacts WHERE id = ?').get(id)?.name || 'Cliente';

function blocoAgenda(user, hoje) {
  const { eventos } = agendaDaEquipe(user, { de: `${hoje}T00:00:00.000Z`, ate: `${hoje}T23:59:59.999Z`, so: 'meus' });
  const clientes = db
    .prepare(
      `SELECT m.id, m.title, m.scheduled_at, m.status, m.contact_id FROM meetings m JOIN contacts c ON c.id = m.contact_id
       WHERE m.status = 'scheduled' AND substr(m.scheduled_at, 1, 10) = ? AND c.atendente_id = ? ORDER BY m.scheduled_at`
    )
    .all(hoje, user.id);
  const itens = [
    ...eventos.filter((e) => !e.cancelado && e.minhaResposta !== 'nao_vou').map((e) => ({ tipo: 'equipe', id: e.id, titulo: e.titulo, sub: `${e.tipoNome} · ${e.onde}`, inicio: e.inicio, fim: e.fim, diaInteiro: e.diaInteiro, cor: e.cor, pendente: e.minhaResposta === 'pendente' })),
    ...clientes.map((m) => ({ tipo: 'cliente', id: m.id, titulo: m.title, sub: nomeContato(m.contact_id), inicio: m.scheduled_at, fim: null, diaInteiro: false, cor: '#0ea5e9', clienteId: m.contact_id })),
  ].sort((a, b) => a.inicio.localeCompare(b.inicio));
  return { itens };
}

function blocoRecepcao(hoje) {
  const lista = db
    .prepare(
      `SELECT m.id, m.title, m.scheduled_at, m.status, m.chegou_em, m.contact_id, c.name, c.phone, c.atendente_nome FROM meetings m JOIN contacts c ON c.id = m.contact_id
       WHERE m.status != 'canceled' AND substr(m.scheduled_at, 1, 10) = ? ORDER BY m.scheduled_at`
    )
    .all(hoje);
  return {
    itens: lista.map((m) => ({ id: m.id, titulo: m.title, inicio: m.scheduled_at, cliente: m.name, telefone: m.phone, clienteId: m.contact_id, quem: m.atendente_nome || '', chegou: m.chegou_em, feito: m.status === 'done' })),
    total: lista.length,
    chegaram: lista.filter((m) => m.chegou_em).length,
  };
}

function blocoConversas(user, perm, dono) {
  const todas = dono || temEspecial(perm, 'ver_todas_conversas');
  const linhas = db
    .prepare(
      `SELECT c.id, c.name, c.atendente_id, c.atendente_nome, m.created_at, m.body FROM contacts c
       JOIN messages m ON m.contact_id = c.id
       JOIN (SELECT contact_id, MAX(created_at) mx FROM messages GROUP BY contact_id) u ON u.contact_id = m.contact_id AND u.mx = m.created_at
       WHERE m.sender = 'client' AND c.finalizada_em IS NULL
       ORDER BY m.created_at ASC LIMIT 200`
    )
    .all()
    .filter((c) => todas || c.atendente_id === user.id || !c.atendente_id);
  return {
    total: linhas.length,
    minhas: linhas.filter((c) => c.atendente_id === user.id).length,
    itens: linhas.slice(0, 6).map((c) => ({ id: c.id, nome: c.name, desde: c.created_at, previa: String(c.body || '').slice(0, 90), quem: c.atendente_nome || null })),
  };
}

function blocoEtapas(user, hoje) {
  const linhas = db
    .prepare(
      `SELECT e.id, e.nome, e.status, e.data_prevista, p.id pid, p.numero, p.titulo, p.cliente_id FROM processo_etapas e JOIN processos p ON p.id = e.processo_id
       WHERE e.responsavel_id = ? AND e.status NOT IN ('concluida', 'pulada') AND p.status NOT IN ('concluido', 'cancelado')
       ORDER BY COALESCE(e.data_prevista, '9999') LIMIT 40`
    )
    .all(user.id);
  const itens = linhas.map((e) => ({
    id: e.id,
    nome: e.nome,
    processoId: e.pid,
    processo: `${e.numero} · ${e.titulo}`,
    cliente: nomeContato(e.cliente_id),
    prevista: e.data_prevista,
    situacao: e.status === 'bloqueada' ? 'travada' : e.data_prevista && e.data_prevista < hoje ? 'atrasada' : e.data_prevista === hoje ? 'hoje' : 'depois',
  }));
  return { itens: itens.slice(0, 8), atrasadas: itens.filter((i) => i.situacao === 'atrasada').length, hoje: itens.filter((i) => i.situacao === 'hoje').length, total: itens.length };
}

function blocoPropostas() {
  const linhas = db
    .prepare("SELECT id, title, amount, contact_id, status, created_at FROM proposals WHERE doc_type = 'proposta' AND status = 'sent' AND contrato_id IS NULL ORDER BY created_at DESC LIMIT 50")
    .all();
  return {
    total: linhas.length,
    valor: linhas.reduce((s, p) => s + Number(p.amount || 0), 0),
    itens: linhas.slice(0, 6).map((p) => ({ id: p.id, titulo: p.title, valor: Number(p.amount || 0), cliente: nomeContato(p.contact_id), clienteId: p.contact_id, desde: p.created_at })),
  };
}

function blocoComissoes(user) {
  const r = listarComissoes({ vendedorId: user.id });
  const itens = r.itens || [];
  const soma = (st) => itens.filter((i) => i.status === st).reduce((s, i) => s + i.valorCents, 0);
  return { aPagarCents: soma('a_pagar'), pagasCents: soma('paga'), quantas: itens.length };
}

function blocoEquipe(unidadeId, hoje) {
  const pessoas = pessoasDoEscopo('unidade', unidadeId).filter((p) => !p.dono);
  const limite = Date.now() - 5 * 60_000;
  const pres = new Map(db.prepare('SELECT user_id, disponivel, visto_em FROM wa_presenca').all().map((p) => [p.user_id, p]));
  const eventosHoje = redeDb
    .prepare(
      `SELECT e.tipo, e.titulo, p.user_id FROM rede_eventos e JOIN rede_evento_pessoas p ON p.evento_id = e.id
       WHERE e.cancelado_em IS NULL AND p.resposta != 'nao_vou' AND substr(e.inicio, 1, 10) <= ? AND substr(e.fim, 1, 10) >= ?`
    )
    .all(hoje, hoje);
  const crono = new Map(redeDb.prepare('SELECT user_id, inicio, descricao FROM rede_cronometros').all().map((c) => [c.user_id, c]));
  const lista = pessoas.map((p) => {
    const ev = eventosHoje.filter((e) => e.user_id === p.id);
    const folga = ev.find((e) => e.tipo === 'folga');
    const plantao = ev.find((e) => e.tipo === 'plantao');
    const pr = pres.get(p.id);
    const c = crono.get(p.id);
    return {
      id: p.id,
      nome: p.name,
      estado: folga ? 'folga' : pr && pr.disponivel && Date.parse(pr.visto_em) >= limite ? 'online' : 'fora',
      plantao: Boolean(plantao),
      cronometro: c ? { desde: c.inicio, descricao: c.descricao } : null,
      compromissos: ev.filter((e) => e.tipo !== 'folga').length,
    };
  });
  return {
    pessoas: lista,
    online: lista.filter((p) => p.estado === 'online').length,
    folga: lista.filter((p) => p.estado === 'folga').length,
    trabalhando: lista.filter((p) => p.cronometro).length,
  };
}

function blocoGargalos(perm, userId) {
  // No alcance do cargo: quem vê só os seus processos vê só os gargalos deles.
  const g = gestaoDaUnidade({ perm, userId }).operacional;
  if (!g) return null;
  const top = [...g.listas.atrasados, ...g.listas.travados].slice(0, 5);
  return { numeros: g.numeros, itens: top, gargalos: g.gargalos.slice(0, 3).map((x) => ({ nome: `${x.modelo} › ${x.etapa}`, atrasos: x.atrasos, travas: x.travas, mediaDias: x.mediaDias })) };
}

function blocoCaixa(perm) {
  const f = gestaoDaUnidade({ perm }).financeira;
  if (!f) return null;
  const hoje = hojeLocal();
  const venceHoje = db
    .prepare("SELECT COUNT(*) n, COALESCE(SUM(amount_cents - paid_cents), 0) v FROM fin_entries WHERE entry_type = 'income' AND status IN ('pending', 'partial') AND substr(due_date, 1, 10) = ?")
    .get(hoje);
  return { ...f.numeros, venceHojeCents: Number(venceHoje?.v || 0), venceHojeQtd: Number(venceHoje?.n || 0) };
}

function blocoHoras(user, hoje) {
  const semana = horasDaPessoa(user.id, { de: inicioDaSemana(hoje), ate: hoje });
  const dia = semana.dias.find((d) => d.data === hoje);
  return { hoje: { feito: dia?.feito || 0, esperado: dia?.esperado || 0 }, semana: semana.totais, cronometro: cronometroDe(user.id) };
}

const FECHADO = "('fechado', 'ganho', 'won', 'concluido', 'cliente')";
const FORA_DO_FUNIL = "('fechado', 'ganho', 'won', 'concluido', 'cliente', 'perdido', 'lost')";
const QUANDO = 'COALESCE(updated_at, created_at)';
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86400_000);
const somaDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00`) + n * 86400_000).toISOString().slice(0, 10);

/** Vendas: as da pessoa (carteira ou atendimento) ou, para quem gerencia, as da unidade inteira. */
function blocoVendas(user, perm, dono, unidadeId) {
  const daUnidade = dono || temEspecial(perm, 'gerenciar_equipe');
  const veValores = dono || perm?.verValores !== false;
  const meu = daUnidade ? '1 = 1' : '(vendedor_id = @u OR (vendedor_id IS NULL AND atendente_id = @u))';
  const u = daUnidade ? {} : { u: user.id };
  // Mês e "até o mesmo dia do mês passado" no fuso da operação (os horários são gravados em UTC).
  const { iniMes: ini, iniPassado, fimDiaPassado } = marcosDoMes();
  const soma = (de, ate) =>
    db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(deal_value), 0) v FROM contacts WHERE ${meu} AND stage IN ${FECHADO} AND ${QUANDO} >= @de AND ${QUANDO} < @ate`).get({ ...u, de, ate });
  const mes = soma(ini, new Date(Date.now() + 60_000).toISOString());
  const passadoAteHoje = soma(iniPassado, fimDiaPassado);
  const passadoInteiro = soma(iniPassado, ini);
  const etapas = new Map(db.prepare(`SELECT stage, COUNT(*) n, COALESCE(SUM(deal_value), 0) v FROM contacts WHERE ${meu} AND stage NOT IN ${FORA_DO_FUNIL} GROUP BY stage`).all(u).map((e) => [e.stage, e]));
  const conf = Array.isArray(getSetting('commercial_stages')) ? getSetting('commercial_stages') : [];
  const funil = conf.filter((c) => !/fechad|ganh|won|perd|lost|cliente|conclu/i.test(c.id)).map((c) => ({ etapa: c.id, nome: c.label || c.id, qtd: etapas.get(c.id)?.n || 0, valor: etapas.get(c.id)?.v || 0 }));
  const meta = daUnidade ? Number(redeDb.prepare('SELECT meta_mes FROM rede_unidades WHERE id = ?').get(unidadeId)?.meta_mes) || 0 : 0;
  const v = (x) => (veValores ? x : null);
  return {
    escopo: daUnidade ? 'unidade' : 'minhas',
    mes: { qtd: mes.n, valor: v(mes.v) },
    passadoAteHoje: { qtd: passadoAteHoje.n, valor: v(passadoAteHoje.v) },
    passadoInteiro: { qtd: passadoInteiro.n, valor: v(passadoInteiro.v) },
    meta: v(meta || null),
    funil: funil.map((f) => ({ ...f, valor: v(f.valor) })),
    abertos: { qtd: funil.reduce((s, f) => s + f.qtd, 0), valor: v(funil.reduce((s, f) => s + f.valor, 0)) },
  };
}

/** Cobrança do financeiro: vencido por idade, quem mais deve, o que entra na semana e o que sai. */
function blocoCobranca() {
  const hoje = hojeLocal();
  const ABERTO = "status IN ('pending', 'partial', 'overdue')";
  const vencidos = db
    .prepare(`SELECT contact_id, title, substr(due_date, 1, 10) dia, amount_cents - paid_cents v FROM fin_entries WHERE entry_type = 'income' AND ${ABERTO} AND substr(due_date, 1, 10) < ? AND amount_cents > paid_cents`)
    .all(hoje);
  const faixas = [
    { rotulo: '1–7 dias', ate: 7 },
    { rotulo: '8–30', ate: 30 },
    { rotulo: '31–90', ate: 90 },
    { rotulo: '+90', ate: Infinity },
  ].map((f) => ({ ...f, qtd: 0, valorCents: 0 }));
  const porCliente = new Map();
  for (const e of vencidos) {
    const dias = diasEntre(e.dia, hoje);
    const f = faixas.find((x) => dias <= x.ate);
    f.qtd += 1;
    f.valorCents += e.v;
    const c = porCliente.get(e.contact_id || '') || { clienteId: e.contact_id || null, valorCents: 0, qtd: 0, maisAntigo: e.dia };
    c.valorCents += e.v;
    c.qtd += 1;
    if (e.dia < c.maisAntigo) c.maisAntigo = e.dia;
    porCliente.set(e.contact_id || '', c);
  }
  const devedores = [...porCliente.values()]
    .sort((a, b) => b.valorCents - a.valorCents)
    .slice(0, 5)
    .map((c) => ({ ...c, nome: c.clienteId ? nomeContato(c.clienteId) : 'Sem cliente vinculado', dias: diasEntre(c.maisAntigo, hoje) }));
  const fim7 = somaDias(hoje, 6);
  const entra = new Map(
    db
      .prepare(`SELECT substr(due_date, 1, 10) dia, COALESCE(SUM(amount_cents - paid_cents), 0) v FROM fin_entries WHERE entry_type = 'income' AND ${ABERTO} AND substr(due_date, 1, 10) BETWEEN ? AND ? GROUP BY dia`)
      .all(hoje, fim7)
      .map((r) => [r.dia, r.v])
  );
  const proximos7 = Array.from({ length: 7 }, (_, i) => ({ dia: somaDias(hoje, i), valorCents: Number(entra.get(somaDias(hoje, i)) || 0) }));
  const pagar = db
    .prepare(`SELECT title, substr(due_date, 1, 10) dia, amount_cents - paid_cents v FROM fin_entries WHERE entry_type = 'expense' AND ${ABERTO} AND substr(due_date, 1, 10) <= ? AND amount_cents > paid_cents ORDER BY due_date LIMIT 200`)
    .all(fim7);
  const mesIni = `${hoje.slice(0, 7)}-01`;
  const mesFim = `${hoje.slice(0, 7)}-31`;
  const doMes = db
    .prepare(`SELECT COALESCE(SUM(amount_cents), 0) previsto, COALESCE(SUM(paid_cents), 0) recebido FROM fin_entries WHERE entry_type = 'income' AND status NOT IN ('canceled', 'refunded') AND substr(due_date, 1, 10) BETWEEN ? AND ?`)
    .get(mesIni, mesFim);
  return {
    vencidoCents: faixas.reduce((s, f) => s + f.valorCents, 0),
    faixas: faixas.map(({ rotulo, qtd, valorCents }) => ({ rotulo, qtd, valorCents })),
    devedores,
    proximos7,
    mes: { previstoCents: Number(doMes?.previsto || 0), recebidoCents: Number(doMes?.recebido || 0) },
    pagar: {
      vencidoCents: pagar.filter((p) => p.dia < hoje).reduce((s, p) => s + p.v, 0),
      semanaCents: pagar.filter((p) => p.dia >= hoje).reduce((s, p) => s + p.v, 0),
      itens: pagar.slice(0, 4).map((p) => ({ titulo: p.title, dia: p.dia, valorCents: p.v })),
    },
  };
}

/** Atendimento: as conversas da pessoa hoje (ou de todas, se o cargo vê todas). Só contagem e tempo. */
function blocoAtendimento(user, perm, dono) {
  const todas = dono || temEspecial(perm, 'ver_todas_conversas');
  const minhas = todas ? '1 = 1' : 'c.atendente_id = @u';
  const eu = todas ? {} : { u: user.id };
  const p = { ...eu, meia: inicioDoDiaLocal() };
  const comigo = db.prepare('SELECT COUNT(*) n FROM contacts c WHERE c.atendente_id = ? AND c.finalizada_em IS NULL').get(user.id).n;
  const finalizadas = db.prepare(`SELECT COUNT(*) n FROM contacts c WHERE ${minhas} AND c.finalizada_em >= @meia`).get(p).n;
  const porHora = Array(24).fill(0);
  for (const m of db.prepare(`SELECT m.created_at FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${minhas} AND m.sender = 'client' AND m.created_at >= @meia LIMIT 20000`).all(p)) {
    porHora[horaLocal(m.created_at)] += 1;
  }
  // Mediana de espera (cliente escreve → alguém responde), últimos 7 dias, nas conversas do alcance.
  const desde7 = new Date(Date.now() - 7 * 86400_000).toISOString();
  const msgs = db.prepare(`SELECT m.contact_id, m.sender, m.created_at FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${minhas} AND m.created_at >= @d ORDER BY m.contact_id, m.created_at LIMIT 50000`).all({ ...eu, d: desde7 });
  const esperas = [];
  let contato = null;
  let desdeCliente = null;
  for (const m of msgs) {
    if (m.contact_id !== contato) {
      contato = m.contact_id;
      desdeCliente = null;
    }
    if (m.sender === 'client') desdeCliente ??= m.created_at;
    else if (desdeCliente) {
      esperas.push((Date.parse(m.created_at) - Date.parse(desdeCliente)) / 60000);
      desdeCliente = null;
    }
  }
  esperas.sort((a, b) => a - b);
  return {
    escopo: todas ? 'unidade' : 'minhas',
    comigo,
    finalizadasHoje: finalizadas,
    mensagensHoje: porHora.reduce((a, b) => a + b, 0),
    porHora,
    respostaMin: esperas.length ? Math.round(esperas[Math.floor(esperas.length / 2)] * 10) / 10 : null,
  };
}

export function montarMesa(user) {
  const unidadeId = unidadeDaRequisicao();
  const hoje = hojeLocal();
  const { perm, dono, blocos } = blocosDaPessoa(user, unidadeId);
  const dados = {};
  const seguro = (id, fn) => {
    try {
      const v = fn();
      if (v) dados[id] = v;
    } catch (e) {
      dados[id] = { erro: e.message || 'Falha ao montar.' };
    }
  };
  for (const id of blocos) {
    if (id === 'agenda') seguro(id, () => blocoAgenda(user, hoje));
    if (id === 'recepcao') seguro(id, () => blocoRecepcao(hoje));
    if (id === 'conversas') seguro(id, () => blocoConversas(user, perm, dono));
    if (id === 'etapas') seguro(id, () => blocoEtapas(user, hoje));
    if (id === 'propostas') seguro(id, () => blocoPropostas());
    if (id === 'comissoes') seguro(id, () => blocoComissoes(user));
    if (id === 'caixa') seguro(id, () => blocoCaixa(dono ? null : perm));
    if (id === 'equipe') seguro(id, () => blocoEquipe(unidadeId, hoje));
    if (id === 'gargalos') seguro(id, () => blocoGargalos(dono ? null : perm, user.id));
    if (id === 'mural') seguro(id, () => ({ posts: muralDe(user).slice(0, 4) }));
    if (id === 'horas') seguro(id, () => blocoHoras(user, hoje));
    if (id === 'vendas') seguro(id, () => blocoVendas(user, perm, dono, unidadeId));
    if (id === 'cobranca') seguro(id, () => blocoCobranca());
    if (id === 'atendimento') seguro(id, () => blocoAtendimento(user, perm, dono));
  }
  const cargo = redeDb
    .prepare(
      `SELECT c.nome FROM rede_acessos a JOIN rede_cargos c ON c.id = a.cargo_id JOIN rede_unidades u ON u.id = ?
       WHERE a.user_id = ? AND ((a.tipo = 'unidade' AND a.alvo_id = u.id) OR (a.tipo = 'empresa' AND a.alvo_id = u.empresa_id)) LIMIT 1`
    )
    .get(unidadeId, user.id)?.nome;
  return { hoje, pessoa: { id: user.id, nome: user.name || '', cargo: dono ? 'Dono' : cargo || '' }, blocos, dados };
}

/** Recepção: o cliente chegou. Marca a hora e avisa quem atende o cliente. */
export function marcarChegada(user, meetingId) {
  const m = db.prepare('SELECT m.id, m.title, m.chegou_em, m.contact_id, c.name, c.atendente_id FROM meetings m JOIN contacts c ON c.id = m.contact_id WHERE m.id = ?').get(meetingId);
  if (!m) throw erro(404, 'Compromisso não encontrado.');
  if (m.chegou_em) return { chegou: m.chegou_em };
  const t = new Date().toISOString();
  db.prepare('UPDATE meetings SET chegou_em = ? WHERE id = ?').run(t, meetingId);
  if (m.atendente_id && m.atendente_id !== user.id) {
    criarAviso({ chave: `chegou:${meetingId}`, tipo: 'recepcao', titulo: `${m.name} chegou`, texto: `${m.title} · avisado por ${user.name || 'recepção'}`, clienteId: m.contact_id, responsavelId: m.atendente_id });
  }
  return { chegou: t };
}

export function registerMesaRoutes(app) {
  const r = (fn) => (req, res) => {
    try {
      if (req.authType !== 'session' || !req.authUser) throw erro(403, 'Entre com seu login.');
      res.json(fn(req));
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha na mesa.' });
    }
  };
  app.get('/api/mesa', r((req) => montarMesa(req.authUser)));
  app.get('/api/mesa/blocos', r(() => ({ blocos: BLOCOS_DA_MESA })));
  app.post(
    '/api/mesa/recepcao/:id/chegou',
    r((req) => {
      const perm = permissoesNaUnidade(req.authUser.id, unidadeDaRequisicao());
      if (!ehDono(req.authUser) && !pode(perm, 'agenda', 'editar')) throw erro(403, 'Marcar chegada pede a agenda (editar).');
      return marcarChegada(req.authUser, req.params.id);
    })
  );
}
