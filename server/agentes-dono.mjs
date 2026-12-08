// Agentes, skills e ferramentas têm dono.
//
// Quem cria um agente (ou importa uma skill) é o dono dele: só ele mexe e apaga. Quem gerencia
// os agentes da unidade (o dono da rede e o cargo com "gerenciar_agentes") mexe em todos, inclusive
// nos antigos, sem dono (os agentes da unidade).
// Ferramentas HTTP (chamam APIs com cabeçalhos e chaves), o catálogo de APIs e as automações (fluxos)
// mexem com tudo: só quem gerencia os agentes cria, testa, edita ou apaga.
import { db, aoAbrirUnidade, getSetting } from './db.mjs';
import { ehDono } from './rede.mjs';
import { permissoesNaUnidade, temEspecial } from './permissoes.mjs';

function colunas() {
  for (const t of ['agents', 'custom_tools']) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    if (!cols.includes('criado_por')) db.exec(`ALTER TABLE ${t} ADD COLUMN criado_por TEXT`);
    if (!cols.includes('criado_por_nome')) db.exec(`ALTER TABLE ${t} ADD COLUMN criado_por_nome TEXT`);
  }
}
aoAbrirUnidade(colunas);

/** Gerencia os agentes da unidade? (dono, integração por token, ou cargo com "gerenciar_agentes"). */
export function gereAgentes(req) {
  if (req.authType !== 'session' || !req.authUser) return true;
  if (ehDono(req.authUser)) return true;
  const perm = req.permissoes || permissoesNaUnidade(req.authUser.id, req.unidadeId);
  return temEspecial(perm, 'gerenciar_agentes');
}

/** O que a pessoa pode fazer com um registro que tem `criado_por`. */
export function podeMexerNoDele(req, criadoPor) {
  if (gereAgentes(req)) return true;
  return Boolean(criadoPor) && criadoPor === req.authUser?.id;
}

/** Marca quem criou (chamado logo depois do INSERT). */
export function marcarCriador(tabela, id, req) {
  if (req.authType !== 'session' || !req.authUser) return;
  db.prepare(`UPDATE ${tabela === 'custom_tools' ? 'custom_tools' : 'agents'} SET criado_por = ?, criado_por_nome = ? WHERE id = ?`).run(req.authUser.id, req.authUser.name || '', id);
}

const SO_QUEM_GERE = [
  // Ferramentas HTTP e o catálogo de APIs: chamam a internet com chaves da empresa.
  [/^\/api\/custom-tools(\/|$)/i, ['POST', 'PUT', 'PATCH', 'DELETE']],
  // Fluxos automáticos: disparam mensagem e mexem em cliente sozinhos.
  [/^\/api\/workflows(\/|$)/i, ['POST', 'PUT', 'PATCH', 'DELETE']],
];
const negar = (req, res, msg) => {
  req.negadoPor = 'agente de outra pessoa';
  return res.status(403).json({ error: msg, code: 'AGENTE_DE_OUTRO' });
};

export function agentesDonoMiddleware(req, res, next) {
  const p = req.path.replace(/\/+$/, '') || '/';
  if (!/^\/api\//i.test(p) || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (gereAgentes(req)) return next();
  // Testar uma API pública do catálogo (sem chave nenhuma, ex.: cotação do dólar) fica livre.
  const teste = p.match(/^\/api\/custom-tools\/([^/]+)\/test$/i);
  if (teste && req.method === 'POST' && !db.prepare('SELECT 1 FROM custom_tools WHERE id = ?').get(decodeURIComponent(teste[1]))) return next();
  for (const [re, metodos] of SO_QUEM_GERE) {
    if (re.test(p) && metodos.includes(req.method)) return negar(req, res, 'Só quem gerencia os agentes da unidade mexe nas ferramentas e nas automações.');
  }
  let m = p.match(/^\/api\/agents\/([^/]+)(\/|$)/i);
  if (m && ['PUT', 'PATCH', 'DELETE', 'POST'].includes(req.method)) {
    const a = db.prepare('SELECT criado_por FROM agents WHERE id = ?').get(decodeURIComponent(m[1]));
    if (a && !podeMexerNoDele(req, a.criado_por)) return negar(req, res, a.criado_por ? 'Este agente é de outra pessoa: só ela (ou quem gerencia os agentes) mexe nele.' : 'Este é um agente da unidade: só quem gerencia os agentes mexe nele.');
  }
  m = p.match(/^\/api\/agent-skills\/imported\/([^/]+)$/i);
  if (m && req.method === 'DELETE') {
    const lista = getSetting('agent_skills_imported', []);
    const s = (Array.isArray(lista) ? lista : []).find((x) => x.id === decodeURIComponent(m[1]));
    if (s && !podeMexerNoDele(req, s.criadoPor)) return negar(req, res, 'Esta skill é de outra pessoa: só ela (ou quem gerencia os agentes) apaga.');
  }
  return next();
}
