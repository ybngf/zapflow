// Desligar uma pessoa (R14): antes de o acesso cair, tudo que está na mão dela muda de dono.
//
// - Carteira (clientes de quem ela é a vendedora dona), conversas que estão com ela e
//   processos/etapas de que ela é responsável, em cada unidade onde houver alguma coisa.
// - Para cada unidade e cada tipo, quem desliga escolhe para quem vai. Conversas podem voltar
//   para a fila. Só entra como destino quem está ativo e pode abrir aquele módulo na unidade.
// - Tudo é conferido antes de mexer em qualquer coisa; depois transfere, desativa e derruba as
//   sessões na hora. Se uma unidade falhar no meio, a pessoa continua ativa e dá para repetir.
// - Gestor só desliga quem está abaixo dele e só se tudo que precisa transferir está nas
//   unidades que ele gerencia; o resto é com o dono.
import { db, naUnidade } from './db.mjs';
import { redeDb, ehDono, idsDasUnidadesAtivas } from './rede.mjs';
import { permissoesNaUnidade, pode } from './permissoes.mjs';
import { definirVendedor, vendedores } from './carteira.mjs';
import { exigirEquipe, podeMexerNaPessoa, verificarAntesDeDesativar, antesDeDesativarPessoa } from './equipe-routes.mjs';
import { registrarAuditoria } from './auditoria.mjs';
import { autorDaRequisicao } from './rastro.mjs';

const TIPOS = ['carteira', 'conversas', 'processos'];
const agora = () => new Date().toISOString();
const erro = (status, msg, code) => Object.assign(new Error(msg), { status, code });

/** O que está na mão da pessoa numa unidade (contagens). Roda dentro da unidade. */
function pendenciasAqui(userId) {
  const carteira = db.prepare('SELECT COUNT(*) n FROM contacts WHERE vendedor_id = ?').get(userId).n;
  const conversas = db.prepare('SELECT COUNT(*) n FROM contacts WHERE atendente_id = ? AND finalizada_em IS NULL').get(userId).n;
  const processos = db.prepare("SELECT COUNT(*) n FROM processos WHERE responsavel_id = ? AND status NOT IN ('concluido','cancelado')").get(userId).n;
  const etapas = db
    .prepare(
      `SELECT COUNT(*) n FROM processo_etapas e JOIN processos p ON p.id = e.processo_id
       WHERE e.responsavel_id = ? AND e.status NOT IN ('concluida','pulada') AND p.status NOT IN ('concluido','cancelado')`
    )
    .get(userId).n;
  return { carteira, conversas, processos: processos + etapas, detalhe: { processos, etapas } };
}

/** Quem pode receber cada tipo nesta unidade (ativo, não é a pessoa, abre o módulo). */
function destinosAqui(userId, unidadeId) {
  const ativos = redeDb.prepare('SELECT id, name, dono FROM auth_users WHERE ativo = 1 AND id != ? ORDER BY name').all(userId);
  const com = (modulo) => ativos.filter((u) => u.dono || pode(permissoesNaUnidade(u.id, unidadeId), modulo, 'ver')).map((u) => ({ id: u.id, nome: u.name }));
  return {
    carteira: vendedores(unidadeId).filter((v) => v.id !== userId),
    conversas: com('conversas'),
    processos: com('processos'),
  };
}

/** Resumo por unidade: o que tem, para quem pode ir e se quem desliga pode mexer ali. */
export function resumoDoDesligamento(userId, geridas, dono) {
  const nomes = new Map(redeDb.prepare('SELECT id, nome FROM rede_unidades').all().map((u) => [u.id, u.nome]));
  const unidades = [];
  for (const u of idsDasUnidadesAtivas()) {
    let p;
    try {
      p = naUnidade(u, () => pendenciasAqui(userId));
    } catch {
      continue;
    }
    if (!p.carteira && !p.conversas && !p.processos) continue;
    unidades.push({ id: u, nome: nomes.get(u) || u, ...p, podeMexer: dono || geridas.includes(u), destinos: destinosAqui(userId, u) });
  }
  return { unidades, total: unidades.reduce((s, u) => s + u.carteira + u.conversas + u.processos, 0) };
}

/** Confere os destinos escolhidos contra o resumo. Devolve o plano ou lança o erro. */
function montarPlano(resumo, escolhas) {
  const plano = [];
  for (const u of resumo.unidades) {
    if (!u.podeMexer) throw erro(403, `Esta pessoa tem coisas em ${u.nome}, que você não gerencia. Peça ao dono para desligar.`, 'SEM_PERMISSAO');
    const e = escolhas?.[u.id] || {};
    const passo = { unidadeId: u.id, nome: u.nome };
    for (const tipo of TIPOS) {
      if (!u[tipo]) continue;
      const para = e[tipo];
      if (tipo === 'conversas' && para === 'fila') {
        passo.conversas = null;
        continue;
      }
      if (!para) throw erro(400, `Escolha para quem ${tipo === 'carteira' ? 'vai a carteira' : tipo === 'conversas' ? 'vão as conversas' : 'vão os processos'} em ${u.nome}.`, 'FALTA_DESTINO');
      const d = u.destinos[tipo].find((x) => x.id === para);
      if (!d) throw erro(400, `Essa pessoa não pode receber ${tipo} em ${u.nome}.`, 'DESTINO_INVALIDO');
      passo[tipo] = d;
    }
    plano.push(passo);
  }
  return plano;
}

function executarNaUnidade(userId, passo, motivo, autor) {
  const feito = { carteira: 0, conversas: 0, processos: 0 };
  if ('carteira' in passo) {
    const ids = db.prepare('SELECT id FROM contacts WHERE vendedor_id = ?').all(userId).map((r) => r.id);
    for (const id of ids) definirVendedor(id, passo.carteira.id, motivo, autor);
    feito.carteira = ids.length;
  }
  if ('conversas' in passo) {
    const d = passo.conversas;
    feito.conversas = Number(
      db
        .prepare('UPDATE contacts SET atendente_id = ?, atendente_nome = ?, atendente_em = ? WHERE atendente_id = ? AND finalizada_em IS NULL')
        .run(d?.id || null, d?.nome || null, d ? agora() : null, userId).changes
    );
  }
  if ('processos' in passo) {
    const d = passo.processos;
    const t = agora();
    const p = db.prepare("UPDATE processos SET responsavel_id = ?, responsavel_nome = ?, atualizado_em = ? WHERE responsavel_id = ? AND status NOT IN ('concluido','cancelado')").run(d.id, d.nome, t, userId);
    const e = db
      .prepare(
        `UPDATE processo_etapas SET responsavel_id = ?, responsavel_nome = ?
         WHERE responsavel_id = ? AND status NOT IN ('concluida','pulada')
           AND processo_id IN (SELECT id FROM processos WHERE status NOT IN ('concluido','cancelado'))`
      )
      .run(d.id, d.nome, userId);
    feito.processos = Number(p.changes) + Number(e.changes);
  }
  return feito;
}

// O "Desativar" direto também não deixa ninguém sair com conversa ou processo na mão.
antesDeDesativarPessoa((userId) => {
  let conversas = 0;
  let processos = 0;
  for (const u of idsDasUnidadesAtivas()) {
    try {
      const p = naUnidade(u, () => pendenciasAqui(userId));
      conversas += p.conversas;
      processos += p.processos;
    } catch {}
  }
  if (!conversas && !processos) return null;
  const partes = [conversas && `${conversas} conversa(s) em aberto`, processos && `${processos} processo(s) ou etapa(s)`].filter(Boolean).join(' e ');
  return `Esta pessoa ainda tem ${partes}. Use "Desligar" para passar tudo para alguém antes.`;
});

export function desligarPessoa(req, alvo, geridas) {
  const motivo = String(req.body?.motivo || '').trim().slice(0, 500);
  if (motivo.length < 3) throw erro(400, 'Diga o motivo do desligamento (fica no histórico dos clientes e na auditoria).');
  const dono = ehDono(req.authUser);
  const resumo = resumoDoDesligamento(alvo.id, geridas, dono);
  const plano = montarPlano(resumo, req.body?.destinos);
  const autor = autorDaRequisicao(req);
  const feito = [];
  for (const passo of plano) {
    feito.push({ unidadeId: passo.unidadeId, nome: passo.nome, ...naUnidade(passo.unidadeId, () => executarNaUnidade(alvo.id, passo, `Desligamento: ${motivo}`, autor)) });
  }
  // Os verificadores de sempre (a carteira tem que ter zerado).
  const bloqueio = verificarAntesDeDesativar(alvo.id);
  if (bloqueio) throw erro(409, bloqueio, 'TEM_CARTEIRA');
  redeDb.prepare('UPDATE auth_users SET ativo = 0, updated_at = ? WHERE id = ?').run(agora(), alvo.id);
  redeDb.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(alvo.id);
  req.auditoriaPropria = true; // o registro abaixo já tem o antes e o depois
  registrarAuditoria({
    tipo: 'escrita',
    userId: req.authUser.id,
    userNome: req.authUser.name,
    unidadeId: plano[0]?.unidadeId || req.unidadeId || null,
    modulo: 'equipe',
    acao: 'desligar',
    metodo: 'POST',
    caminho: `/api/rede/pessoas/${alvo.id}/desligar`,
    status: 200,
    entidade: 'pessoa',
    entidadeId: alvo.id,
    antes: { ativo: true, pendencias: resumo.unidades.map((u) => ({ unidade: u.nome, carteira: u.carteira, conversas: u.conversas, processos: u.processos })) },
    depois: { ativo: false, transferido: plano.map((p) => ({ unidade: p.nome, carteira: p.carteira?.nome, conversas: 'conversas' in p ? p.conversas?.nome || 'fila' : undefined, processos: p.processos?.nome })) },
    detalhe: { motivo },
    ip: req.ip,
    agente: req.headers['user-agent'],
  });
  return { ok: true, feito };
}

export function registerDesligamentoRoutes(app) {
  const alvoDe = (req, res, geridas) => {
    const alvo = redeDb.prepare('SELECT id, name, dono, ativo FROM auth_users WHERE id = ?').get(req.params.id);
    if (!alvo) return res.status(404).json({ error: 'Pessoa não encontrada.' }), null;
    if (!podeMexerNaPessoa(req, alvo, geridas)) {
      return res.status(403).json({ error: alvo.dono ? 'O dono não pode ser desligado.' : 'Esta pessoa também trabalha em unidades que você não gerencia.', code: 'SEM_PERMISSAO' }), null;
    }
    return alvo;
  };
  app.get('/api/rede/pessoas/:id/desligamento', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const alvo = alvoDe(req, res, geridas);
    if (!alvo) return;
    res.json({ ok: true, pessoa: { id: alvo.id, nome: alvo.name, ativo: Boolean(alvo.ativo) }, ...resumoDoDesligamento(alvo.id, geridas, ehDono(req.authUser)) });
  });
  app.post('/api/rede/pessoas/:id/desligar', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const alvo = alvoDe(req, res, geridas);
    if (!alvo) return;
    if (!alvo.ativo) return res.status(409).json({ error: 'Esta pessoa já está desligada.' });
    try {
      res.json(desligarPessoa(req, alvo, geridas));
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message || 'Não deu para desligar.', code: e.code });
    }
  });
}
