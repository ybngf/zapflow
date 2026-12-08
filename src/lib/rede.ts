// Estado da rede (empresas, unidades e a unidade aberta agora), compartilhado
// entre o seletor da barra lateral e a tela Rede.
import { useSyncExternalStore } from 'react';
import { definirValoresOcultos } from './valores';

export type Unidade = {
  id: string;
  empresaId: string;
  nome: string;
  principal: boolean;
  cep: string;
  endereco: string;
  cidade: string;
  uf: string;
  lat: number | null;
  lng: number | null;
  raioKm: number;
  gestorUserId: string | null;
  status: 'ativa' | 'arquivada';
  criadoEm: string;
};

export type Empresa = {
  id: string;
  nome: string;
  segmento: string;
  cor: string;
  icone: string;
  status: string;
  criadoEm: string;
  unidades: Unidade[];
};

export type EstadoRede = {
  carregado: boolean;
  dono: boolean;
  unidadeAtual: Unidade | null;
  empresaAtual: Omit<Empresa, 'unidades'> | null;
  empresas: Empresa[];
};

let estado: EstadoRede = { carregado: false, dono: false, unidadeAtual: null, empresaAtual: null, empresas: [] };
const ouvintes = new Set<() => void>();

function publicar(novo: EstadoRede) {
  estado = novo;
  ouvintes.forEach((f) => f());
}

export async function carregarRede(): Promise<EstadoRede> {
  const r = await fetch('/api/rede');
  if (!r.ok) throw new Error('Não foi possível carregar a rede.');
  const j = await r.json();
  publicar({ carregado: true, dono: Boolean(j.dono), unidadeAtual: j.unidadeAtual, empresaAtual: j.empresaAtual, empresas: j.empresas || [] });
  return estado;
}

export function useRede(): EstadoRede {
  return useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => estado
  );
}

/** Troca de unidade e recarrega a página: nada da unidade anterior fica na tela. */
/** Entra na unidade. `aba` abre direto numa tela dela (ex.: 'cash' para o Financeiro). */
export async function abrirUnidade(unidadeId: string, aba?: string) {
  const r = await fetch('/api/rede/unidade-atual', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ unidadeId }),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.error || 'Não foi possível abrir a unidade.');
  }
  // Abrir uma unidade é entrar no ambiente dela (e não na Central nem na escolha).
  definirEntrada('empresa');
  // A aba aberta era da unidade anterior (ou da Equipe): a nova começa do começo.
  try {
    const url = new URL(window.location.href);
    if (aba) url.searchParams.set('tab', aba);
    else url.searchParams.delete('tab');
    window.history.replaceState(null, '', url.toString());
  } catch {}
  window.location.reload();
}

// ─── Ver como (só leitura) ───────────────────────────────────────────────────
const CHAVE_VOLTA_VER_COMO = 'zf-ver-como-volta';

/** Liga o "ver como" e abre a primeira unidade da pessoa. */
export async function iniciarVerComo(userId: string) {
  const r = await fetch('/api/rede/ver-como', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Não foi possível ver como essa pessoa.');
  try {
    sessionStorage.setItem(CHAVE_VOLTA_VER_COMO, JSON.stringify({ entrada: entradaDaSessao(), url: window.location.href }));
  } catch {}
  if (j.unidades?.[0]) await abrirUnidade(j.unidades[0], 'mesa');
  else window.location.reload();
}

/** Desliga e volta para onde estava antes. */
export async function sairDoVerComo() {
  await fetch('/api/rede/ver-como', { method: 'DELETE' }).catch(() => {});
  let volta: { entrada: Entrada | null; url: string } | null = null;
  try {
    volta = JSON.parse(sessionStorage.getItem(CHAVE_VOLTA_VER_COMO) || 'null');
    sessionStorage.removeItem(CHAVE_VOLTA_VER_COMO);
  } catch {}
  definirEntrada(volta?.entrada || null);
  if (volta?.url) window.location.href = volta.url;
  else window.location.reload();
}

const CHAVE_ENTRAR = 'zf-entrar-operacao';

/**
 * Entra na operação de uma unidade a partir do mapa. Se for a unidade aberta,
 * só troca de tela; se for outra, troca de unidade (a página recarrega) e,
 * quando voltar, o App abre direto dentro da operação.
 */
export async function entrarNaOperacao(unidadeId: string, unidadeAtualId: string | null | undefined, abrirAqui: () => void) {
  if (!unidadeAtualId || unidadeId === unidadeAtualId) return abrirAqui();
  try {
    sessionStorage.setItem(CHAVE_ENTRAR, '1');
  } catch {}
  await abrirUnidade(unidadeId);
}

const CHAVE_CONVERSA = 'zf-abrir-conversa';

/**
 * Abre uma conversa de qualquer unidade (a partir da fila da rede). Na unidade
 * aberta, só troca de tela; em outra, troca de unidade e, quando a página
 * voltar, o App abre a conversa.
 */
export async function abrirConversaNaUnidade(unidadeId: string, contatoId: string, abrirAqui: (contatoId: string) => void) {
  if (unidadeId === estado.unidadeAtual?.id) return abrirAqui(contatoId);
  try {
    sessionStorage.setItem(CHAVE_CONVERSA, contatoId);
  } catch {}
  await abrirUnidade(unidadeId);
}

/** Lê (e apaga) a conversa pedida antes de trocar de unidade. */
export function conversaPedida(): string | null {
  try {
    const id = sessionStorage.getItem(CHAVE_CONVERSA);
    sessionStorage.removeItem(CHAVE_CONVERSA);
    return id;
  } catch {
    return null;
  }
}

/** Lê (e apaga) o pedido de abrir direto dentro da operação depois de trocar de unidade. */
export function pediuEntrarNaOperacao(): boolean {
  try {
    const sim = sessionStorage.getItem(CHAVE_ENTRAR) === '1';
    sessionStorage.removeItem(CHAVE_ENTRAR);
    return sim;
  } catch {
    return false;
  }
}

/**
 * Pixels, links curtos e webhooks chegam sem login. Fora da unidade principal,
 * a URL precisa dizer de qual unidade é (?u=).
 */
export function comUnidade(url: string): string {
  const u = estado.unidadeAtual;
  if (!u || u.principal) return url;
  return `${url}${url.includes('?') ? '&' : '?'}u=${encodeURIComponent(u.id)}`;
}

export async function chamarRede<T = any>(caminho: string, metodo: 'POST' | 'PATCH' | 'PUT' | 'DELETE', corpo?: unknown): Promise<T> {
  const r = await fetch(caminho, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Não foi possível salvar.');
  return j as T;
}

// ─── O que eu posso na unidade aberta (cargo) ──────────────────────────────
export type Acao = 'ver' | 'criar' | 'editar' | 'apagar';
export type Alcance = 'meus' | 'equipe' | 'unidade';
export type Permissoes = {
  modulos: Record<string, Acao[]>;
  especiais: string[];
  cards: string[];
  mesa?: string[];
  /** Por módulo: de quem a pessoa vê os registros. Ausente = a unidade toda. */
  alcance?: Record<string, Alcance>;
  /** Nível na hierarquia (1 é o topo). Só mexe em quem está abaixo. */
  nivel?: number;
  /** Vê valores em R$? */
  verValores?: boolean;
};
export type CatalogoPermissoes = {
  modulos: { id: string; nome: string }[];
  acoes: Acao[];
  especiais: { id: string; nome: string }[];
  cards: { id: string; nome: string; exige: string | null }[];
  icones: string[];
  modulosComAlcance?: string[];
  nivelMax?: number;
};
export type EstadoEu = {
  carregado: boolean;
  dono: boolean;
  pessoa: { id: string; nome: string; email: string; foto?: string | null } | null;
  permissoes: Permissoes;
  /** "Ver como" ligado: a tela é a desta pessoa, só leitura; `por` é quem está olhando. */
  verComo?: { id: string; nome: string; email: string; por: { id: string; nome: string } } | null;
  /** Alcance efetivo por módulo (já com as ações especiais antigas). */
  alcance: Record<string, Alcance>;
  gerenciaEquipe: boolean;
  verAuditoria: boolean;
  unidadesGeridas: string[];
  catalogo: CatalogoPermissoes | null;
};

let eu: EstadoEu = {
  carregado: false,
  dono: false,
  pessoa: null,
  permissoes: { modulos: {}, especiais: [], cards: [] },
  alcance: {},
  gerenciaEquipe: false,
  verAuditoria: false,
  unidadesGeridas: [],
  catalogo: null,
};
const ouvintesEu = new Set<() => void>();

export async function carregarEu(): Promise<EstadoEu> {
  const r = await fetch('/api/rede/eu');
  if (!r.ok) throw new Error('Não foi possível carregar suas permissões.');
  const j = await r.json();
  eu = { carregado: true, dono: j.dono, pessoa: j.pessoa, permissoes: j.permissoes, alcance: j.alcance || {}, verComo: j.verComo || null, gerenciaEquipe: j.gerenciaEquipe, verAuditoria: j.verAuditoria, unidadesGeridas: j.unidadesGeridas || [], catalogo: j.catalogo };
  definirValoresOcultos(!eu.dono && eu.permissoes?.verValores === false);
  ouvintesEu.forEach((f) => f());
  return eu;
}

export function useEu(): EstadoEu {
  return useSyncExternalStore(
    (f) => {
      ouvintesEu.add(f);
      return () => ouvintesEu.delete(f);
    },
    () => eu
  );
}

/** Enquanto as permissões não chegaram, nada é escondido (o servidor recusa o que não pode de qualquer jeito). */
export function podeNoCargo(e: EstadoEu, modulo: string, acao: Acao = 'ver'): boolean {
  if (!e.carregado || e.dono) return true;
  return Boolean(e.permissoes.modulos[modulo]?.includes(acao));
}

/** O cargo tem a ação especial? (dono sempre; enquanto não carregou, não esconde.) */
export function temEspecialNoCargo(e: EstadoEu, id: string): boolean {
  if (!e.carregado || e.dono) return true;
  return (e.permissoes.especiais || []).includes(id);
}

/** Vê valores em R$? (dono sempre; enquanto não carregou, não esconde: o servidor já zera.) */
export function veValores(e: EstadoEu): boolean {
  if (!e.carregado || e.dono) return true;
  return e.permissoes.verValores !== false;
}

export function veCard(e: EstadoEu, card: string, exige: string | null): boolean {
  if (!e.carregado || e.dono) return true;
  return e.permissoes.cards.includes(card) && (!exige || podeNoCargo(e, exige));
}

// ─── Como a pessoa entrou: escolha, Central (dono com várias unidades) ou empresa ───
export type Entrada = 'escolher' | 'central' | 'empresa';
const CHAVE_ENTRADA = 'zf-entrada';
const CHAVE_LEMBRAR = 'zf-entrada-lembrada';

/** Entrada desta aba (vale até fechar a aba ou sair da conta). */
export function entradaDaSessao(): Entrada | null {
  try {
    return (sessionStorage.getItem(CHAVE_ENTRADA) as Entrada) || null;
  } catch {
    return null;
  }
}
export function definirEntrada(e: Entrada | null) {
  try {
    if (e) sessionStorage.setItem(CHAVE_ENTRADA, e);
    else sessionStorage.removeItem(CHAVE_ENTRADA);
  } catch {}
}
/** Escolha lembrada neste computador ("sempre entrar assim"). */
export function entradaLembrada(): 'central' | 'empresa' | null {
  try {
    return (localStorage.getItem(CHAVE_LEMBRAR) as 'central' | 'empresa') || null;
  } catch {
    return null;
  }
}
export function lembrarEntrada(e: 'central' | 'empresa' | null) {
  try {
    if (e) localStorage.setItem(CHAVE_LEMBRAR, e);
    else localStorage.removeItem(CHAVE_LEMBRAR);
  } catch {}
}
