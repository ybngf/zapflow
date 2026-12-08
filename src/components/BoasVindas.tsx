import { useEffect, useRef, useState } from 'react';
import { encerrarBoasVindas, sairBoasVindas, useBoasVindas, useSegurarBoasVindas } from '../lib/animacoes';
import { Mascote } from './Mascote';

// Tempo mínimo na tela (para a animação terminar) e máximo (nunca prende ninguém).
const MINIMO_MS = 1100;
const MAXIMO_MS = 6000;
const SAIDA_MS = 420;

/**
 * Camada de boas-vindas logo depois do login: logo, "Olá, Nome" e uma linha andando enquanto o
 * painel carrega por baixo. Some quando o painel está pronto; um clique ou uma tecla pula.
 */
export function BoasVindas() {
  const { fase, nome, pronta } = useBoasVindas();
  const ativa = fase !== 'desligada';
  const saindo = fase === 'saindo';
  const inicio = useRef(0);

  useEffect(() => {
    if (!ativa) return;
    inicio.current = Date.now();
    const teto = window.setTimeout(sairBoasVindas, MAXIMO_MS);
    return () => window.clearTimeout(teto);
  }, [ativa]);

  useEffect(() => {
    if (!ativa || !pronta) return;
    const falta = Math.max(0, MINIMO_MS - (Date.now() - inicio.current));
    const t = window.setTimeout(sairBoasVindas, falta);
    return () => window.clearTimeout(t);
  }, [ativa, pronta]);

  useEffect(() => {
    if (!saindo) return;
    const t = window.setTimeout(encerrarBoasVindas, SAIDA_MS);
    return () => window.clearTimeout(t);
  }, [saindo]);

  useEffect(() => {
    if (!ativa) return;
    window.addEventListener('keydown', sairBoasVindas);
    return () => window.removeEventListener('keydown', sairBoasVindas);
  }, [ativa]);

  if (!ativa) return null;
  const palavras = (nome ? `Olá, ${nome}` : 'Olá').split(' ');
  return (
    <div className={`bv ${saindo ? 'is-saindo' : ''}`} role="status" aria-live="polite" aria-label={palavras.join(' ')} onClick={sairBoasVindas}>
      <div className="bv-aurora" aria-hidden="true">
        <i className="bv-mancha bv-mancha-1" />
        <i className="bv-mancha bv-mancha-2" />
        <i className="bv-mancha bv-mancha-3" />
      </div>
      <div className="bv-pontos" aria-hidden="true" />
      <div className="bv-centro">
        <div className="bv-boneco">
          <Mascote pose="acena" tamanho={132} className="entra" />
        </div>
        <div className="bv-ola" aria-hidden="true">
          {palavras.map((p, i) => (
            <span key={i} className="bv-palavra" style={{ ['--i' as string]: i }}>
              <span>{p}</span>
            </span>
          ))}
        </div>
        <FraseQueTroca />
        <span className="bv-trilho" aria-hidden="true">
          <i />
        </span>
      </div>
    </div>
  );
}

const FRASES = ['Abrindo sua operação', 'Buscando suas conversas', 'Montando sua mesa', 'Quase lá'];

/** A frase de baixo muda enquanto carrega (para na última). */
function FraseQueTroca() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (i >= FRASES.length - 1) return;
    const t = window.setTimeout(() => setI(i + 1), 1100);
    return () => window.clearTimeout(t);
  }, [i]);
  return (
    <p className="bv-sub" aria-hidden="true">
      <span key={i} className="bv-sub-txt">
        {FRASES[i]}
      </span>
    </p>
  );
}

/** "Carregando…" das telas carregadas sob demanda: segura as boas-vindas até a tela chegar. */
export function TelaCarregando() {
  useSegurarBoasVindas(true);
  return (
    <div className="tela-carregando" role="status">
      Carregando…
    </div>
  );
}
