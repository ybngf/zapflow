// Kit visual do ZapFlow: indicador, painel, gráficos (barras, área, rosca), barra empilhada,
// avatar e pílula. Um só jeito de mostrar número em todas as telas.
import React, { useId, useMemo, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { fotoDe, useFotos } from '../../lib/fotos';

export type Tom = 'neutro' | 'ok' | 'alerta' | 'erro' | 'info' | 'roxo' | 'sol' | 'rosa' | 'escuro';

export const COR_TOM: Record<Tom, string> = {
  neutro: '#8b93a3',
  ok: '#16a34a',
  alerta: '#ea7a1a',
  erro: '#e5484d',
  info: '#3b82f6',
  roxo: '#8b5cf6',
  sol: '#eab308',
  rosa: '#ec4899',
  escuro: '#111318',
};

/** Escala sóbria para séries sem significado próprio: do preto ao cinza claro. */
export const TINTAS = ['#111318', '#3d424d', '#6b717d', '#979ca6', '#c2c6cd', '#dfe1e6'];

/* ───────────── Indicador ───────────── */
export function Kpi({
  icon: Icon,
  tom = 'neutro',
  rotulo,
  valor,
  sub,
  delta,
  deltaBom = 'sobe',
  serie,
  meta,
  onClick,
  sel,
  title,
  destaque,
  pastel,
}: {
  icon?: LucideIcon;
  tom?: Tom;
  rotulo: string;
  valor: React.ReactNode;
  sub?: React.ReactNode;
  /** variação em % (positiva ou negativa) */
  delta?: number | null;
  /** quando subir é bom ('sobe') ou ruim ('desce') */
  deltaBom?: 'sobe' | 'desce';
  serie?: number[];
  /** 0..1: barrinha de progresso embaixo */
  meta?: number | null;
  onClick?: () => void;
  sel?: boolean;
  title?: string;
  destaque?: boolean;
  /** cartão grande colorido, com seta no canto */
  pastel?: boolean;
}) {
  const bom = delta == null ? null : deltaBom === 'sobe' ? delta >= 0 : delta <= 0;
  const corpo = (
    <>
      <span className="k-kpi-topo">
        {Icon && (
          <span className={`k-ico tom-${tom}`} aria-hidden>
            <Icon size={16} strokeWidth={2.2} />
          </span>
        )}
        <span className="k-kpi-rot">{rotulo}</span>
        {delta != null && Number.isFinite(delta) && (
          <span className={`k-delta ${bom ? 'is-bom' : 'is-ruim'}`}>
            {delta >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
            {Math.abs(Math.round(delta))}%
          </span>
        )}
      </span>
      <span className="k-kpi-valor">{valor}</span>
      {sub && <span className="k-kpi-sub">{sub}</span>}
      {serie && serie.length > 1 && <Sparkline valores={serie} tom={tom === 'neutro' ? 'escuro' : tom} />}
      {pastel && onClick && (
        <span className="k-kpi-seta" aria-hidden>
          <ArrowUpRight size={15} />
        </span>
      )}
      {meta != null && (
        <span className="k-meta" aria-hidden>
          <i style={{ width: `${Math.max(2, Math.min(100, meta * 100))}%`, background: COR_TOM[tom === 'neutro' ? 'escuro' : tom] }} />
        </span>
      )}
    </>
  );
  const cls = `k-kpi tom-${tom}${sel ? ' is-sel' : ''}${onClick ? ' is-clic' : ''}${destaque ? ' is-destaque' : ''}${pastel ? ' is-pastel' : ''}`;
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-pressed={Boolean(sel)} title={title}>
      {corpo}
    </button>
  ) : (
    <div className={cls} title={title}>
      {corpo}
    </div>
  );
}

/** Grade de indicadores sem buraco: escolhe o nº de colunas para as linhas ficarem iguais
 *  (ex.: 9 itens com máx. 6 → 2 linhas de 5+4, e a última estica até a borda). */
export function KpiGrade({ children, max = 6 }: { children: React.ReactNode; min?: number; max?: number }) {
  const n = Math.max(1, React.Children.toArray(children).filter(Boolean).length);
  const linhas = Math.ceil(n / max);
  const cols = Math.ceil(n / linhas);
  return (
    <div className="k-kpis" style={{ ['--k-cols' as string]: cols }}>
      {children}
    </div>
  );
}

/* ───────────── Painel ───────────── */
export function Painel({
  icon: Icon,
  tom = 'neutro',
  titulo,
  sub,
  acoes,
  children,
  className = '',
  span,
  ...rest
}: {
  icon?: LucideIcon;
  tom?: Tom;
  titulo?: React.ReactNode;
  sub?: React.ReactNode;
  acoes?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  span?: 1 | 2 | 3;
} & Omit<React.HTMLAttributes<HTMLElement>, 'title'>) {
  return (
    <section className={`k-painel ${span ? `span-${span}` : ''} ${className}`} {...rest}>
      {(titulo || acoes) && (
        <header className="k-painel-cab">
          {Icon && (
            <span className={`k-ico tom-${tom}`} aria-hidden>
              <Icon size={16} strokeWidth={2.2} />
            </span>
          )}
          <div className="k-painel-tit">
            {titulo && <h3>{titulo}</h3>}
            {sub && <p>{sub}</p>}
          </div>
          {acoes && <div className="k-painel-acoes">{acoes}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/* ───────────── Sparkline ───────────── */
export function Sparkline({ valores, tom = 'escuro', altura = 34 }: { valores: number[]; tom?: Tom; altura?: number }) {
  const id = useId().replace(/:/g, '');
  const W = 120;
  const max = Math.max(...valores);
  const min = Math.min(0, ...valores);
  const amp = max - min || 1;
  const pts = valores.map((v, i) => [(i / (valores.length - 1)) * W, altura - 3 - ((v - min) / amp) * (altura - 6)]);
  const linha = suave(pts);
  const cor = COR_TOM[tom];
  return (
    <svg className="k-spark" viewBox={`0 0 ${W} ${altura}`} preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`sg${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={cor} stopOpacity="0.22" />
          <stop offset="100%" stopColor={cor} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${linha} L${W},${altura} L0,${altura} Z`} fill={`url(#sg${id})`} />
      <path d={linha} fill="none" stroke={cor} strokeWidth="1.8" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
    </svg>
  );
}

function suave(pts: number[][]) {
  if (!pts.length) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const cx = (x0 + x1) / 2;
    d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
  }
  return d;
}

/* ───────────── Barras (agrupadas ou empilhadas) ───────────── */
export type Serie = { nome: string; tom: Tom; cor?: string };
export function Barras({
  series,
  pontos,
  fmt = (v) => v.toLocaleString('pt-BR'),
  empilhar = false,
  altura = 220,
  destacarUltimo = false,
  rotulosCada = 1,
}: {
  series: Serie[];
  pontos: { rotulo: string; valores: number[]; dica?: string; tracejado?: boolean }[];
  fmt?: (v: number) => string;
  empilhar?: boolean;
  altura?: number;
  destacarUltimo?: boolean;
  rotulosCada?: number;
}) {
  const [foco, setFoco] = useState<number | null>(null);
  const max = useMemo(() => {
    const m = Math.max(1, ...pontos.map((p) => (empilhar ? p.valores.reduce((a, b) => a + Math.max(0, b), 0) : Math.max(0, ...p.valores))));
    return escalaBonita(m);
  }, [pontos, empilhar]);
  const linhas = [1, 0.75, 0.5, 0.25, 0];
  const p = foco != null ? pontos[foco] : null;
  return (
    <div className="k-barras" style={{ ['--k-h' as string]: `${altura}px` }}>
      <div className="k-leg">
        {series.map((s) => (
          <span key={s.nome}>
            <i style={{ background: s.cor || COR_TOM[s.tom] }} /> {s.nome}
          </span>
        ))}
        {p && (
          <span className="k-leg-foco">
            <b>{p.rotulo}</b>
            {series.map((s, i) => (
              <span key={s.nome}>
                {s.nome}: <b>{fmt(p.valores[i] || 0)}</b>
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="k-barras-area">
        <div className="k-grade" aria-hidden>
          {linhas.map((l) => (
            <span key={l} style={{ bottom: `${l * 100}%` }}>
              <em>{fmtCurto(max * l, fmt)}</em>
            </span>
          ))}
        </div>
        <div className="k-colunas" onMouseLeave={() => setFoco(null)}>
          {pontos.map((pt, i) => (
            <div
              key={`${pt.rotulo}${i}`}
              className={`k-col ${pt.tracejado ? 'is-tracejado' : ''} ${foco === i ? 'is-foco' : ''} ${destacarUltimo && i === pontos.length - 1 ? 'is-ult' : ''}`}
              onMouseEnter={() => setFoco(i)}
              title={pt.dica}
            >
              <div className={`k-col-barras ${empilhar ? 'is-pilha' : ''}`}>
                {pt.valores.map((v, si) => (
                  <i
                    key={si}
                    style={{
                      height: `${(Math.max(0, v) / max) * 100}%`,
                      background: series[si]?.cor || COR_TOM[series[si]?.tom || 'escuro'],
                    }}
                  />
                ))}
              </div>
              <small>{i % rotulosCada === 0 || i === pontos.length - 1 ? pt.rotulo : ''}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function escalaBonita(m: number) {
  const pot = 10 ** Math.floor(Math.log10(m));
  const n = m / pot;
  const passo = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return passo * pot;
}
function fmtCurto(v: number, fmt: (v: number) => string) {
  if (v === 0) return '0';
  return fmt(v);
}

/* ───────────── Área (linha suave com preenchimento) ───────────── */
export function Area({
  series,
  rotulos,
  valores,
  fmt = (v) => v.toLocaleString('pt-BR'),
  altura = 220,
}: {
  series: Serie[];
  rotulos: string[];
  valores: number[][];
  fmt?: (v: number) => string;
  altura?: number;
}) {
  const id = useId().replace(/:/g, '');
  const [foco, setFoco] = useState<number | null>(null);
  const W = 1000;
  const H = 240;
  const max = escalaBonita(Math.max(1, ...valores.flat()));
  const n = rotulos.length;
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => H - (v / max) * (H - 8);
  return (
    <div className="k-area" style={{ ['--k-h' as string]: `${altura}px` }}>
      <div className="k-leg">
        {series.map((s) => (
          <span key={s.nome}>
            <i style={{ background: s.cor || COR_TOM[s.tom] }} /> {s.nome}
          </span>
        ))}
        {foco != null && (
          <span className="k-leg-foco">
            <b>{rotulos[foco]}</b>
            {series.map((s, si) => (
              <span key={s.nome}>
                {s.nome}: <b>{fmt(valores[si]?.[foco] || 0)}</b>
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="k-barras-area">
        <div className="k-grade" aria-hidden>
          {[1, 0.75, 0.5, 0.25, 0].map((l) => (
            <span key={l} style={{ bottom: `${l * 100}%` }}>
              <em>{l === 0 ? '0' : fmt(max * l)}</em>
            </span>
          ))}
        </div>
        <svg className="k-area-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseLeave={() => setFoco(null)}>
          <defs>
            {series.map((s, si) => (
              <linearGradient key={si} id={`ag${id}${si}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={s.cor || COR_TOM[s.tom]} stopOpacity="0.12" />
                <stop offset="100%" stopColor={s.cor || COR_TOM[s.tom]} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>
          {series.map((s, si) => {
            const pts = (valores[si] || []).map((v, i) => [x(i), y(v)]);
            const d = suave(pts);
            return (
              <g key={si}>
                <path d={`${d} L${W},${H} L0,${H} Z`} fill={`url(#ag${id}${si})`} />
                <path d={d} fill="none" stroke={s.cor || COR_TOM[s.tom]} strokeWidth="2.4" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
              </g>
            );
          })}
          {foco != null && <line x1={x(foco)} x2={x(foco)} y1="0" y2={H} className="k-area-guia" vectorEffect="non-scaling-stroke" />}
          {rotulos.map((_, i) => (
            <rect key={i} x={x(i) - W / n / 2} y="0" width={W / n} height={H} fill="transparent" onMouseEnter={() => setFoco(i)} />
          ))}
        </svg>
        {foco != null &&
          series.map((s, si) => (
            <i key={si} className="k-area-ponto" style={{ left: `${(x(foco) / W) * 100}%`, bottom: `${((valores[si]?.[foco] || 0) / max) * ((H - 8) / H) * 100}%`, borderColor: s.cor || COR_TOM[s.tom] }} />
          ))}
      </div>
      <div className="k-area-eixo" aria-hidden>
        {rotulos.map((r, i) => (
          <span key={i} style={{ left: `${(x(i) / W) * 100}%` }}>
            {(() => {
              const passo = n > 12 ? Math.ceil(n / 8) : 1;
              if (i === n - 1) return r;
              if (i % passo !== 0 || n - 1 - i < passo * 0.75) return '';
              return r;
            })()}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Rosca ───────────── */
export function Rosca({
  partes,
  centro,
  sub,
  fmt = (v) => v.toLocaleString('pt-BR'),
  tamanho = 150,
}: {
  partes: { rotulo: string; valor: number; tom?: Tom; cor?: string }[];
  centro?: React.ReactNode;
  sub?: React.ReactNode;
  fmt?: (v: number) => string;
  tamanho?: number;
}) {
  const total = partes.reduce((a, p) => a + Math.max(0, p.valor), 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="k-rosca">
      <div className="k-rosca-graf" style={{ width: tamanho, height: tamanho }}>
        <svg viewBox="0 0 100 100" aria-hidden>
          <circle cx="50" cy="50" r={R} className="k-rosca-fundo" />
          {total > 0 &&
            partes.map((p, i) => {
              const frac = Math.max(0, p.valor) / total;
              const len = Math.max(0, frac * C - (partes.length > 1 ? 1.6 : 0));
              const el = (
                <circle
                  key={i}
                  cx="50"
                  cy="50"
                  r={R}
                  fill="none"
                  stroke={p.cor || (p.tom ? COR_TOM[p.tom] : TINTAS[i % TINTAS.length])}
                  strokeWidth="11"
                  strokeLinecap="round"
                  strokeDasharray={`${len} ${C}`}
                  strokeDashoffset={-acc * C}
                  transform="rotate(-90 50 50)"
                />
              );
              acc += frac;
              return el;
            })}
        </svg>
        <div className="k-rosca-centro">
          <strong>{centro ?? fmt(total)}</strong>
          {sub && <small>{sub}</small>}
        </div>
      </div>
      <ul className="k-rosca-leg">
        {partes.map((p, i) => (
          <li key={p.rotulo}>
            <i style={{ background: p.cor || (p.tom ? COR_TOM[p.tom] : TINTAS[i % TINTAS.length]) }} />
            <span>{p.rotulo}</span>
            <b>{fmt(p.valor)}</b>
            <small>{total ? Math.round((Math.max(0, p.valor) / total) * 100) : 0}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────── Barra empilhada (distribuição) ───────────── */
export function Distribuicao({ partes, rotulo }: { partes: { rotulo: string; valor: number; tom: Tom; onClick?: () => void }[]; rotulo?: string }) {
  const total = partes.reduce((a, p) => a + p.valor, 0);
  return (
    <div className="k-dist">
      {rotulo && <span className="k-dist-rot">{rotulo}</span>}
      <div className="k-dist-barra" role="img" aria-label={partes.map((p) => `${p.rotulo}: ${p.valor}`).join(', ')}>
        {total === 0 ? <i className="is-vazio" style={{ flex: 1 }} /> : partes.filter((p) => p.valor > 0).map((p) => <i key={p.rotulo} style={{ flex: p.valor, background: COR_TOM[p.tom] }} title={`${p.rotulo}: ${p.valor}`} />)}
      </div>
      <div className="k-dist-leg">
        {partes.map((p) => {
          const c = (
            <>
              <i style={{ background: COR_TOM[p.tom] }} />
              <span>{p.rotulo}</span>
              <b>{p.valor.toLocaleString('pt-BR')}</b>
            </>
          );
          return p.onClick ? (
            <button key={p.rotulo} type="button" onClick={p.onClick}>
              {c}
            </button>
          ) : (
            <span key={p.rotulo}>{c}</span>
          );
        })}
      </div>
    </div>
  );
}

/* ───────────── Barras horizontais (ranking) ───────────── */
export function Ranking({ itens, fmt = (v) => v.toLocaleString('pt-BR'), tom = 'escuro' }: { itens: { rotulo: React.ReactNode; valor: number; sub?: React.ReactNode; cor?: string; onClick?: () => void }[]; fmt?: (v: number) => string; tom?: Tom }) {
  const max = Math.max(1, ...itens.map((i) => Math.abs(i.valor)));
  return (
    <ul className="k-rank">
      {itens.map((it, k) => {
        const c = (
          <>
            <span className="k-rank-nome">
              {it.rotulo}
              {it.sub && <small>{it.sub}</small>}
            </span>
            <span className="k-rank-trilho" aria-hidden>
              <i style={{ width: `${Math.max(2, (Math.abs(it.valor) / max) * 100)}%`, background: it.cor || COR_TOM[tom] }} />
            </span>
            <b>{fmt(it.valor)}</b>
          </>
        );
        return <li key={k}>{it.onClick ? <button type="button" onClick={it.onClick}>{c}</button> : <div>{c}</div>}</li>;
      })}
    </ul>
  );
}

/* ───────────── Avatar ───────────── */
const PASTEIS = [
  ['#ffe4d6', '#9a3412'],
  ['#e0ecff', '#1d4ed8'],
  ['#ede4ff', '#5b21b6'],
  ['#dcfce7', '#15803d'],
  ['#fef3c7', '#92400e'],
  ['#fce7f3', '#9d174d'],
  ['#e0f2fe', '#0369a1'],
  ['#f1f5f9', '#334155'],
];
export function iniciais(nome: string) {
  const p = (nome || '?').replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return ((p[0]?.[0] || '') + (p.length > 1 ? p[p.length - 1][0] : p[0]?.[1] || '')).toUpperCase();
}
export function corDoNome(nome: string) {
  let h = 0;
  for (const ch of nome || '') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PASTEIS[h % PASTEIS.length];
}
export function Avatar({ nome, tamanho = 32, online, title, foto, id }: { nome: string; tamanho?: number; online?: boolean; title?: string; foto?: string | null; id?: string | null }) {
  useFotos();
  const [bg, fg] = corDoNome(nome);
  const src = foto ?? fotoDe(id, nome);
  return (
    <span className={`k-av${src ? ' tem-foto' : ''}`} style={{ width: tamanho, height: tamanho, background: src ? undefined : bg, color: fg, fontSize: Math.round(tamanho * 0.36) }} title={title ?? nome}>
      {src ? <img src={src} alt="" width={tamanho} height={tamanho} loading="lazy" /> : iniciais(nome)}
      {online !== undefined && <i className={online ? 'is-on' : ''} />}
    </span>
  );
}
export function Avatares({ nomes, max = 4, tamanho = 26 }: { nomes: string[]; max?: number; tamanho?: number }) {
  const v = nomes.slice(0, max);
  return (
    <span className="k-avs">
      {v.map((n, i) => (
        <Avatar key={`${n}${i}`} nome={n} tamanho={tamanho} />
      ))}
      {nomes.length > max && (
        <span className="k-av k-av-mais" style={{ width: tamanho, height: tamanho, fontSize: Math.round(tamanho * 0.36) }}>
          +{nomes.length - max}
        </span>
      )}
    </span>
  );
}

/* ───────────── Pílula de status ───────────── */
export function Pilula({ tom = 'neutro', children, ponto = true }: { tom?: Tom; children: React.ReactNode; ponto?: boolean }) {
  return (
    <span className={`k-pil tom-${tom}`}>
      {ponto && <i />}
      {children}
    </span>
  );
}

/* ───────────── Cabeçalho de página ───────────── */
export function Cabecalho({ titulo, sub, acoes, icon: Icon, tom = 'escuro' }: { titulo: React.ReactNode; sub?: React.ReactNode; acoes?: React.ReactNode; icon?: LucideIcon; tom?: Tom }) {
  return (
    <header className="k-cab">
      {Icon && (
        <span className={`k-ico k-ico-g tom-${tom}`} aria-hidden>
          <Icon size={20} strokeWidth={2.1} />
        </span>
      )}
      <div>
        <h1>{titulo}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {acoes && <div className="k-cab-acoes">{acoes}</div>}
    </header>
  );
}

export function Vazio({ icon: Icon, titulo, texto, acao }: { icon?: LucideIcon; titulo: string; texto?: React.ReactNode; acao?: React.ReactNode }) {
  return (
    <div className="k-vazio">
      {Icon && (
        <span className="k-ico k-ico-g tom-neutro" aria-hidden>
          <Icon size={20} />
        </span>
      )}
      <strong>{titulo}</strong>
      {texto && <p>{texto}</p>}
      {acao}
    </div>
  );
}
