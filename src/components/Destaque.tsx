import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { Mascote } from './Mascote';

/**
 * Destaque no botão de verdade: depois que a primeira conta mostra a foto de onde clicar, o anel
 * aparece em volta do próprio botão do painel, com um balão do bonequinho. O botão continua
 * clicável (o anel não pega clique). Os alvos têm `data-guia="..."` no App e nas telas.
 */
export type Destaque = {
  /** Identifica o passo (o App usa para saber o que vem depois). */
  id: string;
  /** Valor de data-guia do botão. */
  alvo: string;
  titulo: string;
  texto: string;
  acao?: { rotulo: string; fazer: () => void };
  /** Ao clicar no botão destacado: some de vez (padrão) ou só se esconde e segue esperando o App. */
  aoClicar?: 'fecha' | 'espera';
};

type Estado = { atual: Destaque | null; escondido: boolean };
let estado: Estado = { atual: null, escondido: false };
const ouvintes = new Set<() => void>();
const publicar = (n: Estado) => {
  estado = n;
  ouvintes.forEach((f) => f());
};

export function mostrarDestaque(d: Destaque) {
  publicar({ atual: d, escondido: false });
}
export function fecharDestaque() {
  if (estado.atual) publicar({ atual: null, escondido: false });
}
/** O passo que está valendo (mesmo escondido, esperando o próximo). */
export function destaqueAtual(): string | null {
  return estado.atual?.id || null;
}
const useEstado = () =>
  useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => estado
  );

type Caixa = { x: number; y: number; w: number; h: number };
const MARGEM = 6;
/** Uma janela por cima (assistente, novidades): o balão espera ela fechar e o Esc é dela. */
const temJanelaAberta = () => Boolean(document.querySelector('[aria-modal="true"]'));
const LARGURA_BALAO = 300;

export function DestaqueNaTela() {
  const { atual, escondido } = useEstado();
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  const balao = useRef<HTMLDivElement | null>(null);
  const [alturaBalao, setAlturaBalao] = useState(150);

  // Segue o botão enquanto a tela muda (rolagem, menu abrindo, tela carregando depois).
  useEffect(() => {
    if (!atual || escondido) {
      setCaixa(null);
      return;
    }
    let quadro = 0;
    let ultima = '';
    let rolou = false;
    // O botão não apareceu (outra tela, sem permissão): a dica desiste, para não surgir fora de hora depois.
    let desiste = Date.now() + 8000;
    const medir = () => {
      const janela = temJanelaAberta();
      if (janela) desiste = Date.now() + 8000;
      const el = janela ? null : document.querySelector<HTMLElement>(`[data-guia="${CSS.escape(atual.alvo)}"]`);
      const r = el && !el.hidden ? el.getBoundingClientRect() : null;
      const nova = r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
      const chave = nova ? `${Math.round(nova.x)},${Math.round(nova.y)},${Math.round(nova.w)},${Math.round(nova.h)}` : '';
      if (chave !== ultima) {
        ultima = chave;
        setCaixa(nova);
        // Rola até o botão só na primeira vez que ele aparece (depois a pessoa rola à vontade).
        if (nova && el && !rolou) {
          rolou = true;
          el.scrollIntoView?.({ block: 'nearest' });
        }
      }
      if (!rolou && Date.now() > desiste) {
        fecharDestaque();
        return;
      }
      quadro = requestAnimationFrame(medir);
    };
    medir();
    return () => cancelAnimationFrame(quadro);
  }, [atual, escondido]);

  // Clique no botão destacado: o anel sai (a pessoa achou), e o App decide o que vem depois.
  useEffect(() => {
    if (!atual || escondido) return;
    const clique = (e: MouseEvent) => {
      const alvo = (e.target as HTMLElement | null)?.closest?.(`[data-guia="${CSS.escape(atual.alvo)}"]`);
      if (!alvo) return;
      if (atual.aoClicar === 'espera') publicar({ atual, escondido: true });
      else fecharDestaque();
    };
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && !temJanelaAberta() && fecharDestaque();
    document.addEventListener('click', clique, true);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('click', clique, true);
      document.removeEventListener('keydown', tecla);
    };
  }, [atual, escondido]);

  useLayoutEffect(() => {
    if (balao.current) setAlturaBalao(balao.current.offsetHeight);
  }, [atual, caixa]);

  if (!atual || escondido || !caixa) return null;

  // O balão fica à direita do botão (menu lateral) ou embaixo dele, sempre dentro da tela.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cabeDoLado = caixa.x + caixa.w + 22 + LARGURA_BALAO < vw - 12;
  const lado = cabeDoLado ? 'direita' : 'baixo';
  const left = cabeDoLado ? caixa.x + caixa.w + 22 : Math.min(Math.max(12, caixa.x + caixa.w - LARGURA_BALAO), vw - LARGURA_BALAO - 12);
  const topCru = cabeDoLado ? caixa.y + caixa.h / 2 - 34 : caixa.y + caixa.h + 16;
  const top = Math.min(Math.max(12, topCru), vh - alturaBalao - 12);

  return (
    <div className="dq" aria-live="polite">
      <span
        className="dq-anel"
        aria-hidden="true"
        style={{ left: caixa.x - MARGEM, top: caixa.y - MARGEM, width: caixa.w + MARGEM * 2, height: caixa.h + MARGEM * 2 }}
      />
      <div ref={balao} key={atual.id} className={`dq-balao is-${lado}`} style={{ left, top, width: LARGURA_BALAO }} role="dialog" aria-label={atual.titulo}>
        <span className="dq-boneco" aria-hidden="true">
          <Mascote pose="aponta" tamanho={46} seguirMouse={false} />
        </span>
        <div className="dq-corpo">
          <strong>{atual.titulo}</strong>
          <p>{atual.texto}</p>
          {atual.acao && (
            <button
              type="button"
              className="dq-acao"
              onClick={() => {
                const f = atual.acao!.fazer;
                fecharDestaque();
                f();
              }}
            >
              {atual.acao.rotulo} <ArrowRight size={15} />
            </button>
          )}
        </div>
        <button type="button" className="dq-fechar" aria-label="Fechar a dica" onClick={fecharDestaque}>
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
