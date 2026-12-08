// "Ver como": o dono (ou quem gerencia a equipe) vê o ZapFlow exatamente como outra pessoa vê.
//
// - Só leitura: nada é gravado enquanto o modo está ligado (403 VER_COMO_SO_LEITURA).
// - Vale só para a sessão de quem ligou (guardado no servidor, não num cookie que se copia).
// - Quem pode: o dono vê como qualquer pessoa; quem gerencia equipe vê como quem está abaixo
//   dele na hierarquia, em todas as unidades onde a pessoa trabalha (as mesmas regras de
//   "mexer na pessoa").
// - A auditoria registra quem ligou, quem foi visto e quando desligou; os acessos negados
//   durante o modo ficam no nome de quem está olhando.
// Como funciona: antes da escolha da unidade, a requisição passa a ser da pessoa vista
// (req.authUser), e quem está olhando fica em req.verComoPor.
import { ehDono, redeDb, unidadesPermitidas } from './rede.mjs';
import { abaixoNaHierarquia, contida, permissoesNaUnidade, temEspecial } from './permissoes.mjs';
import { registrarAuditoria } from './auditoria.mjs';

const sessoes = new Map(); // sessionId → userId visto

function pessoa(id) {
  return redeDb.prepare('SELECT id, name, email, role, dono, ativo FROM auth_users WHERE id = ?').get(String(id || '')) || null;
}

/** Quem está olhando pode ver como `alvo`? Devolve o motivo quando não pode. */
export function podeVerComo(real, alvo) {
  if (!alvo || !alvo.ativo) return 'Pessoa não encontrada ou desativada.';
  if (alvo.id === real.id) return 'Você já está vendo como você.';
  if (alvo.dono) return 'Não dá para ver como o dono.';
  if (ehDono(real)) return null;
  const unidadesDela = unidadesPermitidas(alvo);
  if (!unidadesDela.length) return 'Essa pessoa ainda não tem acesso a nenhuma unidade.';
  for (const u of unidadesDela) {
    const minhas = permissoesNaUnidade(real.id, u);
    if (!temEspecial(minhas, 'gerenciar_equipe')) return 'Você só vê como quem trabalha nas unidades que você gerencia.';
    const dela = permissoesNaUnidade(alvo.id, u);
    if (!abaixoNaHierarquia(dela, minhas)) return 'Você só vê como quem está abaixo de você na hierarquia.';
    // "Ver como" não dá poder: a pessoa vista não pode enxergar o que o seu cargo não enxerga
    // (financeiro, alcance maior, valores em R$). Os cards do painel não contam.
    if (!contida({ ...dela, cards: [] }, minhas)) return 'Essa pessoa vê coisas que o seu cargo não vê nesta unidade.';
  }
  return null;
}

/** Estado do modo para a sessão (a tela usa para mostrar a faixa). */
export function estadoVerComo(req) {
  if (!req.verComoPor) return null;
  return { id: req.authUser.id, nome: req.authUser.name, email: req.authUser.email, por: { id: req.verComoPor.id, nome: req.verComoPor.name } };
}

const auditar = (req, real, alvo, acao) =>
  registrarAuditoria({
    tipo: 'escrita',
    userId: real.id,
    userNome: real.name,
    unidadeId: req.unidadeId || req.contextoUnidade?.unidadeId || null,
    modulo: 'equipe',
    acao,
    metodo: req.method,
    caminho: req.originalUrl.split('?')[0],
    status: 200,
    entidade: 'pessoa',
    entidadeId: alvo.id,
    detalhe: { pessoa: alvo.name },
  });

const ROTA_DO_MODO = /^\/api\/rede\/ver-como$/;

/** Vai logo depois do login e antes da escolha da unidade. */
export function verComoMiddleware(req, res, next) {
  if (req.authType !== 'session' || !req.authUser?.sessionId) return next();
  const alvoId = sessoes.get(req.authUser.sessionId);
  if (!alvoId) return next();
  const caminho = req.path.toLowerCase();
  // Ligar, ver o estado e desligar o modo: sempre como quem está olhando.
  if (ROTA_DO_MODO.test(caminho) || caminho.startsWith('/api/auth/')) return next();
  const real = req.authUser;
  const alvo = pessoa(alvoId);
  if (podeVerComo(real, alvo)) {
    sessoes.delete(real.sessionId);
    return next();
  }
  // Trocar a unidade aberta é navegação, não gravação de dado (e roda como a pessoa vista).
  const navegacao = req.method === 'POST' && caminho === '/api/rede/unidade-atual';
  if (!navegacao && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return res.status(403).json({ error: `Você está vendo como ${alvo.name}: só leitura. Saia do modo para mudar algo.`, code: 'VER_COMO_SO_LEITURA' });
  }
  req.verComoPor = real;
  req.authUser = { id: alvo.id, name: alvo.name, email: alvo.email, role: alvo.role, sessionId: real.sessionId };
  // A unidade aberta por quem olha pode não ser da pessoa: cai na primeira dela.
  const store = req.contextoUnidade;
  if (store && store.origem === 'explicita' && !unidadesPermitidas(alvo).includes(store.unidadeId)) store.origem = 'acesso';
  return next();
}

export function registerVerComoRoutes(app) {
  app.get('/api/rede/ver-como', (req, res) => {
    if (req.authType !== 'session' || !req.authUser) return res.status(403).json({ error: 'Só para quem está logado.' });
    const alvo = pessoa(sessoes.get(req.authUser.sessionId));
    res.json({ ok: true, verComo: alvo ? { id: alvo.id, nome: alvo.name, email: alvo.email } : null });
  });

  app.post('/api/rede/ver-como', (req, res) => {
    if (req.authType !== 'session' || !req.authUser?.sessionId) return res.status(403).json({ error: 'Só para quem está logado.' });
    const alvo = pessoa(req.body?.userId);
    const motivo = podeVerComo(req.authUser, alvo);
    if (motivo) return res.status(403).json({ error: motivo, code: 'VER_COMO_NEGADO' });
    sessoes.set(req.authUser.sessionId, alvo.id);
    auditar(req, req.authUser, alvo, 'ver_como_inicio');
    res.json({ ok: true, verComo: { id: alvo.id, nome: alvo.name, email: alvo.email }, unidades: unidadesPermitidas(alvo) });
  });

  app.delete('/api/rede/ver-como', (req, res) => {
    if (req.authType !== 'session' || !req.authUser?.sessionId) return res.status(403).json({ error: 'Só para quem está logado.' });
    const alvo = pessoa(sessoes.get(req.authUser.sessionId));
    sessoes.delete(req.authUser.sessionId);
    if (alvo) auditar(req, req.authUser, alvo, 'ver_como_fim');
    res.json({ ok: true, verComo: null });
  });
}

/** Ao sair da conta, o modo acaba junto. */
export function encerrarVerComo(sessionId) {
  if (sessionId) sessoes.delete(sessionId);
}
