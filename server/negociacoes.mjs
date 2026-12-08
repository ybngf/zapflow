// Negociações dentro do cliente (V2, Fase 3): toda mudança combinada depois do fechamento.
//
// Tipos (só rótulo; o que vale são os efeitos): serviço a mais, mudança de escopo, novo prazo,
// desconto, cancelamento parcial, outro.
// Efeitos, aplicados juntos quando o cliente aceita:
//   - valor a mais  → nova parcela a receber (aditivo), ligada ao contrato;
//   - valor a menos → desconto na última parcela em aberto que comporte;
//   - etapa nova no cronograma do processo;
//   - dias a mais para a etapa atual;
//   - nova data prometida ao cliente;
//   - etapas que saem do cronograma (cancelamento parcial).
// Com contrato, vira uma versão nova do escopo (a anterior fica guardada).
// Estados: rascunho → enviada → aceita / recusada (ou cancelada pela equipe). O aceite vem pelo
// WhatsApp (ACEITO / RECUSO), pelo link ou registrado pela equipe, sempre com o canal.
import { db, uid, localDate } from './db.mjs';
import { registrarEvento, autorDaRequisicao, proximoNumero, ligar } from './rastro.mjs';
import { createFinancialEntry } from './finance-v3.mjs';
import { adicionarEtapa, acaoNaEtapa, estenderPorNegociacao, podeMudarPrometido, prometerPorNegociacao } from './processos.mjs';
import { ehDono } from './rede.mjs';
import { pode } from './permissoes.mjs';
import { criarAviso } from './avisos.mjs';
import { criarLink, urlDoLink, mandarAoCliente, encerrarLinksDe, normalizar } from './cliente-links.mjs';
import { aoResponderAoSistema } from './inbound.mjs';
import { dataValida, somarCorridos } from './calendario.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS negociacoes (
    id TEXT PRIMARY KEY,
    numero TEXT NOT NULL,
    cliente_id TEXT NOT NULL,
    processo_id TEXT,
    contrato_id TEXT,
    tipo TEXT NOT NULL,
    titulo TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    valor_cents INTEGER NOT NULL DEFAULT 0,
    vencimento TEXT,
    nova_etapa_json TEXT,
    dias_extra INTEGER NOT NULL DEFAULT 0,
    novo_prometido TEXT,
    tirar_etapas_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'rascunho',
    origem TEXT NOT NULL DEFAULT 'equipe',
    criado_por TEXT NOT NULL DEFAULT '',
    criado_em TEXT NOT NULL,
    enviada_em TEXT,
    decidida_em TEXT,
    canal_decisao TEXT,
    decidido_por TEXT,
    motivo_recusa TEXT,
    efeitos_json TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS idx_negociacoes_cliente ON negociacoes (cliente_id, criado_em);
`);

export const TIPOS_DE_NEGOCIACAO = {
  servico_extra: 'Serviço a mais',
  mudanca_escopo: 'Mudança de escopo',
  prazo: 'Novo prazo',
  desconto: 'Desconto',
  cancelamento_parcial: 'Cancelamento parcial',
  outro: 'Outro',
};
const STATUS = { rascunho: 'Rascunho', enviada: 'Esperando o cliente', aceita: 'Aceita', recusada: 'Recusada', cancelada: 'Cancelada' };
const CANAIS = { whatsapp: 'WhatsApp', link: 'link', equipe: 'registrado pela equipe' };

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const reais = (c) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const parse = (t, p) => {
  try {
    return JSON.parse(t);
  } catch {
    return p;
  }
};

function formatar(r) {
  const etapasFora = parse(r.tirar_etapas_json, []);
  const nomes = etapasFora.length ? db.prepare(`SELECT id, nome FROM processo_etapas WHERE id IN (${etapasFora.map(() => '?').join(',')})`).all(...etapasFora) : [];
  const proc = r.processo_id ? db.prepare('SELECT numero, titulo FROM processos WHERE id = ?').get(r.processo_id) : null;
  const ctr = r.contrato_id ? db.prepare('SELECT numero, title FROM fin_contracts WHERE id = ?').get(r.contrato_id) : null;
  return {
    id: r.id,
    numero: r.numero,
    clienteId: r.cliente_id,
    processo: r.processo_id ? { id: r.processo_id, numero: proc?.numero, titulo: proc?.titulo } : null,
    contrato: r.contrato_id ? { id: r.contrato_id, numero: ctr?.numero || ctr?.title } : null,
    tipo: r.tipo,
    tipoNome: TIPOS_DE_NEGOCIACAO[r.tipo] || 'Outro',
    titulo: r.titulo,
    descricao: r.descricao,
    valorCents: r.valor_cents,
    vencimento: r.vencimento,
    novaEtapa: parse(r.nova_etapa_json, null),
    diasExtra: r.dias_extra,
    novoPrometido: r.novo_prometido,
    tirarEtapas: nomes.map((x) => ({ id: x.id, nome: x.nome })),
    status: r.status,
    statusNome: STATUS[r.status],
    origem: r.origem,
    criadoPor: r.criado_por,
    criadoEm: r.criado_em,
    enviadaEm: r.enviada_em,
    decididaEm: r.decidida_em,
    canalDecisao: r.canal_decisao,
    decididoPor: r.decidido_por,
    motivoRecusa: r.motivo_recusa,
    efeitos: parse(r.efeitos_json, []),
  };
}

function ler(id) {
  const r = db.prepare('SELECT * FROM negociacoes WHERE id = ?').get(String(id || ''));
  if (!r) throw erro(404, 'Negociação não encontrada.');
  return r;
}
export const lerNegociacao = (id) => formatar(ler(id));

export function listarNegociacoes({ clienteId = null, status = null } = {}) {
  const where = [];
  const args = [];
  if (clienteId) where.push('cliente_id = ?') && args.push(clienteId);
  if (status) where.push('status = ?') && args.push(status);
  return db.prepare(`SELECT * FROM negociacoes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY criado_em DESC LIMIT 200`).all(...args).map(formatar);
}

/** O que a negociação faz, em frases (para a equipe e para o cliente). */
export function efeitosEmTexto(n) {
  const out = [];
  if (n.valorCents > 0) out.push(`${reais(n.valorCents)} a mais${n.vencimento ? `, vencendo em ${dataBr(n.vencimento)}` : ''}`);
  if (n.valorCents < 0) out.push(`desconto de ${reais(-n.valorCents)}`);
  if (n.novaEtapa) out.push(`etapa nova no cronograma: "${n.novaEtapa.nome}" (${n.novaEtapa.dias} dia(s))`);
  if (n.diasExtra > 0) out.push(`mais ${n.diasExtra} dia(s) de prazo`);
  if (n.novoPrometido) out.push(`nova data de entrega: ${dataBr(n.novoPrometido)}`);
  if (n.tirarEtapas.length) out.push(`sai do cronograma: ${n.tirarEtapas.map((e) => e.nome).join(', ')}`);
  return out;
}

function limpar(corpo, atual = null) {
  const v = (k, d) => (corpo?.[k] !== undefined ? corpo[k] : d);
  const tipo = TIPOS_DE_NEGOCIACAO[v('tipo', atual?.tipo)] ? v('tipo', atual?.tipo) : 'outro';
  const titulo = String(v('titulo', atual?.titulo) || '').trim().slice(0, 160);
  if (!titulo) throw erro(400, 'Dê um título (ex.: "Tradução do site para inglês").');
  const clienteId = atual?.cliente_id || String(corpo?.cliente_id || '');
  if (!db.prepare('SELECT 1 FROM contacts WHERE id = ?').get(clienteId)) throw erro(400, 'Escolha o cliente.');
  const processoId = v('processo_id', atual?.processo_id) || null;
  if (processoId) {
    const p = db.prepare('SELECT cliente_id, status FROM processos WHERE id = ?').get(processoId);
    if (!p || p.cliente_id !== clienteId) throw erro(400, 'Processo não é deste cliente.');
  }
  let contratoId = v('contrato_id', atual?.contrato_id) || null;
  if (!contratoId && processoId) contratoId = db.prepare('SELECT contrato_id FROM processos WHERE id = ?').get(processoId)?.contrato_id || null;
  if (contratoId && db.prepare('SELECT contact_id FROM fin_contracts WHERE id = ?').get(contratoId)?.contact_id !== clienteId) throw erro(400, 'Contrato não é deste cliente.');
  const valor = Math.round(Number(v('valor_cents', atual?.valor_cents) || 0));
  if (!Number.isFinite(valor) || Math.abs(valor) > 1e11) throw erro(400, 'Valor inválido.');
  const vencimento = v('vencimento', atual?.vencimento) || null;
  if (vencimento && !dataValida(vencimento)) throw erro(400, 'Vencimento inválido.');
  const ne = v('nova_etapa', parse(atual?.nova_etapa_json, null));
  let novaEtapa = null;
  if (ne && String(ne.nome || '').trim()) {
    const dias = Math.round(Number(ne.dias));
    if (!Number.isInteger(dias) || dias < 0 || dias > 3650) throw erro(400, 'Dias da etapa nova: 0 a 3650.');
    novaEtapa = { nome: String(ne.nome).trim().slice(0, 120), dias };
  }
  const diasExtra = Math.round(Number(v('dias_extra', atual?.dias_extra) || 0));
  if (!Number.isInteger(diasExtra) || diasExtra < 0 || diasExtra > 3650) throw erro(400, 'Dias a mais: 0 a 3650.');
  const novoPrometido = v('novo_prometido', atual?.novo_prometido) || null;
  if (novoPrometido && !dataValida(novoPrometido)) throw erro(400, 'Nova data prometida inválida.');
  const tirar = [...new Set((v('tirar_etapas', parse(atual?.tirar_etapas_json, [])) || []).map(String))].slice(0, 50);
  if ((novaEtapa || diasExtra || novoPrometido || tirar.length) && !processoId) throw erro(400, 'Para mexer no cronograma, escolha o processo.');
  for (const id of tirar) {
    const e = db.prepare('SELECT status FROM processo_etapas WHERE id = ? AND processo_id = ?').get(id, processoId);
    if (!e) throw erro(400, 'Etapa para tirar não é deste processo.');
    if (['concluida', 'pulada'].includes(e.status)) throw erro(400, 'Só sai do cronograma etapa que ainda não terminou.');
  }
  if (!valor && !novaEtapa && !diasExtra && !novoPrometido && !tirar.length) throw erro(400, 'A negociação precisa mudar algo: valor, prazo ou cronograma.');
  return {
    tipo, titulo, clienteId, processoId, contratoId, valor, vencimento, novaEtapa, diasExtra, novoPrometido, tirar,
    descricao: String(v('descricao', atual?.descricao) || '').trim().slice(0, 2000),
  };
}

export function criarNegociacao(corpo, autor = {}, { origem = 'equipe' } = {}) {
  const d = limpar(corpo);
  const id = uid('neg');
  const numero = proximoNumero('negociacao', 'NG');
  db.prepare(
    `INSERT INTO negociacoes (id, numero, cliente_id, processo_id, contrato_id, tipo, titulo, descricao, valor_cents, vencimento, nova_etapa_json, dias_extra, novo_prometido, tirar_etapas_json, status, origem, criado_por, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?)`
  ).run(id, numero, d.clienteId, d.processoId, d.contratoId, d.tipo, d.titulo, d.descricao, d.valor, d.vencimento, d.novaEtapa ? JSON.stringify(d.novaEtapa) : null, d.diasExtra, d.novoPrometido, JSON.stringify(d.tirar), origem, autor.autorNome || '', new Date().toISOString());
  const n = lerNegociacao(id);
  registrarEvento({ clienteId: d.clienteId, entidade: { tipo: 'negociacao', id }, tipo: 'negociacao.criada', resumo: `Negociação ${numero} (${n.tipoNome}): ${n.titulo} · ${efeitosEmTexto(n).join('; ')}`, autor });
  if (d.processoId) ligar({ origem: { tipo: 'processo', id: d.processoId }, destino: { tipo: 'negociacao', id }, relacao: 'gerou', autor });
  return n;
}

export function editarNegociacao(id, corpo) {
  const atual = ler(id);
  if (atual.status !== 'rascunho') throw erro(409, 'Só um rascunho muda. Se já foi enviada, cancele e faça outra.');
  const d = limpar({ ...corpo, cliente_id: atual.cliente_id }, atual);
  db.prepare(
    'UPDATE negociacoes SET tipo = ?, titulo = ?, descricao = ?, processo_id = ?, contrato_id = ?, valor_cents = ?, vencimento = ?, nova_etapa_json = ?, dias_extra = ?, novo_prometido = ?, tirar_etapas_json = ? WHERE id = ?'
  ).run(d.tipo, d.titulo, d.descricao, d.processoId, d.contratoId, d.valor, d.vencimento, d.novaEtapa ? JSON.stringify(d.novaEtapa) : null, d.diasExtra, d.novoPrometido, JSON.stringify(d.tirar), id);
  return lerNegociacao(id);
}

export function mensagemDaNegociacao(n, cliente, url) {
  const nome = String(cliente.name || '').split(/\s+/)[0];
  return [
    `Oi ${nome}! Segue a proposta de ajuste ${n.numero}${n.processo ? ` (${n.processo.numero} · ${n.processo.titulo})` : ''}:`,
    `*${n.titulo}*${n.descricao ? `\n${n.descricao}` : ''}`,
    ...efeitosEmTexto(n).map((e) => `• ${e}`),
    url ? `\nVeja e responda por aqui: ${url}` : '',
    `Ou responda *ACEITO* ou *RECUSO* nesta conversa.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export async function enviarNegociacao(id, req) {
  const r = ler(id);
  if (!['rascunho', 'enviada'].includes(r.status)) throw erro(409, 'Esta negociação já foi decidida.');
  const n = formatar(r);
  const cliente = db.prepare('SELECT id, name, phone FROM contacts WHERE id = ?').get(r.cliente_id);
  const token = criarLink({ tipo: 'negociacao', refId: id, clienteId: r.cliente_id });
  const url = urlDoLink(token, req);
  const autor = autorDaRequisicao(req);
  const wa = await mandarAoCliente(cliente, mensagemDaNegociacao(n, cliente, url), { quem: `Negociação · ${autor.autorNome || 'Equipe'}`, meta: { negociacaoId: id } });
  db.prepare("UPDATE negociacoes SET status = 'enviada', enviada_em = ? WHERE id = ?").run(new Date().toISOString(), id);
  registrarEvento({ clienteId: r.cliente_id, entidade: { tipo: 'negociacao', id }, tipo: 'negociacao.enviada', resumo: `Negociação ${r.numero} enviada ao cliente${wa?.sent ? '' : ' (WhatsApp não enviou: ficou na conversa)'}`, autor });
  return { negociacao: lerNegociacao(id), enviado: Boolean(wa?.sent), link: url, motivo: wa?.reason || null };
}

/** Aplica os efeitos de uma negociação aceita. Roda dentro da transação de decidir. */
function aplicar(r, autor) {
  const efeitos = [];
  const motivo = `Negociação ${r.numero} aceita pelo cliente: ${r.titulo}`;
  if (r.valor_cents > 0) {
    const criado = createFinancialEntry(
      {
        entry_type: 'income',
        title: `Aditivo ${r.numero}: ${r.titulo}`.slice(0, 200),
        description: motivo,
        amount_cents: r.valor_cents,
        due_date: r.vencimento || somarCorridos(localDate(), 7),
        competence_date: localDate(),
        contact_id: r.cliente_id,
        contract_id: r.contrato_id || null,
        origin_type: 'contract',
        origin_ref_id: r.id,
        status: 'pending',
      },
      { actor: autor.autorNome || 'cliente' }
    );
    for (const e of criado.entries || []) {
      // A parcela do aditivo é do processo negociado (aparece no dinheiro dele e pode esperar uma etapa).
      if (r.processo_id) {
        try {
          db.prepare('UPDATE fin_entries SET processo_id = ? WHERE id = ?').run(r.processo_id, e.id);
        } catch {}
      }
      ligar({ origem: { tipo: 'negociacao', id: r.id }, destino: { tipo: 'parcela', id: e.id }, relacao: 'gerou', autor });
      efeitos.push({ tipo: 'parcela', id: e.id, texto: `parcela de ${reais(r.valor_cents)} a receber` });
    }
  }
  if (r.valor_cents < 0) {
    const desconto = -r.valor_cents;
    const alvo = db
      .prepare(
        `SELECT id, amount_cents, discount_cents, paid_cents, due_date FROM fin_entries
         WHERE entry_type = 'income' AND status IN ('pending','planned','overdue','partial') AND contact_id = ? ${r.contrato_id ? 'AND contract_id = ?' : ''}
         ORDER BY due_date DESC`
      )
      .all(...[r.cliente_id, ...(r.contrato_id ? [r.contrato_id] : [])])
      .find((e) => Number(e.amount_cents) - Number(e.discount_cents || 0) - Number(e.paid_cents || 0) >= desconto);
    if (!alvo) throw erro(409, `Nenhuma parcela em aberto comporta o desconto de ${reais(desconto)}. Lance o desconto no Financeiro e registre a negociação sem valor.`);
    db.prepare('UPDATE fin_entries SET discount_cents = discount_cents + ?, updated_at = ? WHERE id = ?').run(desconto, new Date().toISOString(), alvo.id);
    ligar({ origem: { tipo: 'negociacao', id: r.id }, destino: { tipo: 'parcela', id: alvo.id }, relacao: 'descontou', autor });
    efeitos.push({ tipo: 'desconto', id: alvo.id, texto: `desconto de ${reais(desconto)} na parcela de ${dataBr(alvo.due_date)}` });
  }
  if (r.processo_id) {
    const novaEtapa = parse(r.nova_etapa_json, null);
    if (novaEtapa) {
      adicionarEtapa(r.processo_id, { nome: novaEtapa.nome, duracao_dias: novaEtapa.dias, motivo }, autor);
      efeitos.push({ tipo: 'etapa', texto: `etapa "${novaEtapa.nome}" no cronograma` });
    }
    for (const etapaId of parse(r.tirar_etapas_json, [])) {
      const e = db.prepare('SELECT nome, status FROM processo_etapas WHERE id = ?').get(etapaId);
      if (!e || ['concluida', 'pulada'].includes(e.status)) continue;
      acaoNaEtapa(r.processo_id, etapaId, { acao: 'pular', motivo }, autor);
      efeitos.push({ tipo: 'etapa_fora', texto: `"${e.nome}" saiu do cronograma` });
    }
    if (r.dias_extra > 0) {
      const alvo = estenderPorNegociacao(r.processo_id, r.dias_extra, motivo, autor);
      efeitos.push({ tipo: 'prazo', texto: `"${alvo.nome}" ganhou ${r.dias_extra} dia(s)` });
    }
    if (r.novo_prometido) {
      prometerPorNegociacao(r.processo_id, r.novo_prometido, motivo, autor);
      efeitos.push({ tipo: 'prometido', texto: `nova data prometida: ${dataBr(r.novo_prometido)}` });
    }
  }
  // Contrato: versão nova do escopo (a anterior fica guardada).
  if (r.contrato_id) {
    const ult = db.prepare('SELECT * FROM contrato_escopos WHERE contrato_id = ? ORDER BY versao DESC LIMIT 1').get(r.contrato_id);
    const linha = `• ${r.titulo} (${r.numero})`;
    const sai = r.tipo === 'cancelamento_parcial';
    db.prepare(
      `INSERT INTO contrato_escopos (id, contrato_id, versao, incluido, excluido, limite_ajustes, prazo_comprometido, motivo, autor_id, autor_nome, criado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid('escopo'), r.contrato_id, (ult?.versao || 0) + 1,
      [ult?.incluido || '', sai ? '' : linha].filter(Boolean).join('\n'),
      [ult?.excluido || '', sai ? linha : ''].filter(Boolean).join('\n'),
      ult?.limite_ajustes ?? null, r.novo_prometido || ult?.prazo_comprometido || '', motivo, autor.autorId || null, autor.autorNome || '', new Date().toISOString()
    );
    if (r.novo_prometido) db.prepare('UPDATE fin_contracts SET prazo_comprometido = ? WHERE id = ?').run(r.novo_prometido, r.contrato_id);
    efeitos.push({ tipo: 'escopo', texto: `escopo do contrato na versão ${(ult?.versao || 0) + 1}` });
  }
  return efeitos;
}

/** O cliente (ou a equipe por ele) decide. canal: whatsapp | link | equipe. */
export function decidirNegociacao(id, { decisao, canal = 'equipe', quem = '', motivo = '', podePrometido = true, podeProcesso = true } = {}, autor = {}) {
  const r = ler(id);
  // A equipe registrando o "sim" no lugar do cliente: quem registra precisa poder fazer o que o
  // aceite faz. Sem isto, o financeiro mudava a data prometida sem "mudar prazo prometido".
  if (decisao === 'aceita' && canal === 'equipe') {
    if (r.novo_prometido && !podePrometido) throw erro(403, 'Registrar o aceite de uma nova data prometida pede a permissão "mudar prazo prometido".');
    const mexeNoCronograma = r.nova_etapa_json || Number(r.dias_extra) > 0 || (() => { try { return JSON.parse(r.tirar_etapas_json || '[]').length > 0; } catch { return false; } })();
    if (mexeNoCronograma && !podeProcesso) throw erro(403, 'Registrar o aceite que mexe no cronograma pede editar Processos.');
  }
  if (!['rascunho', 'enviada'].includes(r.status)) throw erro(409, `Esta negociação já está ${STATUS[r.status].toLowerCase()}.`);
  if (!['aceita', 'recusada', 'cancelada'].includes(decisao)) throw erro(400, 'Decisão inválida.');
  if (decisao === 'cancelada' && canal !== 'equipe') throw erro(400, 'Só a equipe cancela.');
  if (decisao === 'aceita' && r.status === 'rascunho' && canal !== 'equipe') throw erro(409, 'A negociação ainda não foi enviada.');
  const t = new Date().toISOString();
  const quemDecidiu = String(quem || autor.autorNome || '').slice(0, 120);
  db.exec('BEGIN IMMEDIATE');
  let efeitos = [];
  try {
    if (decisao === 'aceita') efeitos = aplicar(r, autor);
    db.prepare('UPDATE negociacoes SET status = ?, decidida_em = ?, canal_decisao = ?, decidido_por = ?, motivo_recusa = ?, efeitos_json = ? WHERE id = ?').run(
      decisao, t, canal, quemDecidiu, decisao === 'aceita' ? null : String(motivo || '').slice(0, 500) || null, JSON.stringify(efeitos), id
    );
    const verbo = { aceita: 'aceita', recusada: 'recusada', cancelada: 'cancelada pela equipe' }[decisao];
    registrarEvento({
      clienteId: r.cliente_id,
      entidade: { tipo: 'negociacao', id },
      tipo: `negociacao.${decisao}`,
      resumo: `Negociação ${r.numero} ${verbo}${canal !== 'equipe' ? ` pelo cliente (${CANAIS[canal]})` : quemDecidiu && decisao !== 'cancelada' ? ` (${CANAIS.equipe}: ${quemDecidiu})` : ''}${efeitos.length ? `: ${efeitos.map((e) => e.texto).join('; ')}` : ''}`,
      motivo: motivo || null,
      depois: { efeitos },
      autor,
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  encerrarLinksDe('negociacao', id);
  if (decisao !== 'cancelada') {
    const proc = r.processo_id ? db.prepare('SELECT responsavel_id FROM processos WHERE id = ?').get(r.processo_id) : null;
    const cliente = db.prepare('SELECT name FROM contacts WHERE id = ?').get(r.cliente_id);
    criarAviso({ chave: `negociacao:${id}:${decisao}`, tipo: 'negociacao', titulo: `${decisao === 'aceita' ? 'Aceitou' : 'Recusou'}: ${cliente?.name} › ${r.titulo}`, texto: `${r.numero}${efeitos.length ? ` · ${efeitos.map((e) => e.texto).join('; ')}` : ''}${motivo ? ` · ${motivo}` : ''}`, clienteId: r.cliente_id, processoId: r.processo_id, responsavelId: proc?.responsavel_id || null });
  }
  return lerNegociacao(id);
}

/** Pendente mais recente deste cliente (para a resposta pelo WhatsApp). */
function enviadaMaisRecente(clienteId) {
  return db.prepare("SELECT * FROM negociacoes WHERE cliente_id = ? AND status = 'enviada' ORDER BY enviada_em DESC LIMIT 1").get(clienteId);
}

aoResponderAoSistema(({ contactId, texto }) => {
  const t = normalizar(texto);
  // Só palavra clara no começo e mensagem curta: "não entendi" ou "fechado amanhã?" não decidem nada.
  const curta = t.split(/\s+/).length <= 12;
  const aceita = curta && /^(aceito|aceitamos|de acordo|pode fazer|fechado)$|^(aceito|aceitamos)\b/.test(t);
  const recusa = curta && /^(recuso|recusamos|nao aceito)\b/.test(t);
  if (!aceita && !recusa) return null;
  const r = enviadaMaisRecente(contactId);
  if (!r) return null;
  try {
    const motivo = recusa ? String(texto).replace(/^\s*(recuso|recusamos|n[ãa]o aceito)[\s,.:;!-]*/i, '').trim().slice(0, 300) : '';
    const n = decidirNegociacao(r.id, { decisao: aceita ? 'aceita' : 'recusada', canal: 'whatsapp', quem: 'cliente', motivo }, { autorNome: 'Cliente (WhatsApp)', origem: 'cliente' });
    return {
      tipo: `negociacao.${n.status}`,
      resposta: aceita ? `Combinado! Registramos o aceite de "${r.titulo}" (${r.numero}). ✅` : `Tudo bem, registramos que você não aceitou "${r.titulo}" (${r.numero}). A equipe vai falar com você.`,
    };
  } catch (e) {
    return { tipo: 'negociacao.erro', resposta: `Recebemos sua resposta sobre ${r.numero}, mas não deu para registrar sozinho (${e.message}). A equipe vai confirmar com você.` };
  }
});

export function registerNegociacoesRoutes(app) {
  const responder = async (res, fn, status = 200) => {
    try {
      res.status(status).json(await fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha na negociação.' });
    }
  };
  app.get('/api/negociacoes', (req, res) => responder(res, () => ({ negociacoes: listarNegociacoes({ clienteId: req.query.cliente || null, status: req.query.status || null }), tipos: TIPOS_DE_NEGOCIACAO })));
  app.post('/api/negociacoes', (req, res) => responder(res, () => criarNegociacao(req.body || {}, autorDaRequisicao(req)), 201));
  app.get('/api/negociacoes/:id', (req, res) => responder(res, () => lerNegociacao(req.params.id)));
  app.put('/api/negociacoes/:id', (req, res) => responder(res, () => editarNegociacao(req.params.id, req.body || {})));
  app.post('/api/negociacoes/:id/enviar', (req, res) => responder(res, () => enviarNegociacao(req.params.id, req)));
  app.post('/api/negociacoes/:id/decidir', (req, res) =>
    responder(res, () =>
      decidirNegociacao(
        req.params.id,
        {
          decisao: req.body?.decisao,
          canal: 'equipe',
          quem: req.body?.quem,
          motivo: req.body?.motivo,
          podePrometido: podeMudarPrometido(req),
          podeProcesso: req.authType !== 'session' || ehDono(req.authUser) || pode(req.permissoes, 'processos', 'editar'),
        },
        autorDaRequisicao(req)
      )
    )
  );
}
