// Central › Início: o painel de entrada da rede (Fase 3).
// Topo: saudação, quem está esperando agora e o mapa das unidades (a unidade em foco num cartão).
// Meio: quatro cartões com gráfico (fechado × meta, clientes por hora, processos no prazo, tempo de resposta).
// Embaixo: saúde de cada unidade, o que pede decisão, a agenda de hoje e o mural.
// Tudo respeita o cargo: o placar e a gestão já vêm filtrados do servidor, e valor em R$ que o
// cargo não vê chega como null (aqui vira "—").
import { Colunas, Pilula, Relogio, Semicirculo } from './ui/Medidores';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ListChecks,
  Megaphone,
  MessageCircle,
  Minus,
  Plus,
  Search,
  Timer,
  TrendingUp,
  X,
} from 'lucide-react';
import type { ItemFila, LinhaPlacar } from './OperacaoRede';
import { espera } from './OperacaoRede';
import { useSegurarBoasVindas } from '../lib/animacoes';

type Ponto = { lat: number; lng: number } | null;
type Linha = LinhaPlacar & { ponto?: Ponto };
type Inicio = { porHora: number[]; unidades: { id: string; vendasMes: number; vendasMesPassado: number; fechadoMesPassado: number | null }[] };
type Gestao = { operacional?: { numeros: Record<string, number> }; financeira?: { numeros: Record<string, number> } };
type Evento = { id: string; titulo: string; tipoNome: string; cor: string; onde: string; inicio: string; fim: string; diaInteiro: boolean; cancelado: unknown };
type Post = { id: string; titulo: string; texto: string; autor: string; onde: string; criadoEm: string; fixado: boolean; pedeCiencia: boolean; ciente: boolean };
type Empresa = { id: string; nome: string; cor: string };
type Geo = { features: { geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] };

const brl = (v: number | null | undefined) => {
  if (v == null) return '—';
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (Math.abs(v) >= 10_000) return `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
};
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
const hora = (s: string) => new Date(s).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const iniciais = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
const saudacao = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
};
function mediana(v: number[]) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
/** Saúde da unidade: ok, atenção (1 alerta) ou crítica (2+ ou cliente esperando há muito). */
function saude(l: Linha): 'ok' | 'atencao' | 'critica' {
  if (l.alertas.length >= 2 || l.alertas.some((a) => a.tipo === 'whatsapp')) return 'critica';
  return l.alertas.length ? 'atencao' : 'ok';
}
const NOME_SAUDE = { ok: 'em dia', atencao: 'pede atenção', critica: 'precisa de você' };

// ─── Mapa ────────────────────────────────────────────────────────────────────
// Projeção simples (equirretangular com correção na latitude média do Brasil), em coordenadas de tela.
const K = Math.cos((-14 * Math.PI) / 180);
const px = (lng: number) => (lng + 75) * K * 10;
const py = (lat: number) => (6 - lat) * 10;
const LARG = px(-33);
const ALT = py(-34.5);

function caminhos(geo: Geo | null) {
  if (!geo) return [];
  const anel = (r: number[][]) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${px(x).toFixed(1)} ${py(y).toFixed(1)}`).join('') + 'Z';
  return geo.features.map((f) => {
    const g = f.geometry;
    const polis = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as number[][][][];
    return polis.map((p) => p.map(anel).join('')).join('');
  });
}

function Mapa({ linhas, foco, setFoco }: { linhas: Linha[]; foco: number; setFoco: (i: number) => void }) {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [zoom, setZoom] = useState(0);
  useEffect(() => {
    fetch('/geo/estados-br.geojson')
      .then((r) => (r.ok ? r.json() : null))
      .then(setGeo)
      .catch(() => {});
  }, []);
  const paths = useMemo(() => caminhos(geo), [geo]);
  const pontos = linhas.map((l) => (l.ponto ? { x: px(l.ponto.lng), y: py(l.ponto.lat) } : null));
  const comPonto = pontos.filter(Boolean) as { x: number; y: number }[];
  const maxMes = Math.max(1, ...linhas.map((l) => l.fechadoMes || 0));
  // Enquadra as unidades (com folga) e aproxima mais a cada "+".
  const alvo = pontos[foco] || null;
  const minX = comPonto.length ? Math.min(...comPonto.map((p) => p.x)) : 0;
  const maxX = comPonto.length ? Math.max(...comPonto.map((p) => p.x)) : LARG;
  const minY = comPonto.length ? Math.min(...comPonto.map((p) => p.y)) : 0;
  const maxY = comPonto.length ? Math.max(...comPonto.map((p) => p.y)) : ALT;
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const base = Math.min(3.2, Math.max(1, (LARG * 0.55) / (span + 140)));
  const escala = Math.min(14, base * Math.pow(1.7, zoom));
  const cx = zoom > 0 && alvo ? alvo.x : comPonto.length ? (minX + maxX) / 2 : LARG / 2;
  const cy = zoom > 0 && alvo ? alvo.y : comPonto.length ? (minY + maxY) / 2 : ALT / 2;
  const tx = LARG / 2 - cx * escala;
  const ty = ALT / 2 - cy * escala;

  return (
    <div className="ci-mapa">
      <svg viewBox={`0 0 ${LARG.toFixed(0)} ${ALT.toFixed(0)}`} role="img" aria-label="Mapa das unidades" preserveAspectRatio="xMidYMid meet">
        <defs>
          <radialGradient id="ci-brilho" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--ci-acento)" stopOpacity=".35" />
            <stop offset="100%" stopColor="var(--ci-acento)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="ci-mapa-g" style={{ transform: `translate(${tx}px, ${ty}px) scale(${escala})` }}>
          {paths.map((d, i) => (
            <path key={i} d={d} className="ci-uf" style={{ strokeWidth: 1.2 / escala }} />
          ))}
          {linhas.map((l, i) => {
            const p = pontos[i];
            if (!p) return null;
            const r = (5 + 7 * Math.sqrt((l.fechadoMes || 0) / maxMes)) / escala;
            const s = saude(l);
            return (
              <g key={l.id} className={`ci-pino is-${s} ${i === foco ? 'is-foco' : ''}`} onClick={() => setFoco(i)} role="button" aria-label={`${l.nome}: ${NOME_SAUDE[s]}`}>
                {i === foco && <circle cx={p.x} cy={p.y} r={r * 4} fill="url(#ci-brilho)" />}
                <circle cx={p.x} cy={p.y} r={r * 1.9} className="ci-pino-halo" />
                <circle cx={p.x} cy={p.y} r={r} className="ci-pino-dot" style={{ strokeWidth: 2.4 / escala }} />
              </g>
            );
          })}
        </g>
      </svg>
      <div className="ci-zoom">
        <button type="button" className="ci-redondo" aria-label="Aproximar" onClick={() => setZoom((z) => Math.min(4, z + 1))}>
          <Plus size={16} />
        </button>
        <button type="button" className="ci-redondo" aria-label="Afastar" onClick={() => setZoom((z) => Math.max(0, z - 1))}>
          <Minus size={16} />
        </button>
      </div>
    </div>
  );
}

// ─── Gráficos ────────────────────────────────────────────────────────────────




// ─── Início ──────────────────────────────────────────────────────────────────
function Barras({ porHora, agoraH }: { porHora: number[]; agoraH: number }) {
  const horas = Array.from({ length: 17 }, (_, i) => i + 6); // 6h às 22h
  return (
    <Colunas
      valores={horas.map((h) => porHora[h] || 0)}
      eixo={['6h', '10h', '14h', '18h', '22h']}
      agora={agoraH - 6}
      titulo={(i, n) => `${horas[i]}h: ${n} ${n === 1 ? 'mensagem' : 'mensagens'}`}
    />
  );
}

export function InicioCentral({
  nome,
  placar,
  fila,
  agora,
  empresas,
  onEntrar,
  ir,
}: {
  nome: string;
  placar: LinhaPlacar[] | null;
  fila: ItemFila[] | null;
  agora: number;
  empresas: Empresa[];
  onEntrar: (unidadeId: string) => void;
  ir: (aba: 'filas' | 'placar' | 'gestao' | 'agenda' | 'empresas', unidadeId?: string) => void;
}) {
  const [inicio, setInicio] = useState<Inicio | null>(null);
  const [gestao, setGestao] = useState<Gestao | null>(null);
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [filtro, setFiltro] = useState<string[]>([]);
  const [foco, setFoco] = useState(0);
  useSegurarBoasVindas(!placar);

  const carregar = useCallback(() => {
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);
    const ate = new Date(hoje.getTime() + 7 * 86400000);
    const get = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    void get('/api/rede/inicio').then((x) => x && setInicio(x));
    void get('/api/gestao?escopo=rede').then((x) => x && setGestao(x));
    void get(`/api/equipe/agenda?de=${encodeURIComponent(hoje.toISOString())}&ate=${encodeURIComponent(ate.toISOString())}`).then((x) => x && setEventos((x.eventos || []).filter((e: Evento) => !e.cancelado)));
    void get('/api/equipe/mural').then((x) => x && setPosts(x.posts || []));
  }, []);
  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 60000);
    return () => clearInterval(t);
  }, [carregar]);

  const todas = (placar || []) as Linha[];
  const linhas = filtro.length ? todas.filter((l) => filtro.includes(l.empresaId)) : todas;
  const ids = new Set(linhas.map((l) => l.id));
  const esperando = (fila || []).filter((f) => ids.has(f.unidadeId));
  useEffect(() => setFoco((f) => (f >= linhas.length ? 0 : f)), [linhas.length]);
  const emFoco = linhas[foco] || null;
  const empresasDaRede = empresas.filter((e) => todas.some((l) => l.empresaId === e.id));

  // Números do topo
  const soma = (f: (l: Linha) => number | null) => linhas.reduce((s, l) => s + (f(l) || 0), 0);
  const veValores = linhas.some((l) => l.fechadoMes != null);
  const fechadoMes = soma((l) => l.fechadoMes);
  const meta = soma((l) => l.meta);
  const doInicio = new Map((inicio?.unidades || []).map((u) => [u.id, u]));
  const passado = linhas.reduce((s, l) => s + (doInicio.get(l.id)?.fechadoMesPassado || 0), 0);
  const variacao = passado > 0 ? Math.round(((fechadoMes - passado) / passado) * 100) : null;
  const hojeD = new Date();
  const diasNoMes = new Date(hojeD.getFullYear(), hojeD.getMonth() + 1, 0).getDate();
  const ritmo = hojeD.getDate() > 0 ? (fechadoMes / hojeD.getDate()) * diasNoMes : 0;
  const porHora = inicio?.porHora || Array(24).fill(0);
  const agoraH = new Date(agora).getHours();
  const hojeTotal = porHora.reduce((a, b) => a + b, 0);
  const ultimaHora = porHora[agoraH] || 0;
  const op = gestao?.operacional?.numeros;
  const fin = gestao?.financeira?.numeros;
  const noPrazo = op && op.ativos ? pct(op.emDia || 0, op.ativos) : null;
  const resp = mediana(linhas.map((l) => l.respostaMin).filter((v): v is number => v != null));
  const esperandoTotal = soma((l) => l.esperando);
  const alertas = linhas.flatMap((l) => l.alertas.map((a) => ({ ...a, unidade: l.nome, unidadeId: l.id })));
  const hojeIso = new Date().toDateString();
  const eventosHoje = eventos.filter((e) => new Date(e.inicio).toDateString() === hojeIso);
  const proximos = (eventosHoje.length ? eventosHoje : eventos).slice(0, 4);
  const dataLonga = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const nUnidades = todas.length;

  if (!placar) return <p className="cab-vazio">Carregando a rede…</p>;

  return (
    <div className="ci">
      <section className="ci-palco">
        <div className="ci-esq">
          <div className="ci-kicker" aria-label="Saúde das unidades">
            {linhas.slice(0, 8).map((l) => (
              <i key={l.id} className={`ci-estrela is-${saude(l)}`} title={`${l.nome}: ${NOME_SAUDE[saude(l)]}`} />
            ))}
            <span>
              {empresasDaRede.length} {empresasDaRede.length === 1 ? 'empresa' : 'empresas'} · {nUnidades} {nUnidades === 1 ? 'unidade' : 'unidades'}
            </span>
          </div>
          <h1 className="ci-titulo">
            {saudacao()}, {nome.split(' ')[0]}
          </h1>
          <p className="ci-sub">
            {dataLonga.charAt(0).toUpperCase() + dataLonga.slice(1)}.
            <br />
            {esperandoTotal ? `${esperandoTotal} ${esperandoTotal === 1 ? 'cliente esperando' : 'clientes esperando'} resposta agora.` : 'Ninguém esperando resposta agora.'}
          </p>

          <button type="button" className="ci-vidro ci-espera" onClick={() => ir('filas')}>
            <span className="ci-espera-titulo">Esperando resposta</span>
            <span className="ci-espera-linha">
              <span className="ci-espera-mapa">
                <em className={esperando[0] && Date.now() - Date.parse(esperando[0].desde) > 10 * 60000 ? 'is-quente' : ''}>{esperando[0] ? espera(esperando[0].desde, agora) : 'zerado'}</em>
              </span>
              <span className="ci-redondo ci-redondo-claro" aria-hidden>
                <MessageCircle size={15} />
              </span>
              {esperando.slice(0, 3).map((f) => (
                <span key={`${f.unidadeId}-${f.contatoId}`} className="ci-espera-pessoa">
                  <strong>{f.nome}</strong>
                  <small>{f.unidade}</small>
                </span>
              ))}
              {!esperando.length && (
                <span className="ci-espera-pessoa">
                  <strong>Fila em dia</strong>
                  <small>todas as unidades</small>
                </span>
              )}
            </span>
          </button>
        </div>

        <div className="ci-dir">
          <Mapa linhas={linhas} foco={foco} setFoco={setFoco} />
          {emFoco && (
            <div className="ci-vidro ci-foco">
              <div className="ci-foco-cab">
                <span className="ci-foco-av" style={{ background: emFoco.cor }}>
                  {iniciais(emFoco.nome.replace(/^unidade\s+/i, ''))}
                  <i className={`is-${saude(emFoco)}`} />
                </span>
                <span>
                  <strong>{emFoco.nome}</strong>
                  <small>
                    {emFoco.empresa}
                    {emFoco.cidade ? ` · ${emFoco.cidade}${emFoco.uf ? `/${emFoco.uf}` : ''}` : ''}
                  </small>
                </span>
              </div>
              <ul>
                <li className={emFoco.esperando ? 'is-quente' : ''}>
                  {emFoco.esperando} {emFoco.esperando === 1 ? 'cliente esperando' : 'clientes esperando'}
                </li>
                <li>{brl(emFoco.fechadoMes)} no mês</li>
                <li>resposta em {emFoco.respostaMin != null ? `${emFoco.respostaMin.toLocaleString('pt-BR')} min` : '—'}</li>
              </ul>
              <div className="ci-foco-pe">
                <strong className="num">{emFoco.meta && emFoco.fechadoMes != null ? `${pct(emFoco.fechadoMes, emFoco.meta)}%` : '—'}</strong>
                <span>da meta</span>
                <button type="button" className="ci-redondo" aria-label={`Entrar em ${emFoco.nome}`} onClick={() => onEntrar(emFoco.id)}>
                  <ArrowUpRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="ci-filtros">
        <span className="ci-redondo ci-redondo-claro" aria-hidden>
          <Search size={15} />
        </span>
        {empresasDaRede.length > 1 &&
          empresasDaRede.map((e) => {
            const on = filtro.includes(e.id);
            return (
              <button key={e.id} type="button" className={`ci-chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => setFiltro((f) => (on ? f.filter((x) => x !== e.id) : [...f, e.id]))}>
                <i style={{ background: e.cor }} />
                {e.nome}
                {on && <X size={12} />}
              </button>
            );
          })}
        {empresasDaRede.length <= 1 && <span className="ci-chip is-fixo">{empresasDaRede[0]?.nome || 'Sua rede'}</span>}
        <span className="ci-filtros-fim">
          {linhas.length > 1 && (
            <span className="ci-chip ci-pagina">
              <button type="button" aria-label="Unidade anterior" onClick={() => setFoco((f) => (f - 1 + linhas.length) % linhas.length)}>
                <ChevronLeft size={14} />
              </button>
              <span className="num">
                {String(foco + 1).padStart(2, '0')}/{String(linhas.length).padStart(2, '0')}
              </span>
              <button type="button" aria-label="Próxima unidade" onClick={() => setFoco((f) => (f + 1) % linhas.length)}>
                <ChevronRight size={14} />
              </button>
            </span>
          )}
          <span className="ci-chip is-fixo">
            <CalendarDays size={13} /> {new Date().toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')} · 1–{hojeD.getDate()}
          </span>
        </span>
      </div>

      <section className="ci-cartoes">
        <article className="ci-cartao">
          <header>
            <span className="ci-redondo ci-redondo-claro"><TrendingUp size={15} /></span>
            <h3>Fechado no mês</h3>
            <button type="button" className="ci-seta" aria-label="Ver placar" onClick={() => ir('placar')}><ArrowUpRight size={15} /></button>
          </header>
          <p className="ci-numero">
            <strong className="num">{veValores ? brl(fechadoMes) : `${(inicio?.unidades || []).filter((u) => ids.has(u.id)).reduce((s, u) => s + u.vendasMes, 0)} vendas`}</strong>
            {variacao != null && veValores && (
              <span>
                <b className={variacao >= 0 ? 'is-sobe' : 'is-desce'}>{variacao >= 0 ? '+' : ''}{variacao}%</b> / que o mês passado até hoje
              </span>
            )}
          </p>
          <Semicirculo valor={meta > 0 ? pct(fechadoMes, meta) : null} rotulo={meta > 0 ? 'Meta do mês' : 'Sem meta'} centro={meta > 0 ? `${pct(fechadoMes, meta)}%` : '—'} sub={meta > 0 ? `ritmo: ${brl(ritmo)} de ${brl(meta)}` : 'defina no Placar'} />
          <footer className="ci-legenda">
            {empresasDaRede.slice(0, 3).map((e) => (
              <span key={e.id} title={`Fechado no mês por ${e.nome}`}>
                <i style={{ background: e.cor }} /> {e.nome} {veValores ? brl(linhas.filter((l) => l.empresaId === e.id).reduce((s, l) => s + (l.fechadoMes || 0), 0)) : ''}
              </span>
            ))}
          </footer>
        </article>

        <article className="ci-cartao">
          <header>
            <span className="ci-redondo ci-redondo-claro"><MessageCircle size={15} /></span>
            <h3>Clientes por hora</h3>
            <button type="button" className="ci-seta" aria-label="Ver filas" onClick={() => ir('filas')}><ArrowUpRight size={15} /></button>
          </header>
          <p className="ci-numero">
            <strong className="num">{hojeTotal}</strong>
            <span>
              <b className="is-neutro">+{ultimaHora}</b> / nesta hora
            </span>
          </p>
          <Barras porHora={porHora} agoraH={agoraH} />
        </article>

        <article className="ci-cartao">
          <header>
            <span className="ci-redondo ci-redondo-claro"><ListChecks size={15} /></span>
            <h3>Processos no prazo</h3>
            <button type="button" className="ci-seta" aria-label="Ver gestão" onClick={() => ir('gestao')}><ArrowUpRight size={15} /></button>
          </header>
          <p className="ci-numero">
            <strong className="num">{noPrazo != null ? `${noPrazo}%` : '—'}</strong>
            <span>
              {op ? (
                <>
                  <b className={op.atrasados ? 'is-desce' : 'is-sobe'}>{op.atrasados || 0}</b> atrasados de {op.ativos || 0}
                </>
              ) : (
                'sem processos'
              )}
            </span>
          </p>
          <Pilula valor={noPrazo} rotulo={fin ? 'Recebido no mês' : 'Em andamento'} centro={fin ? brl((fin.recebidoMesCents || 0) / 100) : String(op?.ativos ?? 0)} />
          <footer className="ci-legenda">
            <span><i className="is-ok" /> {op?.emDia ?? 0} em dia</span>
            <span><i className="is-atencao" /> {op?.emRisco ?? 0} em risco</span>
            <span><i className="is-critica" /> {op?.atrasados ?? 0} atrasados</span>
          </footer>
        </article>

        <article className="ci-cartao">
          <header>
            <span className="ci-redondo ci-redondo-claro"><Timer size={15} /></span>
            <h3>Tempo de resposta</h3>
            <button type="button" className="ci-seta" aria-label="Ver placar" onClick={() => ir('placar')}><ArrowUpRight size={15} /></button>
          </header>
          <p className="ci-numero">
            <strong className="num">{resp != null ? `${resp.toLocaleString('pt-BR')} min` : '—'}</strong>
            <span>
              <b className={resp != null && resp <= 5 ? 'is-sobe' : 'is-desce'}>mediana</b> / 7 dias
            </span>
          </p>
          <div className="ci-relogio-caixa">
            <Relogio minutos={resp} />
            <div className="ci-relogio-centro">
              <small>Esperando agora</small>
              <strong className="num">{esperandoTotal}</strong>
            </div>
          </div>
        </article>
      </section>

      <section className="ci-baixo">
        <article className="ci-bloco">
          <header>
            <h3>Unidades</h3>
            <button type="button" className="ci-link" onClick={() => ir('placar')}>Ver todas <ArrowRight size={13} /></button>
          </header>
          <ul className="ci-unidades">
            {[...linhas]
              .sort((a, b) => ['critica', 'atencao', 'ok'].indexOf(saude(a)) - ['critica', 'atencao', 'ok'].indexOf(saude(b)))
              .map((l) => {
                const p = l.meta && l.fechadoMes != null ? Math.min(100, pct(l.fechadoMes, l.meta) || 0) : null;
                return (
                  <li key={l.id}>
                    <button type="button" onClick={() => onEntrar(l.id)}>
                      <i className={`ci-saude is-${saude(l)}`} title={NOME_SAUDE[saude(l)]} />
                      <span className="ci-un-nome">
                        <strong>{l.nome}</strong>
                        <small>{l.empresa}</small>
                      </span>
                      <span className="ci-un-meta" title={p != null ? `${p}% da meta` : 'sem meta'}>
                        <span style={{ width: `${p ?? 0}%` }} />
                      </span>
                      <span className="ci-un-num num">{brl(l.fechadoMes)}</span>
                      <span className={`ci-un-num num ${l.esperando ? 'is-quente' : ''}`} title="esperando resposta">
                        <MessageCircle size={12} /> {l.esperando}
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </article>

        <article className="ci-bloco">
          <header>
            <h3>Pede decisão</h3>
            <span className="ci-contagem num">{alertas.length + (op?.atrasados ? 1 : 0)}</span>
          </header>
          {!alertas.length && !op?.atrasados ? (
            <p className="ci-vazio">Nada pegando fogo. As unidades estão em dia.</p>
          ) : (
            <ul className="ci-alertas">
              {op?.atrasados ? (
                <li>
                  <button type="button" onClick={() => ir('gestao')}>
                    <AlertTriangle size={14} />
                    <span>
                      <strong>{op.atrasados} {op.atrasados === 1 ? 'processo atrasado' : 'processos atrasados'}</strong>
                      <small>na rede · ver na Gestão</small>
                    </span>
                  </button>
                </li>
              ) : null}
              {alertas.slice(0, 6).map((a, i) => (
                <li key={i}>
                  <button type="button" onClick={() => (a.tipo === 'espera' || a.tipo === 'fila' ? ir('filas', a.unidadeId) : ir('placar'))}>
                    {a.tipo === 'espera' || a.tipo === 'fila' ? <Clock3 size={14} /> : <AlertTriangle size={14} />}
                    <span>
                      <strong>{a.texto}</strong>
                      <small>{a.unidade}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>

        <article className="ci-bloco">
          <header>
            <h3>{eventosHoje.length ? 'Hoje na agenda' : 'Próximos 7 dias'}</h3>
            <button type="button" className="ci-link" onClick={() => ir('agenda')}>Agenda <ArrowRight size={13} /></button>
          </header>
          {!proximos.length ? (
            <p className="ci-vazio">Nenhuma reunião marcada. Marque uma com os gestores na Agenda.</p>
          ) : (
            <ul className="ci-agenda">
              {proximos.map((e) => (
                <li key={e.id}>
                  <span className="ci-agenda-hora num">{e.diaInteiro ? 'dia' : hora(e.inicio)}</span>
                  <i style={{ background: e.cor }} />
                  <span>
                    <strong>{e.titulo}</strong>
                    <small>
                      {e.tipoNome} · {e.onde}
                      {!eventosHoje.length ? ` · ${new Date(e.inicio).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric' })}` : ''}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {posts.length > 0 && (
            <div className="ci-mural">
              <h4>
                <Megaphone size={13} /> Mural
              </h4>
              {posts.slice(0, 2).map((p) => (
                <button key={p.id} type="button" className={p.pedeCiencia && !p.ciente ? 'is-pede' : ''} onClick={() => ir('agenda')}>
                  <strong>{p.titulo}</strong>
                  <small>
                    {p.autor} · {p.onde}
                    {p.pedeCiencia && !p.ciente ? ' · falta seu "ciente"' : ''}
                  </small>
                </button>
              ))}
            </div>
          )}
        </article>
      </section>
    </div>
  );
}
