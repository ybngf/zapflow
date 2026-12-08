import { useEffect, useId, useRef, useState } from 'react';

export type PoseMascote = 'normal' | 'acena' | 'feliz' | 'aponta' | 'pensa';

/**
 * O bonequinho do ZapFlow (o mesmo robô do logo, de corpo inteiro). Só nas telas de momento:
 * boas-vindas, novidades e onboarding. Flutua, pisca, segue o mouse com os olhos e muda de pose.
 * As animações são CSS (kit.css, "Mascote") e param quando as animações estão desligadas.
 */
export function Mascote({ pose = 'normal', tamanho = 120, seguirMouse = true, className = '' }: { pose?: PoseMascote; tamanho?: number; seguirMouse?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<SVGSVGElement | null>(null);
  const [olhar, setOlhar] = useState({ x: 0, y: 0 });
  const [piscando, setPiscando] = useState(false);

  // Pisca de vez em quando, sem ritmo fixo.
  useEffect(() => {
    let t = 0;
    const agenda = () => {
      t = window.setTimeout(() => {
        setPiscando(true);
        window.setTimeout(() => setPiscando(false), 130);
        agenda();
      }, 2400 + Math.random() * 2800);
    };
    agenda();
    return () => window.clearTimeout(t);
  }, []);

  // Olhos seguem o mouse (no máximo 3 unidades para cada lado).
  useEffect(() => {
    if (!seguirMouse) return;
    let quadro = 0;
    const mover = (e: PointerEvent) => {
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(() => {
        const r = ref.current?.getBoundingClientRect();
        if (!r) return;
        const dx = e.clientX - (r.left + r.width / 2);
        const dy = e.clientY - (r.top + r.height * 0.35);
        const d = Math.hypot(dx, dy) || 1;
        const f = Math.min(1, d / 260);
        setOlhar({ x: (dx / d) * 3 * f, y: (dy / d) * 2.2 * f });
      });
    };
    window.addEventListener('pointermove', mover);
    return () => {
      window.removeEventListener('pointermove', mover);
      cancelAnimationFrame(quadro);
    };
  }, [seguirMouse]);

  const lima = '#d8f852';
  const feliz = pose === 'feliz' || pose === 'acena';
  const olho = pose === 'pensa' ? { x: 2.5, y: -3 } : olhar;
  // Braço direito: acena, aponta ou descansa.
  const bracoDireito = (
    <g className="masc-braco masc-braco-dir">
      <path d="M79 93 L91 106" stroke="#5b21b6" strokeWidth="9" strokeLinecap="round" />
      <circle cx="92" cy="107.5" r="5.5" fill="#7c3aed" />
    </g>
  );

  return (
    <svg
      ref={ref}
      className={`masc pose-${pose} ${className}`}
      width={tamanho}
      height={(tamanho * 140) / 120}
      viewBox="0 0 120 140"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${id}-pele`} x1="22" y1="18" x2="98" y2="118" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3b82f6" />
          <stop offset="55%" stopColor="#4f46e5" />
          <stop offset="100%" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id={`${id}-visor`} x1="31" y1="33" x2="89" y2="71" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#12141c" />
          <stop offset="100%" stopColor="#232838" />
        </linearGradient>
        <radialGradient id={`${id}-brilho`} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(60 8) scale(10)">
          <stop offset="0%" stopColor={lima} stopOpacity="0.55" />
          <stop offset="100%" stopColor={lima} stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse className="masc-sombra" cx="60" cy="133" rx="24" ry="4" />

      <g className="masc-tudo">
        <g className="masc-flutua">
          {/* Braço esquerdo (do bonequinho): parado ao lado do corpo, ou no queixo quando pensa */}
          <g className="masc-braco masc-braco-esq">
            <path d="M41 93 L29 106" stroke="#4338ca" strokeWidth="9" strokeLinecap="round" />
            <circle cx="28" cy="107.5" r="5.5" fill="#6366f1" />
          </g>
          {pose !== 'acena' && bracoDireito}

          {/* Corpo com o raio no peito */}
          <rect x="38" y="80" width="44" height="38" rx="16" fill={`url(#${id}-pele)`} />
          <rect x="38" y="80" width="44" height="38" rx="16" fill="#000" opacity="0.12" />
          <path className="masc-raio" d="M63 90 L54.5 102 H60 L57.5 111 L66.5 98.5 H61 Z" fill={lima} />

          {/* Antena com a luz */}
          <g className="masc-antena">
            <circle className="masc-luz" cx="60" cy="8" r="10" fill={`url(#${id}-brilho)`} />
            <path d="M60 21 V11" stroke={lima} strokeWidth="3.5" strokeLinecap="round" />
            <circle cx="60" cy="8.5" r="5" fill={lima} />
          </g>

          {/* Cabeça */}
          <g className="masc-cabeca">
            <rect x="15" y="44" width="9" height="18" rx="4.5" fill="#4338ca" />
            <rect x="96" y="44" width="9" height="18" rx="4.5" fill="#5b21b6" />
            <rect x="21" y="19" width="78" height="64" rx="27" fill={`url(#${id}-pele)`} />
            <ellipse cx="41" cy="31" rx="13" ry="5" fill="#fff" opacity="0.2" transform="rotate(-18 41 31)" />
            <rect x="30" y="33" width="60" height="39" rx="18" fill={`url(#${id}-visor)`} />

            <g className="masc-rosto" style={{ transform: `translate(${olho.x.toFixed(2)}px, ${olho.y.toFixed(2)}px)` }}>
              {piscando ? (
                <>
                  <rect x="42.5" y="49" width="11" height="3" rx="1.5" fill={lima} />
                  <rect x="66.5" y="49" width="11" height="3" rx="1.5" fill={lima} />
                </>
              ) : feliz ? (
                <>
                  <path d="M42.5 53 Q48 45 53.5 53" stroke={lima} strokeWidth="3.6" strokeLinecap="round" />
                  <path d="M66.5 53 Q72 45 77.5 53" stroke={lima} strokeWidth="3.6" strokeLinecap="round" />
                </>
              ) : (
                <>
                  <rect x="43.5" y="42" width="9" height="14" rx="4.5" fill={lima} />
                  <rect x="67.5" y="42" width="9" height="14" rx="4.5" fill={lima} />
                  <circle cx="46.6" cy="45.4" r="1.8" fill="#fff" />
                  <circle cx="70.6" cy="45.4" r="1.8" fill="#fff" />
                </>
              )}
              <ellipse cx="39" cy="61" rx="4.6" ry="2.6" fill="#ff8fb1" opacity="0.5" />
              <ellipse cx="81" cy="61" rx="4.6" ry="2.6" fill="#ff8fb1" opacity="0.5" />
              {pose === 'pensa' ? (
                <path d="M56 63 H64" stroke={lima} strokeWidth="2.6" strokeLinecap="round" />
              ) : (
                <path d={feliz ? 'M53.5 60.5 Q60 67.5 66.5 60.5' : 'M55 61.5 Q60 65.5 65 61.5'} stroke={lima} strokeWidth="2.6" strokeLinecap="round" />
              )}
            </g>
          </g>
          {/* No aceno a mão passa na frente da cabeça */}
          {pose === 'acena' && bracoDireito}
        </g>
      </g>
    </svg>
  );
}
