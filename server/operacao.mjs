/**
 * Andar da rede: a operação vista de cima, unidade por unidade.
 *
 * - Placar: cada unidade numa linha (quem está esperando resposta, tempo de
 *   resposta, o que fechou, meta do mês, o que está na mesa, WhatsApp).
 * - Fila: as conversas esperando resposta em todas as unidades, numa lista só.
 *
 * Só entram as unidades que a pessoa pode abrir, e em cada uma valem as regras
 * do cargo dela ali: sem "painel" a unidade não aparece no placar, sem
 * "conversas" não entra na fila, sem "ver todas as conversas" só aparecem as
 * conversas dela e as sem dono. Nada aqui grava em banco de unidade.
 */
import { db, getSetting, horaLocal, inicioDoDiaLocal, localDate, marcosDoMes, naUnidade } from './db.mjs';
import { ehDono, obterUnidade, redeDb, unidadesPermitidas } from './rede.mjs';
import { permissoesNaUnidade, pode, temEspecial } from './permissoes.mjs';
import { formatarNumero, listarNumeros } from './wa-numeros.mjs';
import { unidadeFormatada } from './mapa.mjs';
import { setorLiberaPara } from './setores.mjs';

try {
  redeDb.exec('ALTER TABLE rede_unidades ADD COLUMN meta_mes REAL');
} catch {}

export const FECHADO = "('fechado', 'ganho', 'won', 'concluido', 'cliente')";
const FORA_DO_FUNIL = "('fechado', 'ganho', 'won', 'concluido', 'cliente', 'perdido', 'lost')";
const MIN = 60_000;

const somarDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function inicioDoPeriodo(periodo) {
  const d = new Date();
  if (periodo === '7d') return new Date(Date.now() - 7 * 86400_000);
  if (periodo === '30d') return new Date(Date.now() - 30 * 86400_000);
  return new Date(inicioDoDiaLocal());
}

/** Última mensagem de cada conversa em que quem falou por último foi o cliente. */
function esperandoResposta() {
  return db
    .prepare(
      `SELECT c.id, c.name, c.stage, c.deal_value, c.atendente_id, c.atendente_nome, c.setor_id, m.body, m.created_at
       FROM messages m
       JOIN (SELECT contact_id, MAX(created_at) AS ult FROM messages GROUP BY contact_id) x
         ON x.contact_id = m.contact_id AND x.ult = m.created_at
       JOIN contacts c ON c.id = m.contact_id
       WHERE m.sender = 'client'
       ORDER BY m.created_at ASC`
    )
    .all();
}

/** Mediana, em minutos, entre o cliente escrever e alguém (gente ou IA) responder, nos últimos 7 dias. */
function tempoDeResposta() {
  const desde = new Date(Date.now() - 7 * 86400_000).toISOString();
  const msgs = db
    .prepare("SELECT contact_id, sender, created_at FROM messages WHERE created_at >= ? AND sender != 'system' ORDER BY contact_id, created_at LIMIT 20000")
    .all(desde);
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
      esperas.push((Date.parse(m.created_at) - Date.parse(desdeCliente)) / MIN);
      desdeCliente = null;
    }
  }
  if (!esperas.length) return null;
  esperas.sort((a, b) => a - b);
  return Math.round(esperas[Math.floor(esperas.length / 2)] * 10) / 10;
}

function numerosDaUnidade() {
  const numeros = listarNumeros().map((n) => formatarNumero(n));
  return { total: numeros.length, conectados: numeros.filter((n) => n.status === 'connected').length };
}

function placarDaUnidade(periodo) {
  const desde = inicioDoPeriodo(periodo).toISOString();
  const { iniMes } = marcosDoMes();
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const quando = 'COALESCE(updated_at, created_at)';
  const fechado = q(`SELECT COUNT(*) n, COALESCE(SUM(deal_value), 0) v FROM contacts WHERE stage IN ${FECHADO} AND ${quando} >= ?`, desde);
  const doMes = q(`SELECT COALESCE(SUM(deal_value), 0) v FROM contacts WHERE stage IN ${FECHADO} AND ${quando} >= ?`, iniMes).v;
  const novos = q('SELECT COUNT(*) n FROM contacts WHERE created_at >= ?', desde).n;
  const mesa = q(`SELECT COUNT(*) n, COALESCE(SUM(deal_value), 0) v FROM contacts WHERE stage NOT IN ${FORA_DO_FUNIL}`);
  const ultimaVenda = q(`SELECT MAX(${quando}) t FROM contacts WHERE stage IN ${FECHADO}`).t;
  const espera = esperandoResposta();
  // Funil agora (quantos e quanto em cada etapa) e o fechado de cada um dos últimos 14 dias.
  const etapas = db.prepare('SELECT stage, COUNT(*) n, COALESCE(SUM(deal_value), 0) v FROM contacts GROUP BY stage').all();
  // Dia no fuso da operação: os horários são gravados em UTC, então o agrupamento é feito aqui.
  const dia0 = somarDias(localDate(), -13);
  const porDia = new Map();
  for (const r of db.prepare(`SELECT ${quando} t, deal_value FROM contacts WHERE stage IN ${FECHADO} AND ${quando} >= ?`).all(inicioDoDiaLocal(dia0))) {
    const k = localDate(r.t);
    const acc = porDia.get(k) || { v: 0, n: 0 };
    acc.v += Number(r.deal_value) || 0;
    acc.n += 1;
    porDia.set(k, acc);
  }
  const serie14 = Array.from({ length: 14 }, (_, i) => {
    const d = somarDias(dia0, i);
    return { dia: d, valor: porDia.get(d)?.v || 0, vendas: porDia.get(d)?.n || 0 };
  });
  return {
    // Na ordem e com os nomes do funil configurado na unidade.
    etapas: (() => {
      const conf = Array.isArray(getSetting('commercial_stages')) ? getSetting('commercial_stages') : [];
      const porId = new Map(etapas.map((e) => [e.stage, e]));
      return conf.map((c) => ({ etapa: c.id, nome: c.label || c.id, qtd: porId.get(c.id)?.n || 0, valor: porId.get(c.id)?.v || 0 }));
    })(),
    serie14,
    esperando: espera.length,
    semDono: espera.filter((c) => !c.atendente_id).length,
    maisAntigo: espera[0]?.created_at || null,
    respostaMin: tempoDeResposta(),
    fechados: fechado.n,
    fechadoValor: fechado.v,
    fechadoMes: doMes,
    novos,
    conversao: novos > 0 ? Math.round((fechado.n / novos) * 100) : null,
    mesaQtd: mesa.n,
    mesaValor: mesa.v,
    ultimaVenda,
    whatsapp: numerosDaUnidade(),
  };
}

/** O que está pegando fogo numa unidade, em frases curtas. */
function alertas(p, meta) {
  const a = [];
  // Unidade sem número nenhum aparece na coluna do WhatsApp; alerta é número que caiu.
  if (p.whatsapp.conectados < p.whatsapp.total) a.push({ tipo: 'whatsapp', texto: `${p.whatsapp.total - p.whatsapp.conectados} de ${p.whatsapp.total} números fora do ar` });
  if (p.maisAntigo && Date.now() - Date.parse(p.maisAntigo) > 30 * MIN) a.push({ tipo: 'espera', texto: `Cliente esperando há ${duracao(Date.now() - Date.parse(p.maisAntigo))}` });
  if (p.semDono > 0) a.push({ tipo: 'fila', texto: `${p.semDono} ${p.semDono === 1 ? 'conversa' : 'conversas'} sem atendente` });
  if (meta > 0) {
    const hoje = new Date();
    const diasNoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
    const ritmo = (p.fechadoMes / Math.max(1, hoje.getDate())) * diasNoMes;
    if (hoje.getDate() >= 5 && ritmo < meta * 0.9) a.push({ tipo: 'meta', texto: `No ritmo atual fecha o mês em ${Math.round((ritmo / meta) * 100)}% da meta` });
  }
  return a;
}

function duracao(ms) {
  const m = Math.round(ms / MIN);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${String(m % 60).padStart(2, '0')}`;
  return `${Math.floor(h / 24)} dia${h >= 48 ? 's' : ''}`;
}

/** R$ só para quem tem funil ou financeiro E o cargo não esconde valores (Cargos 2.0). */
function mostraValores(user, perm, modulos = ['funil', 'financeiro']) {
  if (ehDono(user)) return true;
  if (perm?.verValores === false) return false;
  return modulos.some((m) => pode(perm, m));
}

function unidadesDaPessoa(user, modulo) {
  return unidadesPermitidas(user)
    .map((id) => ({ id, perm: permissoesNaUnidade(user.id, id) }))
    .filter((x) => pode(x.perm, modulo));
}

export function registerOperacaoRoutes(app) {
  app.get('/api/rede/operacao/placar', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    const periodo = ['hoje', '7d', '30d'].includes(req.query.periodo) ? req.query.periodo : 'hoje';
    const linhas = [];
    for (const { id, perm } of unidadesDaPessoa(req.authUser, 'painel')) {
      const u = obterUnidade(id);
      if (!u) continue;
      const p = naUnidade(id, () => placarDaUnidade(periodo));
      const meta = Number(u.meta_mes) || 0;
      // Sem funil nem financeiro no cargo: os valores em reais não aparecem.
      const veValores = mostraValores(req.authUser, perm);
      linhas.push({
        ...unidadeFormatada(u),
        ...p,
        ...(veValores ? {} : { fechadoValor: null, fechadoMes: null, mesaValor: null, etapas: p.etapas.map((e) => ({ ...e, valor: null })), serie14: p.serie14.map((d) => ({ ...d, valor: null })) }),
        meta: veValores ? meta : null,
        podeMeta: ehDono(req.authUser) || temEspecial(perm, 'gerenciar_equipe'),
        alertas: alertas(p, veValores ? meta : 0),
      });
    }
    res.json({ ok: true, periodo, agora: new Date().toISOString(), unidades: linhas });
  });

  // Início da Central: o que o placar não traz. Mês passado até o mesmo dia (para comparar) e
  // quantas mensagens de cliente chegaram em cada hora de hoje. Só contagens, nada de conteúdo;
  // por hora só entram as unidades em que a pessoa vê todas as conversas.
  app.get('/api/rede/inicio', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    const hoje = new Date();
    const quando = 'COALESCE(updated_at, created_at)';
    const porHora = Array(24).fill(0);
    const unidades = [];
    for (const { id, perm } of unidadesDaPessoa(req.authUser, 'painel')) {
      if (!obterUnidade(id)) continue;
      const dono = ehDono(req.authUser);
      const veValores = mostraValores(req.authUser, perm);
      const todas = dono || (pode(perm, 'conversas') && temEspecial(perm, 'ver_todas_conversas'));
      naUnidade(id, () => {
        const { iniMes, iniPassado, fimPassado, meiaNoite } = marcosDoMes();
        const passado = db
          .prepare(`SELECT COALESCE(SUM(deal_value), 0) v, COUNT(*) n FROM contacts WHERE stage IN ${FECHADO} AND ${quando} >= ? AND ${quando} < ?`)
          .get(iniPassado, fimPassado);
        const mes = db.prepare(`SELECT COUNT(*) n FROM contacts WHERE stage IN ${FECHADO} AND ${quando} >= ?`).get(iniMes);
        if (todas) {
          for (const m of db.prepare("SELECT created_at FROM messages WHERE sender = 'client' AND created_at >= ? LIMIT 50000").all(meiaNoite)) {
            const h = horaLocal(m.created_at);
            if (h >= 0 && h < 24) porHora[h] += 1;
          }
        }
        unidades.push({ id, vendasMes: mes.n, vendasMesPassado: passado.n, fechadoMesPassado: veValores ? passado.v : null });
      });
    }
    res.json({ ok: true, agora: hoje.toISOString(), porHora, unidades });
  });

  app.get('/api/rede/operacao/fila', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    const itens = [];
    for (const { id, perm } of unidadesDaPessoa(req.authUser, 'conversas')) {
      const u = obterUnidade(id);
      if (!u) continue;
      const base = unidadeFormatada(u);
      const todas = ehDono(req.authUser) || temEspecial(perm, 'ver_todas_conversas');
      const veValores = mostraValores(req.authUser, perm, ['funil']);
      const esperando = naUnidade(id, () =>
        esperandoResposta().filter(
          (c) =>
            todas ||
            c.atendente_id === req.authUser.id ||
            // Sem dono: só aparece se a fila do setor dela é aberta para esta pessoa (como na tela da unidade).
            (!c.atendente_id && setorLiberaPara(c.setor_id, req.authUser.id))
        )
      );
      for (const c of esperando) {
        itens.push({
          unidadeId: id,
          unidade: base.nome,
          empresa: base.empresa,
          cor: base.cor,
          contatoId: c.id,
          nome: c.name,
          trecho: String(c.body || '').replace(/\s+/g, ' ').slice(0, 140),
          desde: c.created_at,
          atendente: c.atendente_nome || null,
          meu: c.atendente_id === req.authUser.id,
          etapa: c.stage,
          valor: veValores ? Number(c.deal_value) || 0 : null,
        });
      }
    }
    itens.sort((a, b) => a.desde.localeCompare(b.desde));
    res.json({ ok: true, total: itens.length, itens: itens.slice(0, 500) });
  });

  app.patch('/api/rede/operacao/meta/:id', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    const id = String(req.params.id || '');
    if (!unidadesPermitidas(req.authUser).includes(id)) return res.status(403).json({ error: 'Você não tem acesso a esta unidade.' });
    if (!ehDono(req.authUser) && !temEspecial(permissoesNaUnidade(req.authUser.id, id), 'gerenciar_equipe')) {
      return res.status(403).json({ error: 'Só o dono ou o gestor da unidade define a meta.' });
    }
    const valor = Number(req.body?.valor);
    if (!Number.isFinite(valor) || valor < 0 || valor > 1e10) return res.status(400).json({ error: 'Meta inválida.' });
    redeDb.prepare('UPDATE rede_unidades SET meta_mes = ?, atualizado_em = ? WHERE id = ?').run(valor || null, new Date().toISOString(), id);
    res.json({ ok: true, meta: valor });
  });
}
