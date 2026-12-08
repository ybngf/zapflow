// Cargos e permissões do ZapFlow Rede.
//
// Um cargo diz o que a pessoa pode fazer em cada módulo (ver, criar, editar,
// apagar), quais cards do painel ela vê e quais ações sensíveis pode fazer. A
// pessoa recebe um cargo por unidade (ou por empresa inteira). O dono da rede
// pode tudo.
//
// A permissão vale no servidor: toda rota da API está ligada a um módulo, e a
// rota recusa (403) quem não tem a permissão, mesmo chamando a API na mão.
import { redeDb } from './rede.mjs';
import { uid } from './db.mjs';

export const MODULOS = [
  { id: 'painel', nome: 'Painel' },
  { id: 'conversas', nome: 'Conversas' },
  { id: 'clientes', nome: 'Clientes' },
  { id: 'funil', nome: 'Funil e pedidos' },
  { id: 'propostas', nome: 'Propostas e documentos' },
  { id: 'contratos', nome: 'Contratos' },
  { id: 'processos', nome: 'Processos e cronogramas' },
  { id: 'catalogo', nome: 'Catálogo e estoque' },
  { id: 'financeiro', nome: 'Financeiro' },
  { id: 'agenda', nome: 'Agenda' },
  { id: 'rastreamento', nome: 'Rastreamento' },
  { id: 'consulta', nome: 'Consulta IA' },
  { id: 'agentes', nome: 'Agentes e fluxos' },
  { id: 'configuracoes', nome: 'Configurações' },
];
export const ACOES = ['ver', 'criar', 'editar', 'apagar'];
export const ESPECIAIS = [
  { id: 'exportar', nome: 'Exportar dados (CSV)' },
  { id: 'conectar_whatsapp', nome: 'Conectar e desconectar WhatsApp' },
  { id: 'ver_todas_conversas', nome: 'Ver e responder as conversas de todos os atendentes' },
  { id: 'atender_fila', nome: 'Atender a fila: ver e pegar as conversas e os leads que ainda não têm dono' },
  { id: 'gerenciar_agentes', nome: 'Gerenciar os agentes da unidade: mexer nos de todos, nas ferramentas e nas automações' },
  { id: 'backup_unidade', nome: 'Fazer backup e restaurar a unidade inteira' },
  { id: 'ver_sala_ao_vivo', nome: 'Ver a Sala ao vivo: o mapa dos clientes e a planta da unidade com a equipe' },
  { id: 'gerenciar_equipe', nome: 'Gerenciar equipe (pessoas e cargos das suas unidades)' },
  { id: 'ver_auditoria', nome: 'Ver a auditoria das suas unidades' },
  { id: 'mudar_prazo_prometido', nome: 'Mudar o prazo prometido ao cliente' },
  { id: 'receber_avisos', nome: 'Receber os avisos de atraso e trava de todos os processos da unidade' },
  { id: 'transferir_clientes', nome: 'Transferir clientes para outra unidade da empresa' },
  { id: 'ver_toda_carteira', nome: 'Ver a carteira de todos os vendedores e transferir carteira' },
  { id: 'chat_entre_unidades', nome: 'Conversar no chat com outras unidades e empresas (sem isso, só a própria equipe)' },
];
export const CARDS = [
  { id: 'saldo', nome: 'Saldo disponível', exige: 'financeiro' },
  { id: 'receita', nome: 'Receita recebida', exige: 'financeiro' },
  { id: 'pipeline', nome: 'Pipeline em negociação', exige: 'funil' },
  { id: 'atendimento', nome: 'Atendimento e IA', exige: 'conversas' },
  { id: 'fila', nome: 'Fila de conversas', exige: 'conversas' },
  { id: 'atalhos', nome: 'Atalhos', exige: null },
  { id: 'saude', nome: 'Saúde do sistema', exige: null },
];
export const ICONES = [
  'crown', 'shield-check', 'briefcase', 'headset', 'message-circle', 'phone', 'handshake', 'badge-dollar-sign',
  'wallet', 'calculator', 'package', 'truck', 'store', 'stethoscope', 'scale', 'graduation-cap', 'wrench',
  'megaphone', 'chart-line', 'calendar', 'clipboard-list', 'user-cog', 'star', 'heart', 'rocket', 'sparkles',
];

const IDS_MODULOS = new Set(MODULOS.map((m) => m.id));

// ─── Cargos 2.0: alcance, valores e nível ─────────────────────────────────────
// Alcance = de quem a pessoa enxerga os registros do módulo nesta unidade.
//   meus    → só o que é dela (cliente da carteira dela, conversa que ela atende, processo que ela toca)
//   equipe  → o dela + o das pessoas de nível abaixo do dela na unidade
//   unidade → tudo da unidade
// Só os módulos que têm "dono" do registro aceitam alcance; os outros valem a unidade inteira.
export const ALCANCES = ['meus', 'equipe', 'unidade'];
export const MODULOS_COM_ALCANCE = ['conversas', 'clientes', 'funil', 'propostas', 'contratos', 'processos', 'agenda'];
const RANK_ALCANCE = { meus: 0, equipe: 1, unidade: 2 };
// Nível na hierarquia: 1 é o topo. Quem cria ou edita cargo e pessoa só mexe em nível abaixo do seu.
export const NIVEL_PADRAO = 5;
export const NIVEL_MAX = 9;
const IDS_ESPECIAIS = new Set(ESPECIAIS.map((e) => e.id));
const IDS_CARDS = new Set(CARDS.map((c) => c.id));
// Os mesmos ids de server/mesa.mjs (BLOCOS_DA_MESA); repetidos aqui para não importar em círculo.
export const IDS_MESA = new Set(['agenda', 'recepcao', 'conversas', 'etapas', 'propostas', 'comissoes', 'caixa', 'equipe', 'gargalos', 'mural', 'horas', 'vendas', 'cobranca', 'atendimento']);

const tudo = (acoes = ACOES) => Object.fromEntries(MODULOS.map((m) => [m.id, [...acoes]]));

// Alcance, nível e valores dos modelos que vêm prontos (também aplicados uma vez nos que já existiam).
const EXTRAS_DOS_MODELOS = {
  // Alcance dos modelos = o que eles já viam (conversas: só as suas, sem "ver as conversas de todos").
  // Restringir mais ("só os meus" em clientes, propostas…) é escolha do dono no editor de cargo.
  'Gestor de unidade': { nivel: 1, verValores: true, alcance: {} },
  Financeiro: { nivel: 2, verValores: true, alcance: {} },
  Vendedor: { nivel: 3, verValores: true, alcance: {} },
  Recepcionista: { nivel: 4, verValores: false, alcance: {} },
  Atendente: { nivel: 4, verValores: true, alcance: {} },
};

// Modelos que já vêm prontos (podem ser editados ou apagados).
const MODELOS = [
  {
    nome: 'Gestor de unidade',
    icone: 'shield-check',
    cor: '#2563eb',
    descricao: 'Toca a unidade inteira e monta a equipe dela.',
    permissoes: { modulos: tudo(), especiais: ['exportar', 'conectar_whatsapp', 'ver_todas_conversas', 'atender_fila', 'ver_sala_ao_vivo', 'gerenciar_agentes', 'backup_unidade', 'gerenciar_equipe', 'ver_auditoria', 'mudar_prazo_prometido', 'receber_avisos', 'transferir_clientes', 'ver_toda_carteira', 'chat_entre_unidades'], cards: [...IDS_CARDS], nivel: 1, verValores: true },
  },
  {
    nome: 'Atendente',
    icone: 'headset',
    cor: '#16a34a',
    descricao: 'Responde as conversas e cuida dos clientes.',
    permissoes: {
      modulos: { painel: ['ver'], conversas: ['ver', 'criar', 'editar'], clientes: ['ver', 'criar', 'editar'], agenda: ['ver', 'criar', 'editar'], catalogo: ['ver'], processos: ['ver', 'editar'] },
      especiais: ['atender_fila'],
      cards: ['atendimento', 'fila', 'atalhos'],
      ...EXTRAS_DOS_MODELOS.Atendente,
    },
  },
  {
    nome: 'Vendedor',
    icone: 'handshake',
    cor: '#ea580c',
    descricao: 'Conversa, monta proposta e fecha pedido.',
    permissoes: {
      modulos: {
        painel: ['ver'], conversas: ['ver', 'criar', 'editar'], clientes: ['ver', 'criar', 'editar'], funil: ['ver', 'criar', 'editar'],
        propostas: ['ver', 'criar', 'editar'], contratos: ['ver'], processos: ['ver', 'criar', 'editar'], catalogo: ['ver'], agenda: ['ver', 'criar', 'editar'], consulta: ['ver'],
      },
      especiais: [],
      cards: ['pipeline', 'atendimento', 'fila', 'atalhos'],
      ...EXTRAS_DOS_MODELOS.Vendedor,
    },
  },
  {
    nome: 'Recepcionista',
    icone: 'concierge-bell',
    cor: '#0891b2',
    descricao: 'Recebe quem chega, cuida da agenda e responde o primeiro contato.',
    permissoes: {
      modulos: { painel: ['ver'], conversas: ['ver', 'criar', 'editar'], clientes: ['ver', 'criar', 'editar'], agenda: [...ACOES], catalogo: ['ver'], funil: ['ver'], propostas: ['ver'] },
      especiais: ['atender_fila'],
      cards: ['atendimento', 'fila', 'atalhos'],
      mesa: ['recepcao', 'atendimento', 'conversas', 'agenda', 'mural'],
      ...EXTRAS_DOS_MODELOS.Recepcionista,
    },
  },
  {
    nome: 'Financeiro',
    icone: 'wallet',
    cor: '#9333ea',
    descricao: 'Caixa, cobranças, despesas e relatórios.',
    permissoes: {
      modulos: { painel: ['ver'], financeiro: [...ACOES], contratos: [...ACOES], processos: ['ver'], funil: ['ver'], clientes: ['ver'], catalogo: ['ver'] },
      especiais: ['exportar'],
      cards: ['saldo', 'receita', 'pipeline', 'atalhos'],
      ...EXTRAS_DOS_MODELOS.Financeiro,
    },
  },
];

redeDb.exec(`
  CREATE TABLE IF NOT EXISTS rede_cargos (
    id TEXT PRIMARY KEY,
    nome TEXT NOT NULL,
    icone TEXT NOT NULL DEFAULT 'briefcase',
    cor TEXT NOT NULL DEFAULT '#475569',
    descricao TEXT NOT NULL DEFAULT '',
    permissoes_json TEXT NOT NULL DEFAULT '{}',
    criado_por TEXT,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL
  );
`);
try {
  redeDb.exec('ALTER TABLE rede_acessos ADD COLUMN cargo_id TEXT');
} catch {}
// Cargo de empresa: vale só nas unidades dela. Vazio = cargo da rede (vale em todas).
try {
  redeDb.exec('ALTER TABLE rede_cargos ADD COLUMN empresa_id TEXT');
} catch {}

if (!redeDb.prepare('SELECT COUNT(*) c FROM rede_cargos').get().c) {
  const t = new Date().toISOString();
  const st = redeDb.prepare('INSERT INTO rede_cargos (id, nome, icone, cor, descricao, permissoes_json, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (const m of MODELOS) st.run(uid('cargo'), m.nome, m.icone, m.cor, m.descricao, JSON.stringify(m.permissoes), t, t);
}

// O modelo "Gestor de unidade" criado antes de existir "ver as conversas de todos" ganha a ação.
{
  const gestor = redeDb.prepare("SELECT id, permissoes_json FROM rede_cargos WHERE nome = 'Gestor de unidade' AND criado_por IS NULL").get();
  if (gestor) {
    const p = JSON.parse(gestor.permissoes_json || '{}');
    if (!(p.especiais || []).includes('ver_todas_conversas') && !p._conversasMigradas) {
      p.especiais = [...(p.especiais || []), 'ver_todas_conversas'];
      p._conversasMigradas = true;
      redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), gestor.id);
    }
  }
}

// Cargos 2.0: os modelos que vieram com o ZapFlow ganham alcance, nível e valores (uma vez só).
redeDb.exec('CREATE TABLE IF NOT EXISTS rede_migracoes (nome TEXT PRIMARY KEY, feita_em TEXT NOT NULL)');
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_alcance_v2'").get()) {
  for (const c of redeDb.prepare('SELECT id, nome, permissoes_json FROM rede_cargos WHERE criado_por IS NULL').all()) {
    const extra = EXTRAS_DOS_MODELOS[c.nome];
    if (!extra) continue;
    let p = {};
    try {
      p = JSON.parse(c.permissoes_json || '{}');
    } catch {}
    if (p.nivel !== undefined) continue;
    // Só o nível: alcance e valores ficam como eram (ninguém passa a ver menos do que via ontem).
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify({ ...p, nivel: extra.nivel }), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_alcance_v2', ?)").run(new Date().toISOString());
}

// A fila (conversas e leads sem dono) virou permissão própria. Antes, todo cargo com Conversas
// ou Clientes via a fila. Os cargos que já existiam continuam vendo, menos o modelo "Vendedor"
// que veio com o ZapFlow: vendedor cuida da carteira dele, a fila é de quem atende. Roda uma vez.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_atender_fila_v1'").get()) {
  for (const c of redeDb.prepare('SELECT id, nome, criado_por, permissoes_json FROM rede_cargos').all()) {
    if (c.nome === 'Vendedor' && !c.criado_por) continue;
    let p = {};
    try {
      p = JSON.parse(c.permissoes_json || '{}');
    } catch {}
    if (!p.modulos?.conversas && !p.modulos?.clientes) continue;
    p.especiais = [...new Set([...(p.especiais || []), 'atender_fila'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_atender_fila_v1', ?)").run(new Date().toISOString());
}

// A Sala ao vivo (mapa e planta) virou permissão própria. Antes, todo cargo com Painel abria.
// Fica com quem gerencia a equipe (o Gestor que veio com o ZapFlow incluso). Roda uma vez.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_sala_ao_vivo_v1'").get()) {
  for (const c of redeDb.prepare('SELECT id, permissoes_json FROM rede_cargos').all()) {
    let p = {};
    try {
      p = JSON.parse(c.permissoes_json || '{}');
    } catch {}
    if (!(p.especiais || []).includes('gerenciar_equipe')) continue;
    p.especiais = [...new Set([...(p.especiais || []), 'ver_sala_ao_vivo'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_sala_ao_vivo_v1', ?)").run(new Date().toISOString());
}

// Backup da unidade: quem gerencia a equipe ganha. Roda uma vez.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_backup_unidade_v1'").get()) {
  for (const c of redeDb.prepare('SELECT id, permissoes_json FROM rede_cargos').all()) {
    let p = {};
    try {
      p = JSON.parse(c.permissoes_json || '{}');
    } catch {}
    if (!(p.especiais || []).includes('gerenciar_equipe')) continue;
    p.especiais = [...new Set([...(p.especiais || []), 'backup_unidade'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_backup_unidade_v1', ?)").run(new Date().toISOString());
}

// Agentes com dono: quem gerencia a equipe e abre Agentes passa a gerenciar os agentes de todos. Roda uma vez.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_gerenciar_agentes_v1'").get()) {
  for (const c of redeDb.prepare('SELECT id, permissoes_json FROM rede_cargos').all()) {
    let p = {};
    try {
      p = JSON.parse(c.permissoes_json || '{}');
    } catch {}
    if (!(p.especiais || []).includes('gerenciar_equipe') || !p.modulos?.agentes) continue;
    p.especiais = [...new Set([...(p.especiais || []), 'gerenciar_agentes'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_gerenciar_agentes_v1', ?)").run(new Date().toISOString());
}

// V2: o módulo Contratos nasceu depois dos cargos prontos. Os modelos que vieram com o
// ZapFlow ganham o acesso equivalente ao que já tinham. Roda uma vez só (marcada numa
// tabela própria: editar o cargo depois não faz a migração voltar).
redeDb.exec('CREATE TABLE IF NOT EXISTS rede_migracoes (nome TEXT PRIMARY KEY, feita_em TEXT NOT NULL)');
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_contratos_v2'").get()) {
  const dar = { 'Gestor de unidade': [...ACOES], Financeiro: [...ACOES], Vendedor: ['ver'] };
  for (const c of redeDb.prepare('SELECT id, nome, permissoes_json FROM rede_cargos WHERE criado_por IS NULL').all()) {
    if (!dar[c.nome]) continue;
    const p = JSON.parse(c.permissoes_json || '{}');
    p.modulos = { ...(p.modulos || {}), contratos: p.modulos?.contratos || dar[c.nome] };
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_contratos_v2', ?)").run(new Date().toISOString());
}

// V2 Fase 1: módulo Processos e a ação "mudar prazo prometido" nos cargos que vieram com o ZapFlow.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_processos_v2'").get()) {
  const dar = { 'Gestor de unidade': [...ACOES], Atendente: ['ver', 'editar'], Vendedor: ['ver', 'criar', 'editar'], Financeiro: ['ver'] };
  for (const c of redeDb.prepare('SELECT id, nome, permissoes_json FROM rede_cargos WHERE criado_por IS NULL').all()) {
    if (!dar[c.nome]) continue;
    const p = JSON.parse(c.permissoes_json || '{}');
    p.modulos = { ...(p.modulos || {}), processos: p.modulos?.processos || dar[c.nome] };
    if (c.nome === 'Gestor de unidade') p.especiais = [...new Set([...(p.especiais || []), 'mudar_prazo_prometido'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_processos_v2', ?)").run(new Date().toISOString());
}

// V2 Fase 2: avisos gerais e transferência de clientes para o Gestor de unidade que veio com o ZapFlow.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargos_avisos_v2'").get()) {
  for (const c of redeDb.prepare("SELECT id, permissoes_json FROM rede_cargos WHERE criado_por IS NULL AND nome = 'Gestor de unidade'").all()) {
    const p = JSON.parse(c.permissoes_json || '{}');
    p.especiais = [...new Set([...(p.especiais || []), 'receber_avisos', 'transferir_clientes'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargos_avisos_v2', ?)").run(new Date().toISOString());
}

// Segurança do chat: falar com outras unidades virou permissão. O Gestor que veio com o ZapFlow ganha.
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'chat_entre_unidades_v2'").get()) {
  for (const c of redeDb.prepare("SELECT id, permissoes_json FROM rede_cargos WHERE criado_por IS NULL AND nome = 'Gestor de unidade'").all()) {
    const p = JSON.parse(c.permissoes_json || '{}');
    p.especiais = [...new Set([...(p.especiais || []), 'chat_entre_unidades'])];
    redeDb.prepare('UPDATE rede_cargos SET permissoes_json = ? WHERE id = ?').run(JSON.stringify(p), c.id);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('chat_entre_unidades_v2', ?)").run(new Date().toISOString());
}

// V2: o cargo pronto "Recepcionista" chega para quem já tinha os cargos de antes (uma vez só).
if (!redeDb.prepare("SELECT 1 FROM rede_migracoes WHERE nome = 'cargo_recepcionista_v2'").get()) {
  const m = MODELOS.find((x) => x.nome === 'Recepcionista');
  if (!redeDb.prepare("SELECT 1 FROM rede_cargos WHERE nome = 'Recepcionista' AND empresa_id IS NULL").get()) {
    const t = new Date().toISOString();
    redeDb.prepare('INSERT INTO rede_cargos (id, nome, icone, cor, descricao, permissoes_json, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(uid('cargo'), m.nome, m.icone, m.cor, m.descricao, JSON.stringify(m.permissoes), t, t);
  }
  redeDb.prepare("INSERT INTO rede_migracoes (nome, feita_em) VALUES ('cargo_recepcionista_v2', ?)").run(new Date().toISOString());
}

/** Limpa uma permissão vinda de fora: só módulos, ações, especiais e cards que existem. */
export function normalizarPermissoes(p = {}) {
  const modulos = {};
  for (const [mod, acoes] of Object.entries(p?.modulos || {})) {
    if (!IDS_MODULOS.has(mod) || !Array.isArray(acoes)) continue;
    const validas = ACOES.filter((a) => acoes.includes(a));
    // Quem cria, edita ou apaga precisa enxergar.
    if (validas.length && !validas.includes('ver')) validas.unshift('ver');
    if (validas.length) modulos[mod] = validas;
  }
  const especiais = [...new Set((p?.especiais || []).filter((e) => IDS_ESPECIAIS.has(e)))];
  const cards = [...new Set((p?.cards || []).filter((c) => IDS_CARDS.has(c)))];
  // Blocos da Minha mesa (tela inicial do cargo). Vazio = o padrão que sai das permissões.
  const mesa = [...new Set((Array.isArray(p?.mesa) ? p.mesa : []).filter((b) => IDS_MESA.has(b)))].slice(0, 12);
  // Alcance só para módulos que a pessoa vê e que aceitam alcance; "unidade" é o padrão e não é guardado.
  const alcance = {};
  for (const [mod, a] of Object.entries(p?.alcance || {})) {
    if (modulos[mod] && MODULOS_COM_ALCANCE.includes(mod) && (a === 'meus' || a === 'equipe')) alcance[mod] = a;
  }
  const nivelBruto = Number(p?.nivel);
  // Cargo sem nível (criado antes dos Cargos 2.0): quem gerencia equipe fica no topo, o resto no meio.
  const nivelSemDefinir = especiais.includes('gerenciar_equipe') ? 1 : NIVEL_PADRAO;
  const nivel = Number.isInteger(nivelBruto) && nivelBruto >= 1 && nivelBruto <= NIVEL_MAX ? nivelBruto : nivelSemDefinir;
  const verValores = p?.verValores !== false;
  return { modulos, especiais, cards, ...(mesa.length ? { mesa } : {}), alcance, nivel, verValores };
}

export function permissoesVazias() {
  return { modulos: {}, especiais: [], cards: [], alcance: {}, nivel: NIVEL_MAX + 1, verValores: false };
}

export function permissoesTotais() {
  return { modulos: tudo(), especiais: [...IDS_ESPECIAIS], cards: [...IDS_CARDS], alcance: {}, nivel: 0, verValores: true };
}

/**
 * Alcance efetivo no módulo: meus, equipe ou unidade.
 * As ações especiais antigas continuam valendo: "ver as conversas de todos" e
 * "ver toda a carteira" abrem a unidade inteira; sem a primeira, conversas é "meus".
 */
export function alcanceNoModulo(perm, modulo) {
  if (!perm || !MODULOS_COM_ALCANCE.includes(modulo)) return 'unidade';
  const esp = perm.especiais || [];
  if (modulo === 'conversas') {
    if (esp.includes('ver_todas_conversas')) return 'unidade';
    return perm.alcance?.conversas === 'equipe' ? 'equipe' : 'meus';
  }
  if (modulo === 'clientes' && esp.includes('ver_toda_carteira')) return 'unidade';
  return perm.alcance?.[modulo] || 'unidade';
}

export function unir(a, b) {
  const modulos = { ...a.modulos };
  for (const [m, acoes] of Object.entries(b.modulos)) modulos[m] = ACOES.filter((x) => (modulos[m] || []).includes(x) || acoes.includes(x));
  const mesa = [...new Set([...(a.mesa || []), ...(b.mesa || [])])];
  // Dois cargos na mesma unidade: vale o maior alcance de cada módulo (quem não restringe, libera).
  const alcance = {};
  for (const m of Object.keys(modulos)) {
    if (!MODULOS_COM_ALCANCE.includes(m)) continue;
    const de = (x) => (x.modulos[m] ? x.alcance?.[m] || 'unidade' : null);
    const maior = [de(a), de(b)].filter(Boolean).sort((x, y) => RANK_ALCANCE[y] - RANK_ALCANCE[x])[0];
    if (maior && maior !== 'unidade') alcance[m] = maior;
  }
  return {
    modulos,
    especiais: [...new Set([...a.especiais, ...b.especiais])],
    cards: [...new Set([...a.cards, ...b.cards])],
    ...(mesa.length ? { mesa } : {}),
    alcance,
    nivel: Math.min(a.nivel ?? NIVEL_MAX + 1, b.nivel ?? NIVEL_MAX + 1),
    verValores: Boolean(a.verValores || b.verValores),
  };
}

/** `a` cabe inteira dentro de `b`? (para ninguém dar a outro mais poder do que tem) */
export function contida(a, b) {
  for (const [m, acoes] of Object.entries(a.modulos)) if (acoes.some((x) => !(b.modulos[m] || []).includes(x))) return false;
  // Ninguém dá um alcance maior do que o seu, nem valores em R$ que não vê.
  for (const m of Object.keys(a.modulos)) if (RANK_ALCANCE[alcanceNoModulo(a, m)] > RANK_ALCANCE[alcanceNoModulo(b, m)]) return false;
  if (a.verValores && b.verValores === false) return false;
  return a.especiais.every((e) => b.especiais.includes(e)) && a.cards.every((c) => b.cards.includes(c));
}

/** Nível do cargo `a` fica abaixo de quem tem as permissões `b`? (1 é o topo) */
export function abaixoNaHierarquia(a, b) {
  return (a?.nivel ?? NIVEL_PADRAO) > (b?.nivel ?? NIVEL_MAX + 1);
}

export function lerCargo(id) {
  const c = redeDb.prepare('SELECT * FROM rede_cargos WHERE id = ?').get(String(id || ''));
  if (!c) return null;
  let p = {};
  try {
    p = JSON.parse(c.permissoes_json);
  } catch {}
  return { id: c.id, nome: c.nome, icone: c.icone, cor: c.cor, descricao: c.descricao, criadoPor: c.criado_por, empresaId: c.empresa_id || null, permissoes: normalizarPermissoes(p), criadoEm: c.criado_em, atualizadoEm: c.atualizado_em };
}

export function listarCargos() {
  return redeDb.prepare('SELECT id FROM rede_cargos ORDER BY nome').all().map((r) => lerCargo(r.id));
}

function ehDonoId(userId) {
  return Boolean(redeDb.prepare('SELECT dono FROM auth_users WHERE id = ?').get(userId)?.dono);
}

/** O que a pessoa pode fazer nesta unidade (união dos cargos que valem nela). */
export function permissoesNaUnidade(userId, unidadeId) {
  if (!userId) return permissoesVazias();
  if (ehDonoId(userId)) return permissoesTotais();
  const u = redeDb.prepare('SELECT empresa_id FROM rede_unidades WHERE id = ?').get(unidadeId);
  if (!u) return permissoesVazias();
  const linhas = redeDb
    .prepare(
      `SELECT cargo_id FROM rede_acessos
       WHERE user_id = ? AND ((tipo = 'unidade' AND alvo_id = ?) OR (tipo = 'empresa' AND alvo_id = ?))`
    )
    .all(userId, unidadeId, u.empresa_id);
  let p = permissoesVazias();
  for (const l of linhas) {
    const c = l.cargo_id ? lerCargo(l.cargo_id) : null;
    // Cargo de outra empresa não dá poder aqui, mesmo que tenha sido ligado por engano.
    if (c && (!c.empresaId || c.empresaId === u.empresa_id)) p = unir(p, c.permissoes);
  }
  return p;
}

export function pode(perm, modulo, acao = 'ver') {
  return Boolean(perm?.modulos?.[modulo]?.includes(acao));
}

export function temEspecial(perm, id) {
  return Boolean(perm?.especiais?.includes(id));
}

/**
 * Acesso total à unidade: vê todos os módulos e as conversas de todos.
 * Os segredos de integração (token do MCP, chaves de API, token do webhook) abrem
 * a unidade inteira sem passar pelo cargo; então só quem já vê tudo pode pegá-los.
 */
export function temAcessoTotal(perm) {
  return MODULOS.every((m) => pode(perm, m.id, 'ver')) && temEspecial(perm, 'ver_todas_conversas');
}
const ROTAS_DE_SEGREDO = [/^\/api\/mcp\//, /^\/api\/system\/keys(\/|$)/, /^\/api\/whatsapp\/webhook-info$/];

// ─── Rota → permissão ────────────────────────────────────────────────────────
// A primeira regra que casar vale. `especial` exige também a ação especial.
// 'base' = qualquer pessoa logada; 'rede' = as rotas da rede checam por conta própria.
const REGRAS = [
  [/^\/api\/(bootstrap|metrics\/unified|whatsapp\/status|voice\/status|health)$/, 'base'],
  [/^\/api\/uploads\/avatars\//, 'base'],
  [/^\/api\/rede(\/|$)/, 'rede'],
  [/^\/api\/v1(\/|$)/, 'base'],
  [/^\/api\/customers\/export\.csv$/, 'clientes', 'exportar'],
  [/^\/api\/tracking\/google-ads-offline\.csv$/, 'rastreamento', 'exportar'],
  [/^\/api\/whatsapp\/(connect|disconnect)$/, 'configuracoes', 'conectar_whatsapp'],
  [/^\/api\/whatsapp\/numeros\/[^/]+\/(conectar|desconectar)$/, 'configuracoes', 'conectar_whatsapp'],
  [/^\/api\/conversas(\/|$)/, 'conversas'],
  [/^\/api\/backup-unidade(\/|$)/, 'base'],
  [/^\/api\/mapa$/, 'clientes', 'ver_sala_ao_vivo'],
  [/^\/api\/mapa(\/|$)/, 'clientes'],
  [/^\/api\/(carteira|pos-venda)(\/|$)/, 'clientes'],
  [/^\/api\/(media|audio)\//, 'conversas'],
  [/^\/api\/contacts\/[^/]+\/(messages|send|send-audio|audio-upload|image-upload|pix|followup|automation|notas)/, 'conversas'],
  [/^\/api\/contacts\/[^/]+\/transferir(\/|$)/, 'clientes', 'transferir_clientes'],
  [/^\/api\/contacts\/[^/]+\/avaliacoes$/, 'clientes'],
  [/^\/api\/(contacts|customers)(\/|$)/, 'clientes'],
  [/^\/api\/(kanban|orders|funis)(\/|$)/, 'funil'],
  [/^\/api\/(proposals|doc-templates|documents)(\/|$)/, 'propostas'],
  [/^\/api\/contratos(\/|$)/, 'contratos'],
  [/^\/api\/negociacoes(\/|$)/, 'contratos'],
  [/^\/api\/avisos(\/|$)/, 'base'],
  [/^\/api\/(equipe|mesa)(\/|$)/, 'base'],
  [/^\/api\/perfil(\/|$)/, 'base'],
  // Padrões da empresa: as rotas checam por conta própria (dono, empresa inteira ou Configurações).
  [/^\/api\/padroes(\/|$)/, 'base'],
  [/^\/api\/gestao(\/|$)/, 'painel'],
  [/^\/api\/horas(\/|$)/, 'processos'],
  [/^\/api\/comissoes(\/|$)/, 'clientes'],
  [/^\/api\/pacotes(\/|$)/, 'clientes'],
  [/^\/api\/ajustes(\/|$)/, 'configuracoes'],
  [/^\/api\/(calendario|construtor)(\/|$)/, 'configuracoes'],
  [/^\/api\/campos\/cliente\//, 'clientes'],
  [/^\/api\/campos\/processo\//, 'processos'],
  [/^\/api\/campos\/contrato\//, 'contratos'],
  // Recursos do processo: comprar é do Catálogo e estoque; dinheiro (margem, parcelas, custos) é do Financeiro.
  [/^\/api\/processos\/[^/]+\/compras(\/|$)/, 'catalogo'],
  [/^\/api\/processos\/[^/]+\/dinheiro(\/|$)/, 'financeiro'],
  [/^\/api\/processos(\/|$)/, 'processos'],
  [/^\/api\/rastro\//, 'clientes'],
  [/^\/api\/(products|suppliers|catalog)(\/|$)/, 'catalogo'],
  [/^\/api\/(finance|expenses|daily-close)(\/|$)/, 'financeiro'],
  [/^\/api\/settings\/pix$/, 'financeiro'],
  // Credenciais e conexão do Google são da unidade inteira: quem mexe é Configurações.
  [/^\/api\/integrations\/google-calendar\/(config|auth-url|select-calendar|disconnect|sync)$/, 'configuracoes'],
  [/^\/api\/(meetings|integrations\/google-calendar)(\/|$)/, 'agenda'],
  [/^\/api\/tracking(\/|$)/, 'rastreamento'],
  [/^\/api\/consult(\/|$)/, 'consulta'],
  [/^\/api\/(agents|agent-skills|custom-tools|workflows|packs)(\/|$)/, 'agentes'],
  [/^\/api\/(settings|system|whatsapp|mcp|company-profile|voice)(\/|$)/, 'configuracoes'],
];

// POSTs que só consultam (não gravam nada): valem como "ver".
const POST_DE_LEITURA = [
  // Lançar as próprias horas e usar o cronômetro: basta ver processos (a rota confere de quem é).
  /^\/api\/horas(\/cronometro\/(iniciar|parar)|\/[^/]+\/cancelar)?$/,
  /^\/api\/gestao\/perguntar$/,
  /^\/api\/processos\/[^/]+\/resumo-ia$/,
  /^\/api\/consult$/,
  // O próprio histórico da Consulta (a rota só mexe nas consultas da pessoa).
  /^\/api\/consult\/chats(\/[^/]+\/(save|archive|unarchive))?$/,
  /^\/api\/packs\//,
  /^\/api\/tracking\/v3\/budget\/simulate$/,
  /^\/api\/(finance|tracking)\/v3\/imports\/preview$/,
  /^\/api\/agent-skills\/preview-github$/,
];

// DELETEs que só desfazem o que a própria pessoa escreveu: valem como "criar".
// A rota confere a autoria (a nota interna só some pela mão de quem escreveu ou de quem vê todas as conversas).
const DELETE_DA_PROPRIA_AUTORIA = [/^\/api\/contacts\/[^/]+\/notas\/[^/]+$/];
// DELETEs do que é só da pessoa (a rota confere): valem como "ver" do módulo.
const DELETE_DO_PROPRIO = [/^\/api\/consult\/chats\/[^/]+$/];
// POST que mexe num processo que já existe (andar etapa, prazo, entregável): pede "editar", não "criar".
const POST_DE_EDICAO = [/^\/api\/processos\/(?!modelos(\/|$))[^/]+\/.+/, /^\/api\/contacts\/[^/]+\/(transferir|funil|combinados|vendedor|frequencia|perdido|reativar)$/, /^\/api\/pos-venda\/[^/]+\/.+/, /^\/api\/carteira\/(recalcular|transferir)$/, /^\/api\/negociacoes\/[^/]+\/(enviar|decidir)$/, /^\/api\/contratos\/[^/]+\/(encerrar|renovar)$/, /^\/api\/comissoes\/(pagar|[^/]+\/cancelar)$/, /^\/api\/pacotes\/(usos\/)?[^/]+\/(usar|cancelar|desfazer)$/];

const ACAO_DO_METODO = { GET: 'ver', HEAD: 'ver', POST: 'criar', PUT: 'editar', PATCH: 'editar', DELETE: 'apagar' };

/** Qual permissão uma requisição exige: { modulo, acao, especial } ou null se a rota não está no mapa. */
const GET_DE_EDICAO = [/^\/api\/integrations\/google-calendar\/auth-url$/];

export function permissaoDaRota(metodo, caminho) {
  const p = String(caminho || '').toLowerCase();
  for (const [re, modulo, especial] of REGRAS) {
    if (!re.test(p)) continue;
    let acao = ACAO_DO_METODO[String(metodo).toUpperCase()] || 'ver';
    // GET que começa uma conexão (gera o "state" do OAuth) vale como editar.
    if (acao === 'ver' && GET_DE_EDICAO.some((r) => r.test(p))) acao = 'editar';
    if (acao === 'criar' && POST_DE_LEITURA.some((r) => r.test(p))) acao = 'ver';
    else if (acao === 'criar' && POST_DE_EDICAO.some((r) => r.test(p))) acao = 'editar';
    if (acao === 'apagar' && DELETE_DA_PROPRIA_AUTORIA.some((r) => r.test(p))) acao = 'criar';
    else if (acao === 'apagar' && DELETE_DO_PROPRIO.some((r) => r.test(p))) acao = 'ver';
    return { modulo, acao, especial: especial || null };
  }
  return null;
}

/**
 * Filtro do servidor. Vem depois do login e da escolha de unidade.
 * Dono e integrações (token) passam direto. Rota sem regra: recusada para quem
 * não é dono (nada fica liberado por esquecimento).
 */
export function exigirPermissaoMiddleware(req, res, next) {
  const caminho = req.path.toLowerCase();
  if (!caminho.startsWith('/api/') || req.authType !== 'session' || !req.authUser) return next();
  if (/^\/api\/auth\//.test(caminho)) return next();
  const perm = permissoesNaUnidade(req.authUser.id, req.unidadeId);
  req.permissoes = perm;
  if (ehDonoId(req.authUser.id)) return next();
  const exigida = permissaoDaRota(req.method, caminho);
  if (!exigida) {
    req.negadoPor = 'rota sem permissão definida';
    return res.status(403).json({ error: 'Seu cargo não dá acesso a isto.', code: 'SEM_PERMISSAO' });
  }
  req.permissaoExigida = exigida;
  if (ROTAS_DE_SEGREDO.some((r) => r.test(caminho)) && (!temAcessoTotal(perm) || (req.verComoPor && !ehDonoId(req.verComoPor.id)))) {
    req.negadoPor = 'segredo de integração';
    return res.status(403).json({ error: 'Tokens e chaves de integração abrem a unidade inteira: só o dono ou quem tem acesso total.', code: 'SEM_PERMISSAO' });
  }
  if (exigida.modulo === 'base' || exigida.modulo === 'rede') return next();
  if (!pode(perm, exigida.modulo, exigida.acao) || (exigida.especial && !temEspecial(perm, exigida.especial))) {
    req.negadoPor = `${exigida.modulo}:${exigida.acao}${exigida.especial ? `+${exigida.especial}` : ''}`;
    return res.status(403).json({ error: 'Seu cargo não dá acesso a isto.', code: 'SEM_PERMISSAO', exige: exigida });
  }
  return next();
}

// ─── Carga inicial da tela ───────────────────────────────────────────────────
// O /api/bootstrap traz tudo de uma vez. O que o cargo não pode ver sai zerado,
// mantendo o formato (listas vazias, números zerados) para a tela não quebrar.
function zerar(v) {
  if (Array.isArray(v)) return [];
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, zerar(x)]));
  if (typeof v === 'number') return 0;
  if (typeof v === 'string') return '';
  if (typeof v === 'boolean') return false;
  return v;
}

const CHAVES_DO_BOOTSTRAP = {
  contacts: ['conversas', 'clientes', 'funil'],
  products: ['catalogo', 'propostas', 'funil'],
  proposals: ['propostas'],
  meetings: ['agenda'],
  suppliers: ['catalogo'],
  orders: ['funil', 'financeiro'],
  expenses: ['financeiro'],
  dailyClose: ['financeiro'],
  pixConfig: ['financeiro'],
  kanbanHistory: ['funil'],
  agents: ['agentes', 'conversas'],
  workflows: ['agentes'],
  customTools: ['agentes'],
  importedAgentSkills: ['agentes'],
  aiConfig: ['configuracoes'],
  mcp: ['configuracoes'],
  voiceConfig: ['configuracoes'],
};

export function filtrarBootstrap(dados, perm) {
  if (!perm) return dados;
  const ve = (mods) => mods.some((m) => pode(perm, m, 'ver'));
  const out = { ...dados };
  for (const [chave, mods] of Object.entries(CHAVES_DO_BOOTSTRAP)) if (chave in out && !ve(mods)) out[chave] = zerar(out[chave]);
  if (out.mcp && !temAcessoTotal(perm)) out.mcp = { ...out.mcp, token: '' };
  if (out.unifiedMetrics && !pode(perm, 'financeiro', 'ver')) {
    out.unifiedMetrics = { ...out.unifiedMetrics };
    for (const k of ['finance', 'byContactFinancial', 'byOrderFinancial']) if (k in out.unifiedMetrics) out.unifiedMetrics[k] = zerar(out.unifiedMetrics[k]);
    if (out.unifiedMetrics.sidebar) out.unifiedMetrics.sidebar = { ...out.unifiedMetrics.sidebar, financeAlerts: 0 };
  }
  return out;
}

export function filtrarMetricas(metricas, perm) {
  return filtrarBootstrap({ unifiedMetrics: metricas }, perm).unifiedMetrics;
}
