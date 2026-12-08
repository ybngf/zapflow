// Medidores do painel (Início da Central e Minha mesa): meio círculo, colunas, pílula e relógio.
// O coral (--ci-acento) é o único acento e só marca progresso, o agora e o pico.

export function Semicirculo({ valor, rotulo, centro, sub }: { valor: number | null; rotulo: string; centro: string; sub?: string }) {
  const v = Math.max(0, Math.min(100, valor ?? 0));
  return (
    <div className="ci-semi">
      <svg viewBox="0 0 240 132" aria-hidden>
        <defs>
          <linearGradient id="ci-grad-semi" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="var(--ci-acento)" />
            <stop offset="100%" stopColor="var(--ci-acento-claro)" />
          </linearGradient>
        </defs>
        <path d="M 20 122 A 100 100 0 0 1 220 122" className="ci-trilho" pathLength={100} />
        {valor != null && v > 0.5 && <path d="M 20 122 A 100 100 0 0 1 220 122" className="ci-arco" stroke="url(#ci-grad-semi)" pathLength={100} strokeDasharray={`${v} 100`} />}
      </svg>
      <div className="ci-semi-centro">
        <small>{rotulo}</small>
        <strong className="num">{centro}</strong>
        {sub && <em>{sub}</em>}
      </div>
    </div>
  );
}

/** Colunas finas (uma por hora, dia, faixa…). "agora" marca a coluna atual; as seguintes ficam apagadas. */
export function Colunas({ valores, eixo, agora, titulo, destaque = 'pico' }: { valores: number[]; eixo: string[]; agora?: number; titulo?: (i: number, n: number) => string; destaque?: 'pico' | 'nenhum' }) {
  const max = Math.max(1, ...valores);
  const pico = valores.reduce((a, n, i) => (n > valores[a] ? i : a), 0);
  return (
    <div className="ci-barras">
      <div className="ci-barras-col">
        {valores.map((n, i) => {
          const futuro = agora != null && i > agora;
          return (
            <div key={i} className={`ci-barra ${i === agora ? 'is-agora' : ''} ${destaque === 'pico' && i === pico && n > 0 ? 'is-pico' : ''} ${futuro ? 'is-futuro' : ''}`} title={titulo ? titulo(i, n) : String(n)}>
              <i className="ci-barra-ponta" />
              <span className="ci-barra-trilho">
                <span className="ci-barra-cheia" style={{ height: `${futuro ? 0 : Math.max(n ? 8 : 0, (n / max) * 100)}%` }} />
              </span>
              <i className="ci-barra-ponta" />
            </div>
          );
        })}
      </div>
      <div className="ci-barras-eixo">
        {eixo.map((r, i) => (
          <span key={i}>{r}</span>
        ))}
      </div>
    </div>
  );
}

export function Pilula({ valor, centro, rotulo }: { valor: number | null; centro: string; rotulo: string }) {
  const v = Math.max(0, Math.min(100, valor ?? 0));
  return (
    <div className="ci-pilula">
      <svg viewBox="0 0 260 96" aria-hidden preserveAspectRatio="none">
        <defs>
          <linearGradient id="ci-grad-pil" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="var(--ci-acento)" />
            <stop offset="100%" stopColor="var(--ci-acento-claro)" />
          </linearGradient>
        </defs>
        <rect x="7" y="7" width="246" height="82" rx="41" className="ci-trilho" pathLength={100} />
        {valor != null && v > 0.5 && <rect x="7" y="7" width="246" height="82" rx="41" className="ci-arco" stroke="url(#ci-grad-pil)" pathLength={100} strokeDasharray={`${v} 100`} />}
      </svg>
      <div className="ci-pilula-centro">
        <small>{rotulo}</small>
        <strong className="num">{centro}</strong>
      </div>
    </div>
  );
}

export function Relogio({ minutos }: { minutos: number | null }) {
  const LIM = 20;
  const v = minutos == null ? 0 : Math.min(LIM, minutos) / LIM;
  // Arco de 220° (de 200° a -20°), com as marquinhas na parte que falta.
  const A0 = 200;
  const A1 = -20;
  const ang = (t: number) => ((A0 + (A1 - A0) * t) * Math.PI) / 180;
  const pt = (t: number, r: number) => [120 + r * Math.cos(ang(t)), 120 - r * Math.sin(ang(t))];
  const arco = (t0: number, t1: number, r: number) => {
    const [x0, y0] = pt(t0, r);
    const [x1, y1] = pt(t1, r);
    const grande = (A0 - A1) * (t1 - t0) > 180 ? 1 : 0;
    return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${grande} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
  };
  const marcas = Array.from({ length: 41 }, (_, i) => i / 40).filter((t) => t > v + 0.015);
  const rotulos = [5, 10, 15].map((m) => ({ m, p: pt(m / LIM, 112) }));
  return (
    <div className="ci-relogio">
      <svg viewBox="0 -2 240 162" aria-hidden>
        <defs>
          <linearGradient id="ci-grad-rel" x1="0" x2="1" y1="1" y2="0">
            <stop offset="0%" stopColor="var(--ci-acento)" />
            <stop offset="100%" stopColor="var(--ci-acento-claro)" />
          </linearGradient>
        </defs>
        {v > 0.005 && <path d={arco(0, v, 86)} className="ci-arco ci-arco-grosso" stroke="url(#ci-grad-rel)" />}
        {marcas.map((t) => {
          const [x0, y0] = pt(t, 80);
          const [x1, y1] = pt(t, t * 40 === Math.round(t * 40) && Math.round(t * 40) % 10 === 0 ? 94 : 90);
          return <line key={t} x1={x0} y1={y0} x2={x1} y2={y1} className="ci-marca" />;
        })}
        {rotulos.map(({ m, p }) => (
          <text key={m} x={p[0]} y={p[1]} className="ci-rotulo-arco" textAnchor="middle">
            {m} min
          </text>
        ))}
      </svg>
    </div>
  );
}
