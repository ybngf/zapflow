/**
 * Animações do ZapFlow: só nos momentos raros (entrada depois do login, troca entre CRM e Central,
 * onboarding). Nada no que a pessoa faz o dia inteiro.
 *
 * A pessoa desliga em Perfil › Aparência (vale para este aparelho). Se o sistema operacional pede
 * menos movimento, ficam desligadas sem ela precisar fazer nada.
 */
import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

const CHAVE = 'zapflow-animacoes';
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

function lerEscolha(): boolean {
  try {
    return localStorage.getItem(CHAVE) !== 'desligadas';
  } catch {
    return true;
  }
}

const pedeMenosMovimento = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A escolha da pessoa (o botão em Aparência). */
export const escolhaDeAnimacoes = lerEscolha;

/** Se as animações tocam agora: a escolha da pessoa e o pedido do sistema operacional. */
export function animacoesLigadas(): boolean {
  return lerEscolha() && !pedeMenosMovimento();
}

function aplicarNoDocumento() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.animacoes = animacoesLigadas() ? 'ligadas' : 'desligadas';
}
aplicarNoDocumento();
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => {
    aplicarNoDocumento();
    avisar();
  });
}

export function definirAnimacoes(ligadas: boolean) {
  try {
    localStorage.setItem(CHAVE, ligadas ? 'ligadas' : 'desligadas');
  } catch {}
  aplicarNoDocumento();
  avisar();
}

const assinar = (f: () => void) => {
  ouvintes.add(f);
  return () => ouvintes.delete(f);
};

/** { escolha, ligadas, sistemaPedeMenos } para a tela de Aparência. */
export function useAnimacoes() {
  const escolha = useSyncExternalStore(assinar, lerEscolha, () => true);
  const sistemaPedeMenos = useSyncExternalStore(assinar, pedeMenosMovimento, () => false);
  return { escolha, ligadas: escolha && !sistemaPedeMenos, sistemaPedeMenos };
}

/**
 * Troca de ambiente (CRM ↔ Central) com transição do navegador. Sem suporte ou com as animações
 * desligadas, troca na hora. `direcao` escolhe o movimento: subir para a Central, descer para a empresa.
 */
export function trocarDeAmbiente(direcao: 'para-central' | 'para-empresa', trocar: () => void) {
  const doc = document as Document & { startViewTransition?: (f: () => void) => { finished: Promise<void> } };
  if (!animacoesLigadas() || typeof doc.startViewTransition !== 'function') {
    trocar();
    return;
  }
  document.documentElement.dataset.troca = direcao;
  const t = doc.startViewTransition(() => flushSync(trocar));
  t.finished.finally(() => {
    if (document.documentElement.dataset.troca === direcao) delete document.documentElement.dataset.troca;
  });
}

// ── Boas-vindas depois do login ──────────────────────────────────────────────
// O login pede (pedirBoasVindas), o App avisa quando a tela de baixo já está pronta (telaPronta),
// e a camada sai (sairBoasVindas) quando as duas coisas aconteceram e o tempo mínimo passou.

type FaseBoasVindas = 'desligada' | 'mostrando' | 'saindo';
// pronta = o App já tem a tela e nenhuma tela de baixo está segurando (carregando os próprios dados).
// cortina = id do usuário que ainda vai ver uma tela de momento (as novidades ou a primeira conta): ela fica
// na frente e o painel espera para entrar. cortinaTela diz qual das duas.
export type TelaDeMomento = 'novidades' | 'primeira-conta';
type EstadoBoasVindas = {
  fase: FaseBoasVindas;
  nome: string;
  pronta: boolean;
  appPronto: boolean;
  segurando: number;
  cortina: string | null;
  cortinaTela: TelaDeMomento;
};
let boasVindas: EstadoBoasVindas = { fase: 'desligada', nome: '', pronta: false, appPronto: false, segurando: 0, cortina: null, cortinaTela: 'novidades' };
const ouvintesBV = new Set<() => void>();
const mudarBV = (e: Partial<EstadoBoasVindas>) => {
  const n = { ...boasVindas, ...e };
  n.pronta = n.appPronto && n.segurando === 0;
  boasVindas = n;
  ouvintesBV.forEach((f) => f());
};

export function pedirBoasVindas(nome: string) {
  if (!animacoesLigadas()) return;
  entradaTocada = false;
  mudarBV({ fase: 'mostrando', nome: String(nome || '').trim().split(/\s+/)[0] || '', appPronto: false });
}
export function telaPronta() {
  if (boasVindas.fase === 'mostrando' && !boasVindas.appPronto) mudarBV({ appPronto: true });
}
/** A tela que busca os próprios dados (Minha mesa, Início da Central) segura a camada enquanto carrega. */
export function useSegurarBoasVindas(carregando: boolean) {
  useLayoutEffect(() => {
    if (!carregando) return;
    mudarBV({ segurando: boasVindas.segurando + 1 });
    return () => mudarBV({ segurando: Math.max(0, boasVindas.segurando - 1) });
  }, [carregando]);
}
/** As novidades (ou a primeira conta) entram entre o login e o painel: o painel monta por baixo, mas só entra quando elas saem. */
export function fecharCortina(usuarioId: string, tela: TelaDeMomento = 'novidades') {
  mudarBV({ cortina: usuarioId, cortinaTela: tela });
}
export function abrirCortina() {
  if (boasVindas.cortina !== null) mudarBV({ cortina: null });
}
export function sairBoasVindas() {
  if (boasVindas.fase === 'mostrando') mudarBV({ fase: 'saindo' });
}
export function encerrarBoasVindas() {
  if (boasVindas.fase !== 'desligada') mudarBV({ fase: 'desligada', appPronto: false });
}
const assinarBV = (f: () => void) => {
  ouvintesBV.add(f);
  return () => ouvintesBV.delete(f);
};
export function useBoasVindas(): EstadoBoasVindas {
  return useSyncExternalStore(assinarBV, () => boasVindas, () => boasVindas);
}

// ── Entrada da primeira tela ─────────────────────────────────────────────────
// A primeira tela que aparece no carregamento (painel, Central ou escolha) entra em sequência.
// As trocas seguintes ficam com a transição de ambiente, sem repetir a entrada.
let entradaTocada = false;
const DURACAO_ENTRADA_MS = 1500;

/** true durante a entrada da tela; espera as boas-vindas começarem a sair e as novidades fecharem. */
export function useEntradaDaTela(naTela = true): boolean {
  const { fase, cortina } = useBoasVindas();
  const [entra, setEntra] = useState(false);
  // useLayoutEffect: a classe entra antes da primeira pintura, sem piscar o conteúdo.
  useLayoutEffect(() => {
    if (!naTela || entradaTocada || fase === 'mostrando' || cortina) return;
    entradaTocada = true;
    if (!animacoesLigadas()) return;
    setEntra(true);
    // Sem limpeza: no StrictMode o efeito roda duas vezes e a segunda volta já sai no começo.
    window.setTimeout(() => setEntra(false), DURACAO_ENTRADA_MS);
  }, [fase, naTela, cortina]);
  return entra;
}
