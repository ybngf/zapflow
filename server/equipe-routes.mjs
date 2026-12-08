// Equipe da rede: cargos, pessoas, "o que eu posso aqui" e a auditoria.
//
// Quem mexe:
// - Dono: tudo.
// - Quem tem "gerenciar equipe" numa unidade: cria pessoas e dá acesso só às
//   unidades que gerencia, e só com cargos que cabem dentro do próprio poder
//   (ninguém dá a outro mais do que tem). Cria cargos com a mesma regra e só
//   edita os que ele mesmo criou.
import { uid } from './db.mjs';
import { hashPassword, validatePasswordStrength } from './auth-security.mjs';
import { ehDono, redeDb, unidadeDaRequisicao } from './rede.mjs';
import {
  ACOES,
  CARDS,
  ESPECIAIS,
  ICONES,
  MODULOS,
  abaixoNaHierarquia,
  alcanceNoModulo,
  MODULOS_COM_ALCANCE,
  NIVEL_MAX,
  contida,
  lerCargo,
  listarCargos,
  normalizarPermissoes,
  permissoesNaUnidade,
  permissoesVazias,
  temEspecial,
  unir,
} from './permissoes.mjs';
import { verificarAuditoria } from './auditoria.mjs';
import { fotoDe } from './perfil.mjs';
import { estadoVerComo } from './ver-como.mjs';
import { celulaCsv } from './csv.mjs';

// Quem desativa pessoas pergunta antes a estes verificadores (ex.: a carteira).
// Cada um recebe o id e devolve uma mensagem que impede, ou nada.
const verificadoresDeDesativar = [];
export function antesDeDesativarPessoa(fn) {
  verificadoresDeDesativar.push(fn);
}
/** A primeira mensagem que impede desativar, ou null. */
export function verificarAntesDeDesativar(userId) {
  for (const v of verificadoresDeDesativar) {
    const msg = v(userId);
    if (msg) return msg;
  }
  return null;
}

const COR = /^#[0-9a-fA-F]{6}$/;
const texto = (v, max = 120) => String(v ?? '').trim().slice(0, max);
const agora = () => new Date().toISOString();

function empresaDaUnidade(id) {
  return redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(id)?.empresa_id || null;
}

/** Empresas em que a pessoa gerencia pelo menos uma unidade. */
function empresasGeridas(geridas) {
  return new Set(geridas.map(empresaDaUnidade).filter(Boolean));
}

/** Cargos que um gestor criou antes de existir cargo por empresa vão para a empresa dele (se for uma só). */
function migrarCargosDeGestor() {
  const soltos = redeDb.prepare('SELECT c.id, c.criado_por FROM rede_cargos c JOIN auth_users u ON u.id = c.criado_por WHERE c.empresa_id IS NULL AND u.dono = 0').all();
  for (const c of soltos) {
    const empresas = new Set(
      redeDb
        .prepare('SELECT tipo, alvo_id FROM rede_acessos WHERE user_id = ?')
        .all(c.criado_por)
        .map((a) => (a.tipo === 'empresa' ? a.alvo_id : empresaDaUnidade(a.alvo_id)))
        .filter(Boolean)
    );
    if (empresas.size === 1) redeDb.prepare('UPDATE rede_cargos SET empresa_id = ? WHERE id = ?').run([...empresas][0], c.id);
  }
}

function todasUnidades() {
  return redeDb.prepare("SELECT id, empresa_id FROM rede_unidades WHERE status = 'ativa'").all();
}

/** Unidades em que a pessoa tem a ação especial `especial` (dono: todas). */
function unidadesCom(user, especial) {
  if (!user) return [];
  if (ehDono(user)) return todasUnidades().map((u) => u.id);
  return todasUnidades()
    .filter((u) => temEspecial(permissoesNaUnidade(user.id, u.id), especial))
    .map((u) => u.id);
}

function uniaoNasUnidades(userId, unidades) {
  return unidades.reduce((p, u) => unir(p, permissoesNaUnidade(userId, u)), permissoesVazias());
}

export function exigirEquipe(req, res) {
  if (req.authType !== 'session') {
    res.status(403).json({ error: 'Disponível só para quem está logado.' });
    return null;
  }
  const geridas = unidadesCom(req.authUser, 'gerenciar_equipe');
  if (!geridas.length) {
    res.status(403).json({ error: 'Seu cargo não gerencia equipe.', code: 'SEM_PERMISSAO' });
    return null;
  }
  return geridas;
}

function formatarPessoa(p, acessos) {
  return {
    id: p.id,
    nome: p.name,
    email: p.email,
    dono: Boolean(p.dono),
    ativo: Boolean(p.ativo),
    criadoEm: p.created_at,
    acessos: acessos.map((a) => ({ tipo: a.tipo, alvoId: a.alvo_id, cargoId: a.cargo_id || null })),
  };
}

/**
 * Valida a lista de acessos que alguém quer dar. Cada acesso precisa de cargo.
 * Quem não é dono só dá acesso de unidade, em unidade que gerencia, com cargo
 * que cabe no próprio poder naquela unidade.
 */
function validarAcessos(entrada, req, geridas) {
  if (!Array.isArray(entrada)) return { lista: [] };
  const dono = ehDono(req.authUser);
  const lista = [];
  for (const a of entrada.slice(0, 500)) {
    const tipo = a?.tipo === 'empresa' ? 'empresa' : a?.tipo === 'unidade' ? 'unidade' : null;
    const alvoId = texto(a?.alvoId, 80);
    const cargoId = texto(a?.cargoId, 80);
    if (!tipo || !alvoId) return { erro: 'Acesso inválido.' };
    if (!cargoId) return { erro: 'Escolha um cargo para cada unidade.' };
    const cargo = lerCargo(cargoId);
    if (!cargo) return { erro: 'Cargo não encontrado.' };
    const empresaDoAlvo = tipo === 'empresa' ? alvoId : empresaDaUnidade(alvoId);
    if (cargo.empresaId && cargo.empresaId !== empresaDoAlvo) return { erro: `O cargo "${cargo.nome}" é de outra empresa e não vale aqui.` };
    if (tipo === 'empresa') {
      if (!redeDb.prepare('SELECT 1 FROM rede_empresas WHERE id = ?').get(alvoId)) return { erro: 'Empresa não encontrada.' };
      if (!dono) return { erro: 'Só o dono dá acesso a uma empresa inteira.' };
    } else {
      if (!redeDb.prepare('SELECT 1 FROM rede_unidades WHERE id = ?').get(alvoId)) return { erro: 'Unidade não encontrada.' };
      if (!dono) {
        if (!geridas.includes(alvoId)) return { erro: 'Você só dá acesso às unidades que gerencia.' };
        const minhas = permissoesNaUnidade(req.authUser.id, alvoId);
        if (!contida(cargo.permissoes, minhas)) {
          return { erro: `O cargo "${cargo.nome}" tem mais poder do que o seu nesta unidade.` };
        }
        if (!abaixoNaHierarquia(cargo.permissoes, minhas)) {
          return { erro: `O cargo "${cargo.nome}" está no seu nível ou acima: só o dono ou alguém acima dá esse cargo.` };
        }
      }
    }
    if (!lista.some((x) => x.tipo === tipo && x.alvoId === alvoId)) lista.push({ tipo, alvoId, cargoId });
  }
  return { lista };
}

/** O cargo está ligado a algum acesso fora das unidades geridas (unidade de fora ou empresa inteira)? */
function foraDasGeridas(cargoId, geridas) {
  return redeDb
    .prepare('SELECT tipo, alvo_id FROM rede_acessos WHERE cargo_id = ?')
    .all(cargoId)
    .some((a) => (a.tipo === 'empresa' ? todasUnidades().filter((u) => u.empresa_id === a.alvo_id).some((u) => !geridas.includes(u.id)) : !geridas.includes(a.alvo_id)));
}

function gravarAcessos(userId, lista) {
  const t = agora();
  const st = redeDb.prepare('INSERT OR REPLACE INTO rede_acessos (user_id, tipo, alvo_id, cargo_id, criado_em) VALUES (?, ?, ?, ?, ?)');
  for (const a of lista) st.run(userId, a.tipo, a.alvoId, a.cargoId, t);
}

/** A pessoa só pode ser mexida por quem gerencia todas as unidades onde ela tem acesso (ou pelo dono). */
export function podeMexerNaPessoa(req, alvo, geridas) {
  if (alvo.dono) return false;
  if (ehDono(req.authUser)) return true;
  if (alvo.id === req.authUser.id) return false;
  const unidadesDela = redeDb
    .prepare(
      `SELECT u.id FROM rede_unidades u JOIN rede_acessos a ON a.user_id = ?
       AND ((a.tipo = 'unidade' AND a.alvo_id = u.id) OR (a.tipo = 'empresa' AND a.alvo_id = u.empresa_id))`
    )
    .all(alvo.id)
    .map((r) => r.id);
  // Hierarquia: em cada unidade dela, ela tem que estar abaixo de quem mexe.
  return unidadesDela.every((u) => geridas.includes(u) && abaixoNaHierarquia(permissoesNaUnidade(alvo.id, u), permissoesNaUnidade(req.authUser.id, u)));
}

export function registerEquipeRoutes(app) {
  try {
    migrarCargosDeGestor();
  } catch (err) {
    console.error('[cargos] migração para empresa:', err?.message || err);
  }

  // O que eu posso nesta unidade (a tela usa para esconder o que não cabe).
  app.get('/api/rede/eu', (req, res) => {
    if (req.authType !== 'session') return res.status(403).json({ error: 'Disponível só para quem está logado.' });
    res.json({
      ok: true,
      dono: ehDono(req.authUser),
      pessoa: { id: req.authUser.id, nome: req.authUser.name, email: req.authUser.email, foto: fotoDe(req.authUser.id) },
      verComo: estadoVerComo(req),
      unidadeId: req.unidadeId,
      permissoes: permissoesNaUnidade(req.authUser.id, req.unidadeId),
      // Alcance efetivo por módulo (já considera as ações especiais antigas).
      alcance: (() => {
        const p = permissoesNaUnidade(req.authUser.id, req.unidadeId);
        return Object.fromEntries(MODULOS_COM_ALCANCE.map((m) => [m, ehDono(req.authUser) ? 'unidade' : alcanceNoModulo(p, m)]));
      })(),
      gerenciaEquipe: unidadesCom(req.authUser, 'gerenciar_equipe').length > 0,
      unidadesGeridas: unidadesCom(req.authUser, 'gerenciar_equipe'),
      verAuditoria: unidadesCom(req.authUser, 'ver_auditoria').length > 0,
      catalogo: { modulos: MODULOS, acoes: ACOES, especiais: ESPECIAIS, cards: CARDS, icones: ICONES, modulosComAlcance: MODULOS_COM_ALCANCE, nivelMax: NIVEL_MAX },
    });
  });

  // ─── Cargos ──────────────────────────────────────────────────────────
  app.get('/api/rede/cargos', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const dono = ehDono(req.authUser);
    const minhas = empresasGeridas(geridas);
    // Dentro de uma unidade (?escopo=unidade): os da rede e os da empresa dela.
    const empresaDoEscopo = req.query?.escopo === 'unidade' && geridas.includes(req.unidadeId) ? empresaDaUnidade(req.unidadeId) : null;
    const nomes = Object.fromEntries(redeDb.prepare('SELECT id, nome FROM rede_empresas').all().map((e) => [e.id, e.nome]));
    // Dentro da unidade, "pessoas" conta só quem trabalha nela.
    const emUso = Object.fromEntries(
      (empresaDoEscopo
        ? redeDb
            .prepare("SELECT cargo_id, COUNT(DISTINCT user_id) n FROM rede_acessos WHERE (tipo = 'unidade' AND alvo_id = ?) OR (tipo = 'empresa' AND alvo_id = ?) GROUP BY cargo_id")
            .all(req.unidadeId, empresaDoEscopo)
        : redeDb.prepare('SELECT cargo_id, COUNT(DISTINCT user_id) n FROM rede_acessos GROUP BY cargo_id').all()
      ).map((r) => [r.cargo_id, r.n])
    );
    const cargos = listarCargos()
      .filter((c) => !c.empresaId || (empresaDoEscopo ? c.empresaId === empresaDoEscopo : dono || minhas.has(c.empresaId)))
      .map((c) => ({ ...c, empresa: c.empresaId ? nomes[c.empresaId] || null : null, pessoas: emUso[c.id] || 0 }));
    res.json({ ok: true, cargos });
  });

  function lerCorpoDoCargo(req, res, geridas, atual = null) {
    const nome = req.body?.nome !== undefined ? texto(req.body.nome, 60) : atual?.nome;
    if (!nome || nome.length < 2) return res.status(400).json({ error: 'Dê um nome ao cargo.' }), null;
    const icone = req.body?.icone !== undefined ? (ICONES.includes(req.body.icone) ? req.body.icone : null) : atual?.icone;
    if (!icone) return res.status(400).json({ error: 'Ícone inválido.' }), null;
    const cor = req.body?.cor !== undefined ? (COR.test(String(req.body.cor)) ? req.body.cor : null) : atual?.cor;
    if (!cor) return res.status(400).json({ error: 'Cor inválida.' }), null;
    const descricao = req.body?.descricao !== undefined ? texto(req.body.descricao, 240) : atual?.descricao || '';
    const permissoes = req.body?.permissoes !== undefined ? normalizarPermissoes(req.body.permissoes) : atual?.permissoes || permissoesVazias();
    const dono = ehDono(req.authUser);
    // A empresa do cargo é escolhida ao criar e não muda depois.
    let empresaId = atual ? atual.empresaId : texto(req.body?.empresaId, 80) || null;
    if (!atual && !empresaId && !dono) {
      const minhas = [...empresasGeridas(geridas)];
      if (minhas.length === 1) empresaId = minhas[0];
      else return res.status(400).json({ error: 'Escolha para qual empresa é o cargo.' }), null;
    }
    if (!atual && empresaId) {
      if (!redeDb.prepare('SELECT 1 FROM rede_empresas WHERE id = ?').get(empresaId)) return res.status(400).json({ error: 'Empresa não encontrada.' }), null;
      if (!dono && !empresasGeridas(geridas).has(empresaId)) return res.status(403).json({ error: 'Você só cria cargos nas empresas em que gerencia unidade.', code: 'SEM_PERMISSAO' }), null;
    }
    // O gestor não cria cargo com mais poder do que o dele nas unidades daquela empresa.
    const base = empresaId ? geridas.filter((u) => empresaDaUnidade(u) === empresaId) : geridas;
    const meuPoder = uniaoNasUnidades(req.authUser.id, base);
    if (!dono && !contida(permissoes, meuPoder)) {
      return res.status(403).json({ error: 'O cargo não pode ter mais poder do que o seu.', code: 'ACIMA_DO_SEU_PODER' }), null;
    }
    if (!dono && !abaixoNaHierarquia(permissoes, meuPoder)) {
      return res.status(403).json({ error: `O cargo precisa ficar abaixo do seu nível (o seu é ${meuPoder.nivel}).`, code: 'ACIMA_DO_SEU_NIVEL' }), null;
    }
    return { nome, icone, cor, descricao, permissoes, empresaId };
  }

  app.post('/api/rede/cargos', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const c = lerCorpoDoCargo(req, res, geridas);
    if (!c) return;
    const id = uid('cargo');
    const t = agora();
    redeDb
      .prepare('INSERT INTO rede_cargos (id, nome, icone, cor, descricao, permissoes_json, criado_por, empresa_id, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, c.nome, c.icone, c.cor, c.descricao, JSON.stringify(c.permissoes), req.authUser.id, c.empresaId, t, t);
    res.json({ ok: true, cargo: lerCargo(id) });
  });

  app.patch('/api/rede/cargos/:id', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const atual = lerCargo(req.params.id);
    if (!atual) return res.status(404).json({ error: 'Cargo não encontrado.' });
    if (!ehDono(req.authUser) && (atual.criadoPor !== req.authUser.id || !atual.empresaId)) return res.status(403).json({ error: atual.empresaId ? 'Você só edita os cargos que criou.' : 'Os cargos da rede só o dono muda.', code: 'SEM_PERMISSAO' });
    // Cargo em uso fora das unidades dele (outro gestor ligou numa unidade da mesma empresa):
    // mudar o cargo mudaria o poder de gente que ele não gerencia.
    if (!ehDono(req.authUser) && foraDasGeridas(atual.id, geridas)) {
      return res.status(403).json({ error: 'Este cargo também é usado em unidades que você não gerencia. Peça ao dono para mudar, ou crie um cargo novo.', code: 'SEM_PERMISSAO' });
    }
    const c = lerCorpoDoCargo(req, res, geridas, atual);
    if (!c) return;
    // O poder somado das unidades não serve: quem é gestor na A e supervisor na B montaria na B
    // um cargo com o poder que só tem na A. Confere unidade por unidade onde o cargo está em uso.
    if (!ehDono(req.authUser)) {
      const emUso = redeDb
        .prepare('SELECT tipo, alvo_id FROM rede_acessos WHERE cargo_id = ?')
        .all(atual.id)
        .flatMap((a) => (a.tipo === 'empresa' ? todasUnidades().filter((u) => u.empresa_id === a.alvo_id).map((u) => u.id) : [a.alvo_id]));
      for (const u of new Set(emUso)) {
        const minhas = permissoesNaUnidade(req.authUser.id, u);
        if (!contida(c.permissoes, minhas) || !abaixoNaHierarquia(c.permissoes, minhas)) {
          return res.status(403).json({ error: 'Numa das unidades onde este cargo está em uso, ele ficaria com mais poder do que o seu lá.', code: 'ACIMA_DO_SEU_PODER' });
        }
      }
    }
    redeDb
      .prepare('UPDATE rede_cargos SET nome = ?, icone = ?, cor = ?, descricao = ?, permissoes_json = ?, atualizado_em = ? WHERE id = ?')
      .run(c.nome, c.icone, c.cor, c.descricao, JSON.stringify(c.permissoes), agora(), atual.id);
    res.json({ ok: true, cargo: lerCargo(atual.id) });
  });

  app.delete('/api/rede/cargos/:id', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const atual = lerCargo(req.params.id);
    if (!atual) return res.status(404).json({ error: 'Cargo não encontrado.' });
    if (!ehDono(req.authUser) && (atual.criadoPor !== req.authUser.id || !atual.empresaId)) return res.status(403).json({ error: atual.empresaId ? 'Você só apaga os cargos que criou.' : 'Os cargos da rede só o dono apaga.', code: 'SEM_PERMISSAO' });
    const n = redeDb.prepare('SELECT COUNT(*) c FROM rede_acessos WHERE cargo_id = ?').get(atual.id).c;
    if (n) return res.status(409).json({ error: `Este cargo está em uso por ${n} ${n === 1 ? 'acesso' : 'acessos'}. Troque o cargo dessas pessoas antes.` });
    redeDb.prepare('DELETE FROM rede_cargos WHERE id = ?').run(atual.id);
    res.json({ ok: true });
  });

  // ─── Pessoas ─────────────────────────────────────────────────────────
  app.get('/api/rede/pessoas', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const dono = ehDono(req.authUser);
    const empresasGeridas = new Set(todasUnidades().filter((u) => geridas.includes(u.id)).map((u) => u.empresa_id));
    // Dentro de uma unidade (?escopo=unidade): só quem trabalha nela, e só os acessos dela.
    const unidadeDoEscopo = req.query?.escopo === 'unidade' && geridas.includes(unidadeDaRequisicao()) ? unidadeDaRequisicao() : null;
    const empresaDoEscopo = unidadeDoEscopo ? todasUnidades().find((u) => u.id === unidadeDoEscopo)?.empresa_id : null;
    const noEscopo = (a) => !unidadeDoEscopo || (a.tipo === 'unidade' ? a.alvo_id === unidadeDoEscopo : a.alvo_id === empresaDoEscopo);
    const acessos = redeDb.prepare('SELECT user_id, tipo, alvo_id, cargo_id FROM rede_acessos').all().filter(noEscopo);
    const pessoas = redeDb.prepare('SELECT id, name, email, dono, ativo, created_at FROM auth_users ORDER BY name').all();
    const visiveis = pessoas
      .map((p) => {
        const meus = acessos.filter((a) => a.user_id === p.id);
        // Gestor vê só os acessos nas unidades dele (e a empresa, se toda ela for dele).
        const mostrar = dono ? meus : meus.filter((a) => (a.tipo === 'unidade' ? geridas.includes(a.alvo_id) : empresasGeridas.has(a.alvo_id)));
        return { p, mostrar, tem: meus.length > 0 };
      })
      .filter(({ p, mostrar }) => (unidadeDoEscopo ? mostrar.length || p.dono : dono || mostrar.length || p.id === req.authUser.id));
    res.json({
      ok: true,
      pessoas: visiveis.map(({ p, mostrar }) => ({
        ...formatarPessoa(p, mostrar),
        editavel: podeMexerNaPessoa(req, { id: p.id, dono: p.dono }, geridas),
      })),
    });
  });

  app.post('/api/rede/pessoas', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const nome = texto(req.body?.nome);
    const email = texto(req.body?.email, 160).toLowerCase();
    const senha = String(req.body?.senha || '');
    if (nome.length < 2) return res.status(400).json({ error: 'Informe o nome.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Informe um e-mail válido.' });
    const erroSenha = validatePasswordStrength(senha);
    if (erroSenha) return res.status(400).json({ error: erroSenha });
    if (redeDb.prepare('SELECT 1 FROM auth_users WHERE email = ?').get(email)) return res.status(409).json({ error: 'Já existe uma pessoa com esse e-mail.' });
    const acessos = validarAcessos(req.body?.acessos, req, geridas);
    if (acessos.erro) return res.status(400).json({ error: acessos.erro });
    if (!ehDono(req.authUser) && !acessos.lista.length) return res.status(400).json({ error: 'Dê acesso a pelo menos uma unidade sua.' });
    const id = uid('usr');
    const t = agora();
    redeDb.exec('BEGIN');
    try {
      redeDb
        .prepare("INSERT INTO auth_users (id, name, email, role, password_hash, dono, ativo, created_at, updated_at) VALUES (?, ?, ?, 'membro', ?, 0, 1, ?, ?)")
        .run(id, nome, email, hashPassword(senha), t, t);
      gravarAcessos(id, acessos.lista);
      redeDb.exec('COMMIT');
    } catch (err) {
      redeDb.exec('ROLLBACK');
      throw err;
    }
    res.json({ ok: true, pessoa: { id, nome, email, dono: false, ativo: true, acessos: acessos.lista } });
  });

  // Troca os acessos que quem está editando controla. Os de outras unidades ficam como estão.
  app.put('/api/rede/pessoas/:id/acessos', (req, res) => {
    const geridas = exigirEquipe(req, res);
    if (!geridas) return;
    const alvo = redeDb.prepare('SELECT id, dono FROM auth_users WHERE id = ?').get(req.params.id);
    if (!alvo) return res.status(404).json({ error: 'Pessoa não encontrada.' });
    if (alvo.dono) return res.status(400).json({ error: 'O dono já vê tudo.' });
    if (alvo.id === req.authUser.id && !ehDono(req.authUser)) return res.status(403).json({ error: 'Você não muda os próprios acessos.', code: 'SEM_PERMISSAO' });
    // Mesma regra de desativar e desligar: só quem está abaixo, nas unidades que você gerencia.
    // (Pessoa ainda sem acesso nenhum, recém-criada, entra por aqui.)
    const temAcesso = redeDb.prepare('SELECT 1 FROM rede_acessos WHERE user_id = ? LIMIT 1').get(alvo.id);
    if (!ehDono(req.authUser) && temAcesso && !podeMexerNaPessoa(req, alvo, geridas)) {
      return res.status(403).json({ error: 'Esta pessoa está no seu nível ou acima, ou trabalha em unidades que você não gerencia.', code: 'SEM_PERMISSAO' });
    }
    const acessos = validarAcessos(req.body?.acessos, req, geridas);
    if (acessos.erro) return res.status(400).json({ error: acessos.erro });
    redeDb.exec('BEGIN');
    try {
      if (ehDono(req.authUser)) {
        redeDb.prepare('DELETE FROM rede_acessos WHERE user_id = ?').run(alvo.id);
      } else {
        const del = redeDb.prepare("DELETE FROM rede_acessos WHERE user_id = ? AND tipo = 'unidade' AND alvo_id = ?");
        for (const u of geridas) del.run(alvo.id, u);
      }
      gravarAcessos(alvo.id, acessos.lista);
      redeDb.exec('COMMIT');
    } catch (err) {
      redeDb.exec('ROLLBACK');
      throw err;
    }
    res.json({ ok: true });
  });

  for (const [rota, ativo] of [['desativar', 0], ['reativar', 1]]) {
    app.post(`/api/rede/pessoas/:id/${rota}`, (req, res) => {
      const geridas = exigirEquipe(req, res);
      if (!geridas) return;
      const alvo = redeDb.prepare('SELECT id, dono FROM auth_users WHERE id = ?').get(req.params.id);
      if (!alvo) return res.status(404).json({ error: 'Pessoa não encontrada.' });
      if (!podeMexerNaPessoa(req, alvo, geridas)) {
        return res.status(403).json({ error: alvo.dono ? 'O dono não pode ser desativado.' : 'Esta pessoa também trabalha em unidades que você não gerencia.', code: 'SEM_PERMISSAO' });
      }
      if (!ativo) {
        const msg = verificarAntesDeDesativar(alvo.id);
        if (msg) return res.status(409).json({ error: msg, code: 'TEM_CARTEIRA' });
      }
      redeDb.prepare('UPDATE auth_users SET ativo = ?, updated_at = ? WHERE id = ?').run(ativo, agora(), alvo.id);
      // Desativou: derruba as sessões abertas na hora.
      if (!ativo) redeDb.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(alvo.id);
      res.json({ ok: true });
    });
  }

  // ─── Auditoria ───────────────────────────────────────────────────────
  function filtroDeAuditoria(req, res) {
    if (req.authType !== 'session') return res.status(403).json({ error: 'Disponível só para quem está logado.' }), null;
    const dono = ehDono(req.authUser);
    const unidades = unidadesCom(req.authUser, 'ver_auditoria');
    if (!dono && !unidades.length) return res.status(403).json({ error: 'Seu cargo não vê a auditoria.', code: 'SEM_PERMISSAO' }), null;
    const onde = [];
    const args = [];
    if (!dono) {
      // Quem não é dono vê só o que aconteceu nas próprias unidades.
      onde.push(`unidade_id IN (${unidades.map(() => '?').join(', ')})`);
      args.push(...unidades);
    }
    const q = req.query || {};
    const igual = { userId: 'user_id', unidadeId: 'unidade_id', modulo: 'modulo', tipo: 'tipo' };
    for (const [k, col] of Object.entries(igual)) {
      if (typeof q[k] === 'string' && q[k]) {
        onde.push(`${col} = ?`);
        args.push(q[k].slice(0, 80));
      }
    }
    if (typeof q.de === 'string' && q.de) {
      onde.push('em >= ?');
      args.push(q.de.slice(0, 30));
    }
    if (typeof q.ate === 'string' && q.ate) {
      onde.push('em <= ?');
      args.push(q.ate.length === 10 ? `${q.ate}T23:59:59.999Z` : q.ate.slice(0, 30));
    }
    if (typeof q.busca === 'string' && q.busca.trim()) {
      onde.push('(caminho LIKE ? OR detalhe LIKE ? OR user_nome LIKE ? OR entidade_id LIKE ?)');
      const b = `%${q.busca.trim().slice(0, 80)}%`;
      args.push(b, b, b, b);
    }
    return { onde: onde.length ? `WHERE ${onde.join(' AND ')}` : '', args };
  }

  app.get('/api/rede/auditoria', (req, res) => {
    const f = filtroDeAuditoria(req, res);
    if (!f) return;
    const limite = Math.max(1, Math.min(500, Number(req.query?.limite) || 100));
    const antesDe = Number(req.query?.antesDe) || null;
    const onde = antesDe ? `${f.onde ? `${f.onde} AND` : 'WHERE'} seq < ?` : f.onde;
    const args = antesDe ? [...f.args, antesDe] : f.args;
    const itens = redeDb.prepare(`SELECT * FROM rede_auditoria ${onde} ORDER BY seq DESC LIMIT ?`).all(...args, limite);
    const parse = (s) => {
      try {
        return s ? JSON.parse(s) : null;
      } catch {
        return s;
      }
    };
    res.json({
      ok: true,
      itens: itens.map((r) => ({ ...r, antes: parse(r.antes), depois: parse(r.depois), detalhe: parse(r.detalhe) })),
      proximo: itens.length === limite ? itens[itens.length - 1].seq : null,
    });
  });

  app.get('/api/rede/auditoria/verificar', (req, res) => {
    if (req.authType !== 'session' || !ehDono(req.authUser)) return res.status(403).json({ error: 'Só o dono verifica a corrente da auditoria.' });
    res.json({ ok: true, ...verificarAuditoria() });
  });

  app.get('/api/rede/auditoria.csv', (req, res) => {
    const f = filtroDeAuditoria(req, res);
    if (!f) return;
    const itens = redeDb.prepare(`SELECT * FROM rede_auditoria ${f.onde} ORDER BY seq DESC LIMIT 20000`).all(...f.args);
    const cols = ['seq', 'em', 'tipo', 'user_nome', 'unidade_id', 'modulo', 'acao', 'metodo', 'caminho', 'status', 'entidade', 'entidade_id', 'ip', 'hash'];
    const cel = (v) => celulaCsv(v, ';'); // planilha não executa fórmula vinda de dado
    const csv = [cols.join(';'), ...itens.map((r) => cols.map((c) => cel(r[c])).join(';'))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="auditoria-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + csv);
  });
}
