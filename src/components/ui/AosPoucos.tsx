// Listas longas desenhadas aos poucos. Com 10 mil clientes, desenhar tudo de uma vez travava
// o navegador (o Funil levava 90 s para abrir). A busca e os filtros continuam valendo para a
// lista inteira; a tela só desenha um pedaço e traz mais quando a pessoa chega no fim.
import React, { useEffect, useRef, useState } from 'react';

export function useAosPoucos<T>(lista: T[], passo = 60, reiniciarCom: unknown[] = []) {
  const [n, setN] = useState(passo);
  // Filtro ou busca novos: volta para o começo.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setN(passo), reiniciarCom);
  return {
    itens: lista.length > n ? lista.slice(0, n) : lista,
    total: lista.length,
    resta: Math.max(0, lista.length - n),
    mais: () => setN((x) => x + passo),
    passo,
  };
}

/** Rodapé "mostrar mais": também carrega sozinho quando aparece na tela (rolagem infinita). */
export function MaisItens({ resta, total, passo, onMais, compacto }: { resta: number; total: number; passo: number; onMais: () => void; compacto?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !resta || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && onMais(), { rootMargin: '400px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [resta, onMais]);
  if (!resta) return null;
  return (
    <button ref={ref} type="button" className={`aos-poucos ${compacto ? 'is-compacto' : ''}`} onClick={onMais}>
      Mostrar mais {Math.min(passo, resta).toLocaleString('pt-BR')}
      <small>
        {(total - resta).toLocaleString('pt-BR')} de {total.toLocaleString('pt-BR')}
      </small>
    </button>
  );
}
