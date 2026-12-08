// Andar da rede: a operação de todas as unidades vista de cima.
// Placar (uma linha por unidade) e Fila (todas as conversas esperando, numa lista só).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpDown, RefreshCw, Search } from 'lucide-react';
import { abrirConversaNaUnidade, abrirUnidade, chamarRede } from '../lib/rede';

type Alerta = { tipo: 'whatsapp' | 'espera' | 'fila' | 'meta'; texto: string };
export type LinhaPlacar = {
  id: string;
  nome: string;
  empresa: string;
  empresaId: string;
  cor: string;
  cidade: string;
  uf: string;
  esperando: number;
  semDono: number;
  maisAntigo: string | null;
  respostaMin: number | null;
  fechados: number;
  fechadoValor: number | null;
  fechadoMes: number | null;
  novos: number;
  conversao: number | null;
  mesaQtd: number;
  mesaValor: number | null;
  ultimaVenda: string | null;
  whatsapp: { total: number; conectados: number };
  meta: number | null;
  podeMeta: boolean;
  alertas: Alerta[];
  etapas?: { etapa: string; nome: string; qtd: number; valor: number | null }[];
  serie14?: { dia: string; valor: number | null; vendas: number }[];
  /** Linha que soma as unidades de uma empresa (placar por empresa). */
  grupo?: { unidades: number; comProblema: number };
};
export type ItemFila = {
  unidadeId: string;
  unidade: string;
  empresa: string;
  cor: string;
  contatoId: string;
  nome: string;
  trecho: string;
  desde: string;
  atendente: string | null;
  meu: boolean;
  etapa: string;
  valor: number | null;
};
type Periodo = 'hoje' | '7d' | '30d';

const brl = (v: number) =>
  v >= 1_000_000
    ? `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
    : v >= 10_000
      ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`
      : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const num = (v: number) => v.toLocaleString('pt-BR');
const ROTULO_PERIODO: Record<Periodo, string> = { hoje: 'hoje', '7d': 'em 7 dias', '30d': 'em 30 dias' };

export function espera(desde: string | null, agora: number) {
  if (!desde) return '';
  const m = Math.max(0, Math.round((agora - Date.parse(desde)) / 60000));
  if (m < 1) return 'agora';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${String(m % 60).padStart(2, '0')}`;
  const d = Math.floor(h / 24);
  return `${d} dia${d > 1 ? 's' : ''}`;
}
export const urgencia = (desde: string | null, agora: number) => {
  if (!desde) return '';
  const m = (agora - Date.parse(desde)) / 60000;
  return m > 60 ? 'is-grave' : m > 15 ? 'is-atencao' : '';
};
function minutos(m: number | null) {
  if (m === null) return '—';
  if (m < 1) return '< 1 min';
  if (m < 60) return `${Math.round(m)} min`;
  return `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}`;
}

async function pegar<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Não foi possível carregar.');
  return j as T;
}

/** Relógio que anda a cada 20 s: as esperas crescem na tela sem recarregar. */
function useAgora() {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 20000);
    return () => clearInterval(t);
  }, []);
  return agora;
}

// ─── Placar ──────────────────────────────────────────────────────────────────
type Ordem = 'atencao' | 'esperando' | 'resposta' | 'fechado' | 'meta' | 'mesa' | 'conversao';

export function PlacarRede({ onVerFila, onAbrirAqui, extra }: { onVerFila: (unidadeId?: string) => void; onAbrirAqui: () => void; extra?: React.ReactNode }) {
  const [periodo, setPeriodo] = useState<Periodo>(() => (localStorage.getItem('zf-placar-periodo') as Periodo) || 'hoje');
  const [linhas, setLinhas] = useState<LinhaPlacar[] | null>(null);
  const [erro, setErro] = useState('');
  const [ordem, setOrdem] = useState<Ordem>('atencao');
  const [empresa, setEmpresa] = useState('');
  const [por, setPorCru] = useState<'unidade' | 'empresa'>(() => (localStorage.getItem('zf-placar-por') as 'unidade' | 'empresa') || 'unidade');
  const setPor = (p: 'unidade' | 'empresa') => {
    localStorage.setItem('zf-placar-por', p);
    setPorCru(p);
  };
  const [editando, setEditando] = useState<string | null>(null);
  const agora = useAgora();

  const carregar = useCallback(() => {
    pegar<{ unidades: LinhaPlacar[] }>(`/api/rede/operacao/placar?periodo=${periodo}`).then(
      (j) => {
        setLinhas(j.unidades);
        setErro('');
      },
      (e) => setErro((e as Error).message)
    );
  }, [periodo]);
  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 30000);
    return () => clearInterval(t);
  }, [carregar]);

  const empresas = useMemo(() => {
    const m = new Map<string, { id: string; nome: string; cor: string }>();
    for (const l of linhas || []) m.set(l.empresaId, { id: l.empresaId, nome: l.empresa, cor: l.cor });
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome));
  }, [linhas]);

  // Unidades do filtro (os números do resumo vêm sempre delas).
  const doFiltro = useMemo(() => (linhas || []).filter((l) => !empresa || l.empresaId === empresa), [linhas, empresa]);
  // Por empresa: uma linha que soma as unidades dela.
  const porEmpresa = useMemo(() => {
    const m = new Map<string, LinhaPlacar[]>();
    for (const l of doFiltro) m.set(l.empresaId, [...(m.get(l.empresaId) || []), l]);
    return [...m.values()].map((us): LinhaPlacar => {
      const soma = (f: (l: LinhaPlacar) => number) => us.reduce((s, l) => s + f(l), 0);
      const algum = (f: (l: LinhaPlacar) => number | null) => (us.some((l) => f(l) !== null) ? soma((l) => f(l) || 0) : null);
      const respostas = us.map((l) => l.respostaMin).filter((x): x is number => x !== null);
      const antigos = us.map((l) => l.maisAntigo).filter((x): x is string => !!x).sort();
      const fechados = soma((l) => l.fechados);
      const novos = soma((l) => l.novos);
      const comProblema = us.filter((l) => l.alertas.length).length;
      return {
        ...us[0],
        id: us[0].empresaId,
        nome: us[0].empresa,
        cidade: '',
        uf: '',
        esperando: soma((l) => l.esperando),
        semDono: soma((l) => l.semDono),
        maisAntigo: antigos[0] || null,
        respostaMin: respostas.length ? Math.round((respostas.reduce((a, b) => a + b, 0) / respostas.length) * 10) / 10 : null,
        fechados,
        fechadoValor: algum((l) => l.fechadoValor),
        fechadoMes: algum((l) => l.fechadoMes),
        novos,
        conversao: novos > 0 ? Math.round((fechados / novos) * 100) : null,
        mesaQtd: soma((l) => l.mesaQtd),
        mesaValor: algum((l) => l.mesaValor),
        whatsapp: { total: soma((l) => l.whatsapp.total), conectados: soma((l) => l.whatsapp.conectados) },
        meta: algum((l) => l.meta),
        podeMeta: false,
        alertas: comProblema ? [{ tipo: 'fila', texto: `${comProblema} de ${us.length} ${us.length === 1 ? 'unidade pede' : 'unidades pedem'} atenção` }] : [],
        grupo: { unidades: us.length, comProblema },
      };
    });
  }, [doFiltro]);

  const visiveis = useMemo(() => {
    const ls = por === 'empresa' ? porEmpresa : doFiltro;
    const pct = (l: LinhaPlacar) => (l.meta ? (l.fechadoMes || 0) / l.meta : -1);
    const chave: Record<Ordem, (l: LinhaPlacar) => number> = {
      atencao: (l) => l.alertas.length * 1e6 + l.esperando,
      esperando: (l) => (l.maisAntigo ? agora - Date.parse(l.maisAntigo) : -1) + l.esperando,
      resposta: (l) => l.respostaMin ?? -1,
      fechado: (l) => l.fechadoValor ?? l.fechados,
      meta: (l) => -pct(l),
      mesa: (l) => l.mesaValor ?? l.mesaQtd,
      conversao: (l) => l.conversao ?? -1,
    };
    return [...ls].sort((a, b) => chave[ordem](b) - chave[ordem](a) || a.nome.localeCompare(b.nome));
  }, [por, porEmpresa, doFiltro, ordem, agora]);

  if (erro && !linhas) return <div className="pg-erro">{erro}</div>;
  if (!linhas) return <div className="pg-vazio">Lendo as unidades…</div>;

  const t = doFiltro.reduce(
    (s, l) => ({
      esperando: s.esperando + l.esperando,
      semDono: s.semDono + l.semDono,
      fechados: s.fechados + l.fechados,
      fechadoValor: s.fechadoValor + (l.fechadoValor || 0),
      mesa: s.mesa + (l.mesaValor || 0),
      problema: s.problema + (l.alertas.length ? 1 : 0),
      antigo: l.maisAntigo && (!s.antigo || l.maisAntigo < s.antigo) ? l.maisAntigo : s.antigo,
    }),
    { esperando: 0, semDono: 0, fechados: 0, fechadoValor: 0, mesa: 0, problema: 0, antigo: null as string | null }
  );
  const veValores = doFiltro.some((l) => l.fechadoValor !== null);

  const Cab = ({ id, children, dir }: { id: Ordem; children: React.ReactNode; dir?: boolean }) => (
    <button type="button" className={`pg-ordem ${ordem === id ? 'is-on' : ''} ${dir ? 'is-dir' : ''}`} onClick={() => setOrdem(ordem === id ? 'atencao' : id)} aria-pressed={ordem === id}>
      {children}
      <ArrowUpDown size={11} aria-hidden />
    </button>
  );

  return (
    <>
      <div className="pg-barra">
        <div className="pg-seg" role="radiogroup" aria-label="Período">
          {(['hoje', '7d', '30d'] as Periodo[]).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={periodo === p}
              className={periodo === p ? 'is-on' : ''}
              onClick={() => {
                localStorage.setItem('zf-placar-periodo', p);
                setPeriodo(p);
              }}
            >
              {p === 'hoje' ? 'Hoje' : p === '7d' ? '7 dias' : '30 dias'}
            </button>
          ))}
        </div>
        {empresas.length > 1 && (
          <div className="pg-seg" role="radiogroup" aria-label="Ver o placar">
            {(['unidade', 'empresa'] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={por === p} className={por === p ? 'is-on' : ''} onClick={() => setPor(p)}>
                {p === 'unidade' ? 'Por unidade' : 'Por empresa'}
              </button>
            ))}
          </div>
        )}
        {empresas.length > 1 && (
          <select className="pg-select" value={empresa} onChange={(e) => setEmpresa(e.target.value)} aria-label="Empresa">
            <option value="">Todas as empresas</option>
            {empresas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nome}
              </option>
            ))}
          </select>
        )}
        <span className="pg-barra-fim">
          {extra}
          <span className="pg-mudo pg-ao-vivo">Atualiza sozinho</span>
          <button type="button" className="pg-icone" onClick={carregar} aria-label="Atualizar agora">
            <RefreshCw size={15} />
          </button>
        </span>
      </div>

      <dl className="pg-resumo">
        <div className={t.esperando ? urgencia(t.antigo, agora) : ''}>
          <dt>Esperando resposta</dt>
          <dd className="num">{num(t.esperando)}</dd>
          <p>
            {t.esperando ? (
              <>
                o mais antigo {espera(t.antigo, agora) === 'agora' ? 'chegou agora' : `há ${espera(t.antigo, agora)}`}
                {t.semDono ? ` · ${t.semDono} sem atendente` : ''} ·{' '}
                <button type="button" className="pg-link" onClick={() => onVerFila()}>
                  ver a fila
                </button>
              </>
            ) : (
              'ninguém esperando'
            )}
          </p>
        </div>
        <div>
          <dt>Fechado {ROTULO_PERIODO[periodo]}</dt>
          <dd className="num">{veValores ? brl(t.fechadoValor) : num(t.fechados)}</dd>
          <p>
            {num(t.fechados)} {t.fechados === 1 ? 'venda' : 'vendas'}
          </p>
        </div>
        {veValores && (
          <div>
            <dt>Na mesa agora</dt>
            <dd className="num">{brl(t.mesa)}</dd>
            <p>em negociação nas {doFiltro.length} unidades</p>
          </div>
        )}
        <div className={t.problema ? 'is-atencao' : ''}>
          <dt>Unidades pedindo atenção</dt>
          <dd className="num">
            {t.problema}
            <small> de {doFiltro.length}</small>
          </dd>
          <p>{t.problema ? 'estão no topo da lista' : 'tudo em ordem'}</p>
        </div>
      </dl>

      <div className="pg-tabela is-placar" role="table" aria-label="Placar das unidades">
        <div className="pg-linha is-cabeca" role="row">
          <span role="columnheader">{por === 'empresa' ? 'Empresa' : 'Unidade'}</span>
          <span role="columnheader">
            <Cab id="esperando" dir>Esperando</Cab>
          </span>
          <span role="columnheader">
            <Cab id="resposta" dir>Resposta</Cab>
          </span>
          <span role="columnheader">
            <Cab id="fechado" dir>Fechado {ROTULO_PERIODO[periodo]}</Cab>
          </span>
          <span role="columnheader">
            <Cab id="meta">Meta do mês</Cab>
          </span>
          <span role="columnheader">
            <Cab id="mesa" dir>Na mesa</Cab>
          </span>
          <span role="columnheader">
            <Cab id="conversao" dir>Conv.</Cab>
          </span>
          <span role="columnheader">WhatsApp</span>
          <span role="columnheader">
            <span className="pg-sr">Ações</span>
          </span>
        </div>
        {visiveis.map((l) => {
          const pct = l.meta ? Math.round(((l.fechadoMes || 0) / l.meta) * 100) : null;
          const waOk = l.whatsapp.total > 0 && l.whatsapp.conectados === l.whatsapp.total;
          return (
            <div key={l.id} className={`pg-linha ${l.alertas.length ? 'is-alerta' : ''}`} role="row">
              <span className="pg-unidade-placar" role="cell">
                <span className="pg-unidade-nome">
                  <i className="pg-cor" style={{ background: l.cor }} aria-hidden />
                  <strong>{l.nome}</strong>
                </span>
                <small>{l.grupo ? `${l.grupo.unidades} ${l.grupo.unidades === 1 ? 'unidade' : 'unidades'}` : [l.empresa, [l.cidade, l.uf].filter(Boolean).join('/')].filter(Boolean).join(' · ')}</small>
                {l.alertas.length > 0 && (
                  <span className="pg-alertas">
                    {l.alertas.slice(0, 2).map((a) => (
                      <em key={a.tipo} className={`is-${a.tipo}`}>
                        {a.texto}
                      </em>
                    ))}
                  </span>
                )}
              </span>
              <span role="cell" className="pg-celula">
                {l.esperando ? (
                  <button type="button" className={`pg-espera ${urgencia(l.maisAntigo, agora)}`} onClick={() => onVerFila(l.grupo ? undefined : l.id)} title="Ver na fila">
                    <b className="num">{l.esperando}</b>
                    <small>{espera(l.maisAntigo, agora) === 'agora' ? 'agora' : `há ${espera(l.maisAntigo, agora)}`}</small>
                  </button>
                ) : (
                  <span className="pg-mudo">0</span>
                )}
              </span>
              <span role="cell" className={`pg-celula num ${l.respostaMin !== null && l.respostaMin > 15 ? 'is-lento' : ''}`}>
                {minutos(l.respostaMin)}
              </span>
              <span role="cell" className="pg-celula">
                <b className="num">{l.fechadoValor !== null ? brl(l.fechadoValor) : num(l.fechados)}</b>
                <small>
                  {num(l.fechados)} {l.fechados === 1 ? 'venda' : 'vendas'}
                </small>
              </span>
              <span role="cell" className="pg-celula">
                {editando === l.id ? (
                  <MetaEditor
                    atual={l.meta || 0}
                    onFechar={() => setEditando(null)}
                    onSalvar={async (v) => {
                      await chamarRede(`/api/rede/operacao/meta/${l.id}`, 'PATCH', { valor: v });
                      setEditando(null);
                      carregar();
                    }}
                  />
                ) : l.meta === null ? (
                  <span className="pg-mudo">—</span>
                ) : l.meta ? (
                  <button type="button" className="pg-meta" disabled={!l.podeMeta} onClick={() => setEditando(l.id)} title={l.podeMeta ? 'Mudar a meta' : undefined}>
                    <span className="pg-meta-barra" aria-hidden>
                      <span style={{ width: `${Math.min(100, pct || 0)}%`, background: (pct || 0) >= 100 ? '#16a34a' : 'var(--tinta-1)' }} />
                    </span>
                    <small className="num">
                      {pct}% de {brl(l.meta)}
                    </small>
                  </button>
                ) : l.podeMeta ? (
                  <button type="button" className="pg-link" onClick={() => setEditando(l.id)}>
                    definir meta
                  </button>
                ) : (
                  <span className="pg-mudo">sem meta</span>
                )}
              </span>
              <span role="cell" className="pg-celula">
                <b className="num">{l.mesaValor !== null ? brl(l.mesaValor) : num(l.mesaQtd)}</b>
                <small>{num(l.mesaQtd)} leads</small>
              </span>
              <span role="cell" className="pg-celula num">
                {l.conversao === null ? '—' : `${l.conversao}%`}
              </span>
              <span role="cell" className={`pg-wa ${waOk ? 'is-ok' : 'is-ruim'}`}>
                {l.whatsapp.total === 0 ? 'sem número' : waOk ? `${l.whatsapp.conectados} no ar` : `${l.whatsapp.total - l.whatsapp.conectados} fora`}
              </span>
              <span role="cell" className="pg-acoes">
                {l.grupo ? (
                  <button
                    type="button"
                    className="pg-btn is-quieto"
                    onClick={() => {
                      setEmpresa(l.empresaId);
                      setPor('unidade');
                    }}
                  >
                    Unidades <ArrowRight size={13} aria-hidden />
                  </button>
                ) : (
                  <EntrarNaUnidade id={l.id} nome={l.nome} onAbrirAqui={onAbrirAqui} />
                )}
              </span>
            </div>
          );
        })}
      </div>
      <p className="pg-nota">
        Fechado conta os leads que passaram para uma etapa de venda no período. Resposta é a mediana dos últimos 7 dias entre o cliente escrever e alguém responder (gente ou agente); por empresa, a média das unidades.
      </p>
    </>
  );
}

function EntrarNaUnidade({ id, nome, onAbrirAqui }: { id: string; nome: string; onAbrirAqui: () => void }) {
  const [indo, setIndo] = useState(false);
  return (
    <button
      type="button"
      className="pg-btn is-quieto"
      disabled={indo}
      aria-label={`Entrar em ${nome}`}
      onClick={async () => {
        setIndo(true);
        try {
          await abrirUnidade(id);
        } catch {
          setIndo(false);
          onAbrirAqui();
        }
      }}
    >
      {indo ? 'Abrindo…' : 'Entrar'} <ArrowRight size={13} aria-hidden />
    </button>
  );
}

function MetaEditor({ atual, onSalvar, onFechar }: { atual: number; onSalvar: (v: number) => Promise<void>; onFechar: () => void }) {
  const [v, setV] = useState(atual ? String(atual) : '');
  const [erro, setErro] = useState('');
  return (
    <form
      className="pg-meta-form"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await onSalvar(Number(v.replace(/\./g, '').replace(',', '.')) || 0);
        } catch (x) {
          setErro((x as Error).message);
        }
      }}
    >
      <input className="input" autoFocus inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} placeholder="R$ por mês" aria-label="Meta do mês em reais" onKeyDown={(e) => e.key === 'Escape' && onFechar()} />
      <button type="submit" className="pg-btn is-primario">
        Ok
      </button>
      {erro && <span className="pg-erro-mini">{erro}</span>}
    </form>
  );
}

// ─── Fila ────────────────────────────────────────────────────────────────────
export function FilaRede({ unidadeInicial, onAbrirAqui }: { unidadeInicial?: string; onAbrirAqui: (contatoId: string) => void }) {
  const [itens, setItens] = useState<ItemFila[] | null>(null);
  const [total, setTotal] = useState(0);
  const [erro, setErro] = useState('');
  const [unidade, setUnidade] = useState(unidadeInicial || '');
  const [soSemDono, setSoSemDono] = useState(false);
  const [q, setQ] = useState('');
  const [abrindo, setAbrindo] = useState('');
  const agora = useAgora();

  const carregar = useCallback(() => {
    pegar<{ itens: ItemFila[]; total: number }>('/api/rede/operacao/fila').then(
      (j) => {
        setItens(j.itens);
        setTotal(j.total);
        setErro('');
      },
      (e) => setErro((e as Error).message)
    );
  }, []);
  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 15000);
    return () => clearInterval(t);
  }, [carregar]);

  const unidades = useMemo(() => {
    const m = new Map<string, { id: string; nome: string; n: number }>();
    for (const i of itens || []) {
      const x = m.get(i.unidadeId) || { id: i.unidadeId, nome: i.unidade, n: 0 };
      x.n += 1;
      m.set(i.unidadeId, x);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [itens]);

  const busca = q
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  const visiveis = (itens || []).filter(
    (i) =>
      (!unidade || i.unidadeId === unidade) &&
      (!soSemDono || !i.atendente) &&
      (!busca || `${i.nome} ${i.trecho} ${i.unidade}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(busca))
  );

  if (erro && !itens) return <div className="pg-erro">{erro}</div>;
  if (!itens) return <div className="pg-vazio">Lendo as conversas…</div>;

  return (
    <>
      <div className="pg-barra">
        <label className="pg-busca">
          <Search size={15} aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente ou mensagem" aria-label="Buscar na fila" />
        </label>
        <select className="pg-select" value={unidade} onChange={(e) => setUnidade(e.target.value)} aria-label="Unidade">
          <option value="">Todas as unidades ({num(itens.length)})</option>
          {unidades.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nome} ({u.n})
            </option>
          ))}
        </select>
        <label className="pg-check">
          <input type="checkbox" checked={soSemDono} onChange={(e) => setSoSemDono(e.target.checked)} /> Só sem atendente
        </label>
        <span className="pg-barra-fim">
          <span className="pg-mudo">
            {num(visiveis.length)} {visiveis.length === 1 ? 'conversa' : 'conversas'}
            {total > itens.length ? ` · mostrando as ${num(itens.length)} mais antigas` : ''}
          </span>
          <button type="button" className="pg-icone" onClick={carregar} aria-label="Atualizar agora">
            <RefreshCw size={15} />
          </button>
        </span>
      </div>

      {visiveis.length === 0 ? (
        <div className="pg-tabela">
          <div className="pg-vazio">{itens.length ? 'Nada com esses filtros.' : 'Ninguém esperando resposta em nenhuma unidade.'}</div>
        </div>
      ) : (
        <div className="pg-tabela is-fila" role="table" aria-label="Conversas esperando resposta">
          <div className="pg-linha is-cabeca" role="row">
            <span role="columnheader">Esperando</span>
            <span role="columnheader">Cliente e última mensagem</span>
            <span role="columnheader">Unidade</span>
            <span role="columnheader">Com quem</span>
            <span role="columnheader">
              <span className="pg-sr">Abrir</span>
            </span>
          </div>
          {visiveis.map((i) => (
            <div key={`${i.unidadeId}:${i.contatoId}`} className="pg-linha" role="row">
              <span role="cell" className={`pg-espera-txt num ${urgencia(i.desde, agora)}`}>
                {espera(i.desde, agora)}
              </span>
              <span role="cell" className="pg-conversa">
                <strong>{i.nome}</strong>
                <span>{i.trecho}</span>
              </span>
              <span role="cell" className="pg-unidade-nome">
                <i className="pg-cor" style={{ background: i.cor }} aria-hidden />
                <span>{i.unidade}</span>
              </span>
              <span role="cell" className={i.atendente ? '' : 'pg-sem-dono'}>
                {i.meu ? 'Você' : i.atendente || 'Sem atendente'}
              </span>
              <span role="cell" className="pg-acoes">
                <button
                  type="button"
                  className="pg-btn"
                  disabled={abrindo === i.contatoId}
                  onClick={async () => {
                    setAbrindo(i.contatoId);
                    try {
                      await abrirConversaNaUnidade(i.unidadeId, i.contatoId, onAbrirAqui);
                    } finally {
                      setAbrindo('');
                    }
                  }}
                >
                  {abrindo === i.contatoId ? 'Abrindo…' : 'Responder'}
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
