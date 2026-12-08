// Cliente no loop (V2, Fase 3): aprovação de entregas, nota e NPS, status do processo.
//
// Aprovação:
// - A equipe manda o entregável ao cliente (WhatsApp, com link se o ZapFlow tem endereço público).
// - Enquanto espera, a etapa fica travada "esperando o cliente": o prazo da equipe não corre.
// - APROVO: entrega validada; se tudo da etapa está aprovado, a etapa conclui sozinha (ajuste).
// - AJUSTE: conta a rodada; acima do limite (do escopo do contrato, ou do ajuste da empresa),
//   abre uma negociação de mudança de escopo em rascunho e avisa o responsável.
// - A equipe também pode registrar a resposta (ex.: o cliente aprovou por telefone), com o canal.
// Nota e NPS: pedidos pelo WhatsApp (resposta de 0 a 10) ou link; ficam na cabine do cliente.
// Status: um resumo honesto do processo (feito, agora, próximo, o que depende do cliente, entrega).
import { db, uid, localDate, naUnidade } from './db.mjs';
import { idsDasUnidadesAtivas } from './rede.mjs';
import { registrarEvento, autorDaRequisicao, aoRegistrarEvento } from './rastro.mjs';
import { lerProcesso, acaoNaEtapa } from './processos.mjs';
import { lerAjuste } from './ajustes.mjs';
import { criarAviso } from './avisos.mjs';
import { criarNegociacao } from './negociacoes.mjs';
import { criarLink, urlDoLink, mandarAoCliente, encerrarLinksDe, normalizar } from './cliente-links.mjs';
import { aoResponderAoSistema } from './inbound.mjs';
import { somarCorridos } from './calendario.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS validacoes (
    id TEXT PRIMARY KEY,
    entregavel_id TEXT NOT NULL,
    processo_id TEXT NOT NULL,
    etapa_id TEXT NOT NULL,
    cliente_id TEXT NOT NULL,
    rodada INTEGER NOT NULL DEFAULT 1,
    link TEXT NOT NULL DEFAULT '',
    pedido_em TEXT NOT NULL,
    pedido_por TEXT NOT NULL DEFAULT '',
    etapa_travada INTEGER NOT NULL DEFAULT 0,
    decisao TEXT NOT NULL DEFAULT '',
    comentario TEXT NOT NULL DEFAULT '',
    canal TEXT,
    decidido_em TEXT,
    decidido_por TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_validacoes_cliente ON validacoes (cliente_id, decisao);
  CREATE TABLE IF NOT EXISTS avaliacoes (
    id TEXT PRIMARY KEY,
    cliente_id TEXT NOT NULL,
    processo_id TEXT,
    ref TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL,
    pergunta TEXT NOT NULL,
    pedido_em TEXT NOT NULL,
    nota INTEGER,
    comentario TEXT NOT NULL DEFAULT '',
    canal TEXT,
    respondido_em TEXT,
    UNIQUE (tipo, ref)
  );
  CREATE INDEX IF NOT EXISTS idx_avaliacoes_cliente ON avaliacoes (cliente_id, pedido_em);
  CREATE TABLE IF NOT EXISTS status_enviados (
    processo_id TEXT NOT NULL,
    semana TEXT NOT NULL,
    enviado_em TEXT NOT NULL,
    PRIMARY KEY (processo_id, semana)
  );
`);

const erro = (status, msg) => Object.assign(new Error(msg), { statusCode: status });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const primeiro = (nome) => String(nome || '').split(/\s+/)[0] || '';
const CANAIS = { whatsapp: 'WhatsApp', link: 'link', equipe: 'registrado pela equipe' };
const MOTIVO_TRAVA = 'Esperando a aprovação do cliente';
const DIAS_PARA_RESPONDER = 15;

function cliente(id) {
  return db.prepare('SELECT id, name, phone FROM contacts WHERE id = ?').get(id);
}

/** Quantas rodadas de ajuste estão incluídas: do entregável, do escopo do contrato ou do ajuste da empresa. */
export function limiteDeRodadas(entregavel, processo) {
  if (entregavel.limite_rodadas !== null && entregavel.limite_rodadas !== undefined) return Number(entregavel.limite_rodadas);
  if (processo.contrato_id) {
    const esc = db.prepare('SELECT limite_ajustes FROM contrato_escopos WHERE contrato_id = ? ORDER BY versao DESC LIMIT 1').get(processo.contrato_id);
    if (esc && esc.limite_ajustes !== null && esc.limite_ajustes !== undefined) return Number(esc.limite_ajustes);
  }
  return Number(lerAjuste('validacao.limite_rodadas'));
}

function formatarValidacao(v) {
  const x = db.prepare('SELECT nome FROM processo_entregaveis WHERE id = ?').get(v.entregavel_id);
  return { id: v.id, entregavelId: v.entregavel_id, entregavel: x?.nome || '', processoId: v.processo_id, rodada: v.rodada, link: v.link, pedidoEm: v.pedido_em, pedidoPor: v.pedido_por, decisao: v.decisao, comentario: v.comentario, canal: v.canal, decididoEm: v.decidido_em, decididoPor: v.decidido_por };
}

export function validacoesDoProcesso(processoId) {
  return db.prepare('SELECT * FROM validacoes WHERE processo_id = ? ORDER BY pedido_em DESC').all(processoId).map(formatarValidacao);
}

// ── pedir aprovação ──────────────────────────────────────────────────────
export async function pedirAprovacao(processoId, entregavelId, { link = '', mensagem = '' } = {}, req = null) {
  const autor = autorDaRequisicao(req);
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(String(processoId || ''));
  if (!p) throw erro(404, 'Processo não encontrado.');
  if (['concluido', 'cancelado'].includes(p.status)) throw erro(409, 'Processo encerrado.');
  if (p.status === 'pausado') throw erro(409, 'Processo pausado: retome antes de pedir aprovação.');
  const x = db.prepare('SELECT * FROM processo_entregaveis WHERE id = ? AND processo_id = ?').get(String(entregavelId || ''), p.id);
  if (!x) throw erro(404, 'Entregável não encontrado.');
  if (x.aprovacao === 'aguardando') throw erro(409, 'Já está com o cliente esperando resposta.');
  if (x.aprovacao === 'aprovado') throw erro(409, 'O cliente já aprovou este entregável.');
  const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(x.etapa_id);
  if (['concluida', 'pulada'].includes(e.status)) throw erro(409, 'Etapa encerrada.');
  const l = String(link || x.evidencia || '').trim().slice(0, 1000);
  if (l && !/^https?:\/\//i.test(l)) throw erro(400, 'O link da entrega precisa começar com http:// ou https://.');
  const c = cliente(p.cliente_id);
  const rodada = Number(x.rodadas || 0) + 1;
  const id = uid('val');
  const t = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  let travou = false;
  try {
    db.prepare("UPDATE processo_entregaveis SET status = 'entregue', evidencia = ?, entregue_em = COALESCE(entregue_em, ?), entregue_por = ?, aprovacao = 'aguardando' WHERE id = ?").run(l, t, autor.autorNome || '', x.id);
    // A etapa espera o cliente: o prazo da equipe não corre (o desbloqueio devolve os dias).
    if (['nao_iniciada', 'andamento'].includes(e.status)) {
      // Já tem entrega para o cliente ver: a etapa começou.
      if (e.status === 'nao_iniciada') acaoNaEtapa(p.id, e.id, { acao: 'iniciar' }, autor);
      acaoNaEtapa(p.id, e.id, { acao: 'bloquear', tipo: 'cliente', motivo: `${MOTIVO_TRAVA}: ${x.nome}` }, autor);
      travou = true;
    }
    db.prepare('INSERT INTO validacoes (id, entregavel_id, processo_id, etapa_id, cliente_id, rodada, link, pedido_em, pedido_por, etapa_travada) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, x.id, p.id, e.id, p.cliente_id, rodada, l, t, autor.autorNome || '', travou ? 1 : 0);
    registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo: 'validacao.pedida', resumo: `${p.numero} · "${x.nome}" enviado para o cliente aprovar${rodada > 1 ? ` (rodada ${rodada})` : ''}`, depois: { entregavelId: x.id, link: l || null }, autor });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  const token = criarLink({ tipo: 'validacao', refId: id, clienteId: p.cliente_id });
  const url = urlDoLink(token, req);
  const texto = [
    String(mensagem || '').trim() || `Oi ${primeiro(c.name)}! “${x.nome}” (${p.titulo}) está pronto para você ver.`,
    l ? `👉 ${l}` : '',
    url ? `\nPara aprovar ou pedir ajuste: ${url}` : '',
    'Ou responda aqui: *APROVO* ou *AJUSTE* (e conte o que mudar).',
  ]
    .filter(Boolean)
    .join('\n');
  const wa = await mandarAoCliente(c, texto, { quem: `Aprovação · ${autor.autorNome || 'Equipe'}`, meta: { validacaoId: id } });
  return { validacao: formatarValidacao(db.prepare('SELECT * FROM validacoes WHERE id = ?').get(id)), enviado: Boolean(wa?.sent), motivo: wa?.reason || null, link: url, processo: lerProcesso(p.id) };
}

// ── decisão ──────────────────────────────────────────────────────────────
/** decisao: aprovado | ajuste | cancelado (só a equipe). canal: whatsapp | link | equipe. */
export function decidirValidacao(validacaoId, { decisao, comentario = '', canal = 'equipe', quem = '' } = {}, autor = {}) {
  const v = db.prepare('SELECT * FROM validacoes WHERE id = ?').get(String(validacaoId || ''));
  if (!v) throw erro(404, 'Pedido de aprovação não encontrado.');
  if (v.decisao) throw erro(409, 'Este pedido já foi respondido.');
  if (!['aprovado', 'ajuste', 'cancelado'].includes(decisao)) throw erro(400, 'Decisão inválida.');
  if (decisao === 'cancelado' && canal !== 'equipe') throw erro(400, 'Só a equipe cancela um pedido.');
  const coment = String(comentario || '').trim().slice(0, 1000);
  if (decisao === 'ajuste' && canal === 'equipe' && !coment) throw erro(400, 'Diga o que o cliente pediu para ajustar.');
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(v.processo_id);
  const x = db.prepare('SELECT * FROM processo_entregaveis WHERE id = ?').get(v.entregavel_id);
  const t = new Date().toISOString();
  const quemDecidiu = String(quem || autor.autorNome || '').slice(0, 120);
  let sugestao = null;
  let concluiuEtapa = false;

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE validacoes SET decisao = ?, comentario = ?, canal = ?, decidido_em = ?, decidido_por = ? WHERE id = ?').run(decisao, coment, canal, t, quemDecidiu, v.id);
    // Destrava a etapa (o tempo esperando o cliente vira dias a mais para a equipe).
    const e = db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(v.etapa_id);
    const outraEsperando = db.prepare("SELECT 1 FROM validacoes WHERE etapa_id = ? AND decisao = '' AND id != ?").get(v.etapa_id, v.id);
    if (e.status === 'bloqueada' && e.bloqueio_tipo === 'cliente' && String(e.bloqueio_motivo).startsWith(MOTIVO_TRAVA) && !outraEsperando && p.status !== 'pausado')
      acaoNaEtapa(p.id, e.id, { acao: 'desbloquear' }, autor);

    if (decisao === 'aprovado') {
      db.prepare("UPDATE processo_entregaveis SET aprovacao = 'aprovado' WHERE id = ?").run(x.id);
      registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo: 'entregavel.aprovado', resumo: `${p.numero} · "${x.nome}" aprovado pelo cliente (${CANAIS[canal]}${canal === 'equipe' && quemDecidiu ? `: ${quemDecidiu}` : ''})`, motivo: coment || null, depois: { entregavelId: x.id, rodada: v.rodada }, autor });
      // Tudo da etapa entregue e nada esperando o cliente: conclui (se o ajuste deixar).
      const etapa = db.prepare('SELECT * FROM processo_etapas WHERE id = ?').get(v.etapa_id);
      const pendente = db.prepare("SELECT 1 FROM processo_entregaveis WHERE etapa_id = ? AND ((obrigatorio = 1 AND status = 'pendente') OR aprovacao IN ('aguardando','ajuste'))").get(v.etapa_id);
      if (lerAjuste('validacao.concluir_etapa') && !pendente && ['nao_iniciada', 'andamento'].includes(etapa.status) && p.status !== 'pausado') {
        // Pode haver outro impedimento (ex.: compra que não chegou): a aprovação vale mesmo assim.
        try {
          acaoNaEtapa(p.id, etapa.id, { acao: 'concluir' }, autor);
          concluiuEtapa = true;
        } catch (err) {
          if (err.statusCode !== 409) throw err;
        }
      }
    } else if (decisao === 'ajuste') {
      const rodadas = Number(x.rodadas || 0) + 1;
      db.prepare("UPDATE processo_entregaveis SET aprovacao = 'ajuste', status = 'pendente', entregue_em = NULL, entregue_por = '', rodadas = ? WHERE id = ?").run(rodadas, x.id);
      const limite = limiteDeRodadas(x, p);
      registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo: 'entregavel.ajuste', resumo: `${p.numero} · cliente pediu ajuste em "${x.nome}" (rodada ${rodadas} de ${limite} incluídas)`, motivo: coment || null, depois: { entregavelId: x.id, rodadas, limite }, autor });
      if (rodadas > limite) {
        sugestao = criarNegociacao(
          {
            cliente_id: p.cliente_id,
            processo_id: p.id,
            tipo: 'mudanca_escopo',
            titulo: `Ajuste extra em "${x.nome}" (rodada ${rodadas})`,
            descricao: `O escopo inclui ${limite} rodada(s) de ajuste e o cliente pediu a ${rodadas}ª${coment ? `: "${coment}"` : '.'} Defina valor e prazo antes de enviar.`,
            dias_extra: 2,
          },
          { autorNome: 'ZapFlow', origem: 'sistema' },
          { origem: 'ajuste_excedente' }
        );
      }
    } else {
      db.prepare("UPDATE processo_entregaveis SET aprovacao = '' WHERE id = ?").run(x.id);
      registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo: 'validacao.cancelada', resumo: `${p.numero} · pedido de aprovação de "${x.nome}" cancelado`, motivo: coment || null, autor });
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  encerrarLinksDe('validacao', v.id);

  const c = cliente(p.cliente_id);
  if (decisao !== 'cancelado')
    criarAviso({
      chave: `validacao:${v.id}`,
      tipo: decisao === 'aprovado' ? 'aprovacao' : 'ajuste',
      titulo: `${decisao === 'aprovado' ? 'Aprovou' : 'Pediu ajuste'}: ${c.name} › ${x.nome}`,
      texto: `${p.numero} · ${p.titulo}${coment ? `: "${coment}"` : ''}${sugestao ? ` · passou do limite de rodadas: negociação ${sugestao.numero} em rascunho` : ''}${concluiuEtapa ? ' · etapa concluída' : ''}`,
      clienteId: c.id,
      processoId: p.id,
      responsavelId: p.responsavel_id || null,
    });
  return { validacao: formatarValidacao(db.prepare('SELECT * FROM validacoes WHERE id = ?').get(v.id)), negociacaoSugerida: sugestao, concluiuEtapa, processo: lerProcesso(p.id) };
}

// ── nota e NPS ───────────────────────────────────────────────────────────
export function formatarAvaliacao(a) {
  return { id: a.id, tipo: a.tipo, pergunta: a.pergunta, processoId: a.processo_id, pedidoEm: a.pedido_em, nota: a.nota, comentario: a.comentario, canal: a.canal, respondidoEm: a.respondido_em };
}

/** Pede a nota (uma vez por ref). Devolve a avaliação criada ou null se já existia. */
export async function pedirAvaliacao({ clienteId, processoId = null, tipo, ref, pergunta }, req = null) {
  const id = uid('ava');
  const r = db.prepare('INSERT OR IGNORE INTO avaliacoes (id, cliente_id, processo_id, ref, tipo, pergunta, pedido_em) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, clienteId, processoId, ref, tipo, pergunta, new Date().toISOString());
  if (!r.changes) return null;
  const c = cliente(clienteId);
  const url = urlDoLink(criarLink({ tipo: 'avaliacao', refId: id, clienteId }), req);
  await mandarAoCliente(c, `${pergunta}\nResponda com um número de *0 a 10*${url ? ` ou por aqui: ${url}` : ''}. Se quiser, conte o porquê na mesma mensagem.`, { quem: 'Avaliação', meta: { avaliacaoId: id } });
  registrarEvento({ clienteId, entidade: { tipo: 'cliente', id: clienteId }, tipo: 'avaliacao.pedida', resumo: tipo === 'nps' ? 'NPS pedido ao cliente' : 'Nota da entrega pedida ao cliente', autor: { autorNome: 'ZapFlow', origem: 'sistema' } });
  return formatarAvaliacao(db.prepare('SELECT * FROM avaliacoes WHERE id = ?').get(id));
}

export function responderAvaliacao(avaliacaoId, { nota, comentario = '', canal = 'whatsapp' } = {}) {
  const a = db.prepare('SELECT * FROM avaliacoes WHERE id = ?').get(String(avaliacaoId || ''));
  if (!a) throw erro(404, 'Avaliação não encontrada.');
  if (a.respondido_em) throw erro(409, 'Esta avaliação já foi respondida.');
  const n = Number(nota);
  if (!Number.isInteger(n) || n < 0 || n > 10) throw erro(400, 'A nota vai de 0 a 10.');
  const coment = String(comentario || '').trim().slice(0, 1000);
  db.prepare('UPDATE avaliacoes SET nota = ?, comentario = ?, canal = ?, respondido_em = ? WHERE id = ?').run(n, coment, canal, new Date().toISOString(), a.id);
  registrarEvento({ clienteId: a.cliente_id, entidade: { tipo: 'cliente', id: a.cliente_id }, tipo: 'avaliacao.respondida', resumo: `${a.tipo === 'nps' ? 'NPS' : 'Nota da entrega'}: ${n}/10${coment ? ` · "${coment}"` : ''}`, depois: { nota: n, tipo: a.tipo }, autor: { autorNome: 'Cliente', origem: 'cliente' } });
  encerrarLinksDe('avaliacao', a.id);
  if (n <= 6) {
    const p = a.processo_id ? db.prepare('SELECT responsavel_id, numero FROM processos WHERE id = ?').get(a.processo_id) : null;
    const c = cliente(a.cliente_id);
    criarAviso({ chave: `nota:${a.id}`, tipo: 'nota_baixa', titulo: `Nota ${n}: ${c.name}`, texto: `${a.tipo === 'nps' ? 'NPS' : 'Entrega'}${p ? ` · ${p.numero}` : ''}${coment ? `: "${coment}"` : ''}. Vale uma ligação.`, clienteId: a.cliente_id, processoId: a.processo_id, responsavelId: p?.responsavel_id || null });
  }
  return formatarAvaliacao(db.prepare('SELECT * FROM avaliacoes WHERE id = ?').get(a.id));
}

export function avaliacoesDoCliente(clienteId) {
  const lista = db.prepare('SELECT * FROM avaliacoes WHERE cliente_id = ? ORDER BY pedido_em DESC LIMIT 50').all(clienteId).map(formatarAvaliacao);
  const nps = lista.filter((a) => a.tipo === 'nps' && a.nota !== null);
  const entregas = lista.filter((a) => a.tipo === 'entrega' && a.nota !== null);
  const media = (l) => (l.length ? Math.round((l.reduce((s, a) => s + a.nota, 0) / l.length) * 10) / 10 : null);
  return { avaliacoes: lista, ultimoNps: nps[0]?.nota ?? null, mediaEntregas: media(entregas) };
}

// Depois que a decisão grava, pede a nota (fora da transação: manda mensagem).
aoRegistrarEvento((ev) => {
  if (ev.tipo === 'entregavel.aprovado' && lerAjuste('avaliacao.nota_entrega')) {
    const entregavelId = ev.depois?.entregavelId;
    const processoId = ev.entidade?.id;
    setImmediate(() => {
      const x = db.prepare('SELECT nome FROM processo_entregaveis WHERE id = ?').get(entregavelId);
      if (!x) return;
      pedirAvaliacao({ clienteId: ev.clienteId, processoId, tipo: 'entrega', ref: `entrega:${entregavelId}`, pergunta: `Obrigado por aprovar "${x.nome}"! De 0 a 10, quanto você ficou satisfeito com essa entrega?` }).catch((e) => console.warn('[avaliacao]', e.message));
    });
  }
  if (ev.tipo === 'processo.concluido' && lerAjuste('avaliacao.nps')) {
    const processoId = ev.entidade?.id;
    setImmediate(() => {
      const p = db.prepare('SELECT titulo FROM processos WHERE id = ?').get(processoId);
      if (!p) return;
      pedirAvaliacao({ clienteId: ev.clienteId, processoId, tipo: 'nps', ref: `nps:${processoId}`, pergunta: `Terminamos “${p.titulo}”! 🎉 De 0 a 10, quanto você recomendaria a gente para um amigo?` }).catch((e) => console.warn('[nps]', e.message));
    });
  }
});

// ── respostas pelo WhatsApp ──────────────────────────────────────────────
const recente = (iso) => iso && Date.parse(iso) > Date.now() - DIAS_PARA_RESPONDER * 86400_000;

aoResponderAoSistema(({ contactId, texto }) => {
  const t = normalizar(texto);
  // APROVO / AJUSTE (o pedido mais recente que espera resposta).
  const aprova = /^(aprovo|aprovado|aprovada|aprovamos|aprovei|pode seguir|ta aprovado|esta aprovado)\b/.test(t);
  const ajuste = /^(ajuste|ajustes|ajustar|quero ajuste|pedir ajuste|preciso de ajuste)\b/.test(t);
  if (aprova || ajuste) {
    const v = db.prepare("SELECT * FROM validacoes WHERE cliente_id = ? AND decisao = '' ORDER BY pedido_em DESC LIMIT 1").get(contactId);
    if (v && recente(v.pedido_em)) {
      const comentario = String(texto).replace(/^\s*(aprovo|aprovado|aprovada|aprovamos|aprovei|pode seguir|ajustes?|ajustar|quero ajuste|pedir ajuste|preciso de ajuste)[\s,.:;!-]*/i, '').trim();
      const x = db.prepare('SELECT nome FROM processo_entregaveis WHERE id = ?').get(v.entregavel_id);
      try {
        const r = decidirValidacao(v.id, { decisao: aprova ? 'aprovado' : 'ajuste', comentario, canal: 'whatsapp', quem: 'cliente' }, { autorNome: 'Cliente (WhatsApp)', origem: 'cliente' });
        return {
          tipo: aprova ? 'validacao.aprovado' : 'validacao.ajuste',
          resposta: aprova
            ? `Perfeito! "${x?.nome}" aprovado. ✅`
            : comentario
              ? `Anotado! A equipe vai ajustar "${x?.nome}" e te manda de novo.${r.negociacaoSugerida ? ' Como passou das rodadas incluídas, vamos te mandar uma proposta para esse ajuste extra.' : ''}`
              : `Anotado! Conta pra gente aqui o que você quer mudar em "${x?.nome}".`,
        };
      } catch (e) {
        return { tipo: 'validacao.erro', resposta: `Recebemos sua resposta sobre "${x?.nome}", mas não deu para registrar sozinho (${e.message}). A equipe vai confirmar.` };
      }
    }
  }
  // Nota de 0 a 10 (a avaliação mais recente sem resposta). "9", "9 adorei", "nota 9".
  const m = t.match(/^(?:nota\s*)?(10|[0-9])(?:\s*\/\s*10)?(?:[\s,.!:-]+(.*))?$/);
  if (m) {
    const a = db.prepare('SELECT * FROM avaliacoes WHERE cliente_id = ? AND respondido_em IS NULL ORDER BY pedido_em DESC LIMIT 1').get(contactId);
    if (a && recente(a.pedido_em)) {
      const comentario = String(texto).replace(/^\s*(nota\s*)?(10|[0-9])(\s*\/\s*10)?[\s,.!:-]*/i, '').trim();
      responderAvaliacao(a.id, { nota: Number(m[1]), comentario, canal: 'whatsapp' });
      return { tipo: 'avaliacao', resposta: Number(m[1]) >= 9 ? 'Muito obrigado! 💚' : Number(m[1]) >= 7 ? 'Obrigado pela nota! Vamos continuar melhorando.' : 'Obrigado por contar. Alguém da equipe vai falar com você para entender o que podemos melhorar.' };
    }
  }
  return null;
});

// ── status do processo para o cliente ────────────────────────────────────
export function statusParaCliente(processoId) {
  const p = lerProcesso(processoId);
  const hoje = localDate();
  const semanaPassada = somarCorridos(hoje, -7);
  const etapas = p.etapas.filter((e) => e.status !== 'pulada');
  const feitas = etapas.filter((e) => e.status === 'concluida' && e.data_realizada && e.data_realizada >= semanaPassada);
  const agora = etapas.filter((e) => ['andamento', 'bloqueada'].includes(e.status));
  const proxima = etapas.find((e) => e.status === 'nao_iniciada');
  const doCliente = etapas.filter((e) => e.status === 'bloqueada' && e.bloqueio_tipo === 'cliente');
  const fim = p.resumo.prometido && p.resumo.fimPrevisto <= p.resumo.prometido ? { rotulo: 'Entrega combinada', data: p.resumo.prometido } : { rotulo: 'Entrega prevista', data: p.resumo.fimPrevisto };
  const linhas = [
    `Oi ${primeiro(p.cliente?.name)}! Como está “${p.titulo}” (${dataBr(hoje)}):`,
    feitas.length ? `✅ Feito nesta semana: ${feitas.map((e) => e.nome).join(', ')}` : '',
    agora.length ? `🔨 Agora: ${agora.map((e) => `${e.nome}${e.data_prevista ? ` (até ${dataBr(e.data_prevista)})` : ''}`).join(', ')}` : '',
    proxima ? `⏭️ Próximo: ${proxima.nome}${proxima.data_inicio_prevista ? ` (a partir de ${dataBr(proxima.data_inicio_prevista)})` : ''}` : '',
    doCliente.length ? `⏳ Precisamos de você: ${doCliente.map((e) => String(e.bloqueio_motivo || e.nome).replace(/^Esperando a aprovação do cliente: /, 'aprovar ')).join('; ')}` : '',
    p.status === 'pausado' ? `⏸️ Pausado no momento: ${p.pausa_motivo}` : '',
    fim.data && p.status !== 'concluido' ? `📅 ${fim.rotulo}: ${dataBr(fim.data)}` : '',
    p.status === 'concluido' ? '🎉 Concluído!' : '',
  ];
  return linhas.filter(Boolean).join('\n');
}

export async function enviarStatus(processoId, { texto = '' } = {}, req = null, { auto = false } = {}) {
  const p = db.prepare('SELECT * FROM processos WHERE id = ?').get(String(processoId || ''));
  if (!p) throw erro(404, 'Processo não encontrado.');
  const corpo = String(texto || '').trim().slice(0, 3000) || statusParaCliente(p.id);
  const autor = auto ? { autorNome: 'ZapFlow (status semanal)', origem: 'sistema' } : autorDaRequisicao(req);
  const wa = await mandarAoCliente(cliente(p.cliente_id), corpo, { quem: auto ? 'Status semanal' : `Status · ${autor.autorNome || 'Equipe'}`, meta: { statusProcessoId: p.id } });
  registrarEvento({ clienteId: p.cliente_id, entidade: { tipo: 'processo', id: p.id }, tipo: 'status.enviado', resumo: `${p.numero} · status enviado ao cliente${auto ? ' (automático)' : ''}${wa?.sent ? '' : ' (WhatsApp não enviou: ficou na conversa)'}`, autor });
  return { enviado: Boolean(wa?.sent), motivo: wa?.reason || null, texto: corpo };
}

/** Segunda-feira: manda o status dos processos em execução (uma vez por semana, se o ajuste estiver ligado). */
export async function rodarStatusSemanal({ forcar = false } = {}) {
  if (!lerAjuste('status.semanal')) return 0;
  const agora = new Date();
  const dia = new Date(agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  if (!forcar && (dia.getDay() !== 1 || dia.getHours() < 9)) return 0;
  const inicioSemana = somarCorridos(localDate(), -((dia.getDay() + 6) % 7));
  let n = 0;
  for (const p of db.prepare("SELECT p.id, c.ai_paused_until FROM processos p JOIN contacts c ON c.id = p.cliente_id WHERE p.status IN ('execucao','pausado')").all()) {
    // Atendente na conversa: o automático não fala por cima.
    if (p.ai_paused_until && p.ai_paused_until > new Date().toISOString()) continue;
    const r = db.prepare('INSERT OR IGNORE INTO status_enviados (processo_id, semana, enviado_em) VALUES (?, ?, ?)').run(p.id, inicioSemana, new Date().toISOString());
    if (!r.changes) continue;
    await enviarStatus(p.id, {}, null, { auto: true }).catch((e) => console.warn('[status]', e.message));
    n += 1;
  }
  return n;
}

export function iniciarRodadaDoClienteNoLoop() {
  if (process.env.NODE_ENV === 'test') return;
  const rodar = async () => {
    for (const id of idsDasUnidadesAtivas()) await naUnidade(id, () => rodarStatusSemanal()).catch((e) => console.warn('[status] unidade', id, e.message));
  };
  setTimeout(rodar, 60_000).unref?.();
  setInterval(rodar, 30 * 60_000).unref?.();
}

export function registerClienteNoLoopRoutes(app) {
  const responder = async (res, fn) => {
    try {
      res.json(await fn());
    } catch (e) {
      res.status(e.statusCode || 500).json({ error: e.message || 'Falha.' });
    }
  };
  app.post('/api/processos/:id/entregaveis/:eid/aprovacao', (req, res) => responder(res, () => pedirAprovacao(req.params.id, req.params.eid, { link: req.body?.link, mensagem: req.body?.mensagem }, req)));
  app.get('/api/processos/:id/validacoes', (req, res) => responder(res, () => ({ validacoes: validacoesDoProcesso(req.params.id) })));
  app.post('/api/processos/:id/validacoes/:vid/decidir', (req, res) =>
    responder(res, () => {
      const v = db.prepare('SELECT processo_id FROM validacoes WHERE id = ?').get(req.params.vid);
      if (!v || v.processo_id !== req.params.id) throw erro(404, 'Pedido de aprovação não encontrado.');
      return decidirValidacao(req.params.vid, { decisao: req.body?.decisao, comentario: req.body?.comentario, canal: 'equipe', quem: req.body?.quem }, autorDaRequisicao(req));
    })
  );
  app.get('/api/processos/:id/status-cliente', (req, res) => responder(res, () => ({ texto: statusParaCliente(req.params.id) })));
  app.post('/api/processos/:id/status-cliente', (req, res) => responder(res, () => enviarStatus(req.params.id, { texto: req.body?.texto }, req)));
  app.post('/api/processos/:id/nps', (req, res) =>
    responder(res, async () => {
      const p = db.prepare('SELECT id, cliente_id, titulo FROM processos WHERE id = ?').get(req.params.id);
      if (!p) throw erro(404, 'Processo não encontrado.');
      const a = await pedirAvaliacao({ clienteId: p.cliente_id, processoId: p.id, tipo: 'nps', ref: `nps:${p.id}`, pergunta: `Sobre “${p.titulo}”: de 0 a 10, quanto você recomendaria a gente para um amigo?` }, req);
      if (!a) throw erro(409, 'O NPS deste processo já foi pedido.');
      return a;
    })
  );
  app.get('/api/contacts/:id/avaliacoes', (req, res) => responder(res, () => avaliacoesDoCliente(req.params.id)));
}
