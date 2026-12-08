// Financeiro da Central: o caixa de cada unidade (ou empresa) lado a lado.
// Os números vêm do mesmo cálculo da tela Financeiro de cada unidade.
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, PiggyBank, Receipt, Scale, TrendingUp, Wallet } from 'lucide-react';
import { Area, Barras, Kpi, KpiGrade, Painel, Ranking, Rosca } from './ui/Kit';
import { useRede } from '../lib/rede';
import { RateiosEmpresa } from './RateiosEmpresa';

type Linha = {
  id: string;
  nome: string;
  cidade: string;
  uf: string;
  empresaId: string;
  empresa: string;
  cor: string;
  erro?: string;
  entrou: number;
  saiu: number;
  caixa: number;
  resultado: number;
  margem: number | null;
  aReceber: number;
  aReceberVencido: number;
  aPagar: number;
  aPagarVencido: number;
  saldoContas: number;
  serie: { dia: string; entrou: number; saiu: number }[];
  despesas: { categoria: string; valor: number }[];
  unidades?: number;
  /** Parte dos custos da empresa no período (já descontada do caixa). */
  rateio?: number;
};
type Coluna = 'nome' | 'entrou' | 'saiu' | 'caixa' | 'margem' | 'aReceber' | 'aPagar';

/** Reais curtos: R$ 1,2 mi, R$ 345 mil, R$ 9.870 (com sinal quando negativo). */
export function reais(v: number) {
  const s = v < 0 ? '−' : '';
  const a = Math.abs(v);
  const corpo =
    a >= 1_000_000
      ? `R$ ${(a / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
      : a >= 10_000
        ? `R$ ${(a / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`
        : `R$ ${Math.round(a).toLocaleString('pt-BR')}`;
  return s + corpo;
}
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v)}%`);

function somar(ls: Linha[], base: Pick<Linha, 'id' | 'nome' | 'empresaId' | 'empresa' | 'cor' | 'cidade' | 'uf'>): Linha {
  const s = (k: keyof Linha) => ls.reduce((n, l) => n + (Number(l[k]) || 0), 0);
  const dias = new Map<string, { dia: string; entrou: number; saiu: number }>();
  for (const l of ls)
    for (const d of l.serie || []) {
      const x = dias.get(d.dia) || { dia: d.dia, entrou: 0, saiu: 0 };
      x.entrou += d.entrou;
      x.saiu += d.saiu;
      dias.set(d.dia, x);
    }
  const cats = new Map<string, number>();
  for (const l of ls) for (const d of l.despesas || []) cats.set(d.categoria, (cats.get(d.categoria) || 0) + d.valor);
  const entrou = s('entrou');
  const resultado = s('resultado');
  return {
    ...base,
    entrou,
    saiu: s('saiu'),
    caixa: s('caixa'),
    resultado,
    margem: entrou > 0 ? (resultado / entrou) * 100 : null,
    aReceber: s('aReceber'),
    aReceberVencido: s('aReceberVencido'),
    aPagar: s('aPagar'),
    aPagarVencido: s('aPagarVencido'),
    saldoContas: s('saldoContas'),
    rateio: s('rateio'),
    serie: [...dias.values()].sort((a, b) => a.dia.localeCompare(b.dia)),
    despesas: [...cats.entries()].map(([categoria, valor]) => ({ categoria, valor })).sort((a, b) => b.valor - a.valor),
    unidades: ls.length,
  };
}

/** Barras do caixa: o que entrou para cima, o que saiu para baixo. */
function CaixaDiaADia({ serie, dias }: { serie: Linha['serie']; dias: number }) {
  const [foco, setFoco] = useState<number | null>(null);
  // Completa os dias sem movimento, para o eixo não pular.
  const pontos = useMemo(() => {
    const porDia = new Map(serie.map((d) => [d.dia, d]));
    const hoje = new Date();
    return Array.from({ length: dias }, (_, i) => {
      const d = new Date(hoje.getTime() - (dias - 1 - i) * 86400_000).toISOString().slice(0, 10);
      return porDia.get(d) || { dia: d, entrou: 0, saiu: 0 };
    });
  }, [serie, dias]);
  const max = Math.max(1, ...pontos.map((p) => Math.max(p.entrou, p.saiu)));
  const W = 1000;
  const H = 200;
  const meio = H / 2;
  const passo = W / pontos.length;
  const larg = Math.max(2, Math.min(18, passo * 0.62));
  const p = foco != null ? pontos[foco] : null;
  const rotulo = (d: string) => d.split('-').reverse().slice(0, 2).join('/');
  return (
    <div className="fr-caixa">
      <div className="fr-caixa-info" aria-live="polite">
        {p ? (
          <>
            <b>{rotulo(p.dia)}</b>
            <span className="is-entrou">entrou {reais(p.entrou)}</span>
            <span className="is-saiu">saiu {reais(p.saiu)}</span>
          </>
        ) : (
          <>
            <span className="is-entrou">
              <i aria-hidden /> Entrou
            </span>
            <span className="is-saiu">
              <i aria-hidden /> Saiu
            </span>
          </>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Caixa dos últimos ${dias} dias`} onMouseLeave={() => setFoco(null)}>
        <line x1="0" x2={W} y1={meio} y2={meio} className="fr-eixo" />
        {pontos.map((d, i) => {
          const x = i * passo + (passo - larg) / 2;
          const hIn = (d.entrou / max) * (meio - 6);
          const hOut = (d.saiu / max) * (meio - 6);
          return (
            <g key={d.dia} className={foco === i ? 'is-foco' : ''} onMouseEnter={() => setFoco(i)}>
              <rect x={i * passo} y="0" width={passo} height={H} className="fr-alvo" />
              {hIn > 0 && <rect x={x} y={meio - hIn - 1} width={larg} height={hIn} rx={Math.min(4, larg / 2)} className="fr-in" />}
              {hOut > 0 && <rect x={x} y={meio + 1} width={larg} height={hOut} rx={Math.min(4, larg / 2)} className="fr-out" />}
            </g>
          );
        })}
      </svg>
      <div className="fr-caixa-eixo" aria-hidden>
        <span>{rotulo(pontos[0].dia)}</span>
        <span>{rotulo(pontos[Math.floor(pontos.length / 2)].dia)}</span>
        <span>hoje</span>
      </div>
    </div>
  );
}

export function FinanceiroRede({ onEntrar }: { onEntrar: (unidadeId: string) => void }) {
  const rede = useRede();
  const [dias, setDiasCru] = useState<number>(() => Number(localStorage.getItem('zf-fin-dias')) || 30);
  const [por, setPorCru] = useState<'unidade' | 'empresa'>(() => (localStorage.getItem('zf-fin-por') as 'unidade' | 'empresa') || 'unidade');
  const [empresa, setEmpresa] = useState('');
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [erro, setErro] = useState('');
  const [versao, setVersao] = useState(0);
  const [ordem, setOrdem] = useState<{ col: Coluna; desc: boolean }>({ col: 'caixa', desc: true });
  const setDias = (d: number) => {
    localStorage.setItem('zf-fin-dias', String(d));
    setDiasCru(d);
  };
  const setPor = (p: 'unidade' | 'empresa') => {
    localStorage.setItem('zf-fin-por', p);
    setPorCru(p);
  };

  useEffect(() => {
    let vivo = true;
    setErro('');
    fetch(`/api/rede/financeiro?dias=${dias}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Não deu para carregar o financeiro.');
        // "Sobrou" já vem descontado do rateio dos custos da empresa.
        if (vivo) setLinhas((j.unidades as Linha[]).map((l) => (l.erro ? l : { ...l, caixa: l.caixa - (l.rateio || 0) })));
      })
      .catch((e) => vivo && setErro((e as Error).message));
    return () => {
      vivo = false;
    };
  }, [dias, versao]);

  const validas = (linhas || []).filter((l) => !l.erro);
  const doFiltro = validas.filter((l) => !empresa || l.empresaId === empresa);
  const total = useMemo(() => somar(doFiltro, { id: 'total', nome: 'Total', empresaId: '', empresa: '', cor: 'var(--tinta-1)', cidade: '', uf: '' }), [doFiltro]);
  const tabela = useMemo(() => {
    const base =
      por === 'empresa'
        ? [...new Set(doFiltro.map((l) => l.empresaId))].map((id) => {
            const ls = doFiltro.filter((l) => l.empresaId === id);
            return somar(ls, { id, nome: ls[0].empresa, empresaId: id, empresa: ls[0].empresa, cor: ls[0].cor, cidade: '', uf: '' });
          })
        : doFiltro;
    const v = (l: Linha) => (ordem.col === 'nome' ? l.nome : (l[ordem.col] as number | null) ?? -Infinity);
    return [...base].sort((a, b) => {
      const x = v(a);
      const y = v(b);
      const c = typeof x === 'string' ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return ordem.desc ? -c : c;
    });
  }, [doFiltro, por, ordem]);
  const empresasComFin = rede.empresas.filter((e) => validas.some((l) => l.empresaId === e.id));
  const maxCaixa = Math.max(1, ...tabela.map((l) => Math.abs(l.caixa)));

  const fluxo = useMemo(() => {
    const porDia = new Map(total.serie.map((d) => [d.dia, d]));
    const hoje = new Date();
    const pts = Array.from({ length: dias }, (_, i) => {
      const d = new Date(hoje.getTime() - (dias - 1 - i) * 86400_000).toISOString().slice(0, 10);
      return porDia.get(d) || { dia: d, entrou: 0, saiu: 0 };
    });
    const passo = dias <= 30 ? 1 : 7;
    const grupos: { dia: string; entrou: number; saiu: number }[] = [];
    for (let i = pts.length % passo; i < pts.length; i += passo) {
      const g = pts.slice(i, i + passo);
      grupos.push({ dia: g[0].dia, entrou: g.reduce((a, x) => a + x.entrou, 0), saiu: g.reduce((a, x) => a + x.saiu, 0) });
    }
    const rot = (d: string) => d.split('-').reverse().slice(0, 2).join('/');
    return { rotulos: grupos.map((g) => rot(g.dia)), entrou: grupos.map((g) => g.entrou), saiu: grupos.map((g) => g.saiu) };
  }, [total.serie, dias]);
  const serieKpi = useMemo(() => {
    const k = Math.max(1, Math.ceil(fluxo.entrou.length / 12));
    const agrupa = (v: number[]) => v.reduce<number[]>((a, x, i) => (i % k === 0 ? [...a, x] : (a[a.length - 1] += x, a)), []);
    return { entrou: agrupa(fluxo.entrou), saiu: agrupa(fluxo.saiu) };
  }, [fluxo]);

  const Cab = ({ col, children, dir }: { col: Coluna; children: React.ReactNode; dir?: boolean }) => (
    <button
      type="button"
      className={`fr-cab ${dir ? 'is-dir' : ''} ${ordem.col === col ? 'is-on' : ''}`}
      aria-sort={ordem.col === col ? (ordem.desc ? 'descending' : 'ascending') : 'none'}
      onClick={() => setOrdem((o) => ({ col, desc: o.col === col ? !o.desc : col !== 'nome' }))}
    >
      {children}
      {ordem.col === col && <span aria-hidden>{ordem.desc ? '↓' : '↑'}</span>}
    </button>
  );

  if (erro) return <div className="pg-vazio">{erro}</div>;
  if (!linhas) return <div className="pg-vazio">Carregando o financeiro das unidades…</div>;
  if (!validas.length)
    return <div className="pg-vazio">{linhas.length ? 'Não deu para ler o financeiro das unidades agora.' : 'Seu cargo não vê o financeiro de nenhuma unidade.'}</div>;

  return (
    <div className="fr">
      <KpiGrade min={200}>
        <Kpi icon={ArrowDownLeft} rotulo="Entrou no caixa" valor={reais(total.entrou)} serie={serieKpi.entrou} sub={`${dias} dias, dinheiro pago de verdade`} />
        <Kpi icon={ArrowUpRight} rotulo="Saiu do caixa" valor={reais(total.saiu)} serie={serieKpi.saiu} sub={`${total.despesas.length} categoria(s) de despesa`} />
        <Kpi icon={Scale} destaque rotulo="Sobrou no período" valor={reais(total.caixa)} sub={total.rateio ? `depois de ${reais(total.rateio)} de rateio` : total.margem == null ? 'sem receita no período' : `margem de ${pct(total.margem)}`} />
        <Kpi icon={PiggyBank} rotulo="A receber" valor={reais(total.aReceber)} sub={total.aReceberVencido > 0 ? <span className="fr-venc">{reais(total.aReceberVencido)} vencido</span> : 'nada vencido'} meta={total.aReceber ? 1 - total.aReceberVencido / total.aReceber : null} />
        <Kpi icon={Receipt} rotulo="A pagar" valor={reais(total.aPagar)} sub={total.aPagarVencido > 0 ? <span className="fr-venc">{reais(total.aPagarVencido)} vencido</span> : 'em dia'} />
      </KpiGrade>

      <div className="ct-barra">
        <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Empresa">
          <button type="button" role="radio" aria-checked={!empresa} className={!empresa ? 'is-on' : ''} onClick={() => setEmpresa('')}>
            Todas
          </button>
          {empresasComFin.map((e) => (
            <button key={e.id} type="button" role="radio" aria-checked={empresa === e.id} className={empresa === e.id ? 'is-on' : ''} onClick={() => setEmpresa(e.id)}>
              <i style={{ background: e.cor }} aria-hidden /> {e.nome}
            </button>
          ))}
        </div>
        <span className="fr-controles">
          <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Período">
            {[7, 30, 90].map((d) => (
              <button key={d} type="button" role="radio" aria-checked={dias === d} className={dias === d ? 'is-on' : ''} onClick={() => setDias(d)}>
                {d} dias
              </button>
            ))}
          </div>
          <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Agrupar">
            <button type="button" role="radio" aria-checked={por === 'unidade'} className={por === 'unidade' ? 'is-on' : ''} onClick={() => setPor('unidade')}>
              Por unidade
            </button>
            <button type="button" role="radio" aria-checked={por === 'empresa'} className={por === 'empresa' ? 'is-on' : ''} onClick={() => setPor('empresa')}>
              Por empresa
            </button>
          </div>
        </span>
      </div>

      <div className="k-grade-paineis">
        <Painel icon={TrendingUp} titulo="Fluxo de caixa" sub={`${empresa ? empresasComFin.find((e) => e.id === empresa)?.nome : 'Toda a rede'} · ${dias <= 30 ? 'dia a dia' : 'semana a semana'}`} span={2}>
          <Area series={[{ nome: 'Entrou', tom: 'escuro' }, { nome: 'Saiu', tom: 'neutro' }]} rotulos={fluxo.rotulos} valores={[fluxo.entrou, fluxo.saiu]} fmt={reais} altura={230} />
        </Painel>
        <Painel icon={Wallet} titulo="Para onde vai o dinheiro" sub={`Despesas pagas em ${dias} dias`}>
          {total.despesas.length === 0 ? (
            <p className="ct-vazio">Nenhuma despesa no período.</p>
          ) : (
            <Rosca
              tamanho={140}
              fmt={reais}
              sub="saiu"
              partes={[...total.despesas.slice(0, 5).map((d) => ({ rotulo: d.categoria, valor: d.valor })), ...(total.despesas.length > 5 ? [{ rotulo: 'Outras', valor: total.despesas.slice(5).reduce((a, d) => a + d.valor, 0) }] : [])]}
            />
          )}
        </Painel>
        {tabela.length > 1 && (
          <Painel icon={Scale} titulo={por === 'empresa' ? 'Entrou e saiu por empresa' : 'Entrou e saiu por unidade'} sub="Quem gera caixa e quem consome" span={2}>
            <Barras series={[{ nome: 'Entrou', tom: 'escuro' }, { nome: 'Saiu', tom: 'neutro' }]} pontos={tabela.map((l) => ({ rotulo: l.nome, valores: [l.entrou, l.saiu] }))} fmt={reais} altura={200} />
          </Painel>
        )}
        {tabela.length > 1 && (
          <Painel icon={AlertTriangle} titulo="Quem mais deve receber" sub="A receber em aberto (vermelho = vencido)">
            <Ranking fmt={reais} itens={[...tabela].sort((a, b) => b.aReceber - a.aReceber).map((l) => ({ rotulo: l.nome, sub: l.aReceberVencido ? `${reais(l.aReceberVencido)} vencido` : 'nada vencido', valor: l.aReceber, cor: l.aReceberVencido ? '#d92d20' : 'var(--tinta-1)' }))} />
          </Painel>
        )}
      </div>

      <section className={`ct-painel fr-tabela ${por === 'empresa' ? 'is-empresa' : ''}`} aria-label={por === 'empresa' ? 'Financeiro por empresa' : 'Financeiro por unidade'}>
        <div className="fr-linha is-cabeca" role="row">
          <Cab col="nome">{por === 'empresa' ? 'Empresa' : 'Unidade'}</Cab>
          <Cab col="entrou" dir>
            Entrou
          </Cab>
          <Cab col="saiu" dir>
            Saiu
          </Cab>
          <Cab col="caixa">Sobrou</Cab>
          <Cab col="margem" dir>
            Margem
          </Cab>
          <Cab col="aReceber" dir>
            A receber
          </Cab>
          <Cab col="aPagar" dir>
            A pagar
          </Cab>
          <span aria-hidden />
        </div>
        {tabela.map((l) => (
          <div key={l.id} className="fr-linha" role="row">
            <span className="fr-nome">
              <i style={{ background: l.cor }} aria-hidden />
              <span>
                <strong>{l.nome}</strong>
                <small>{por === 'empresa' ? `${l.unidades} ${l.unidades === 1 ? 'unidade' : 'unidades'}` : [l.empresa, l.cidade].filter(Boolean).join(' · ')}</small>
              </span>
            </span>
            <span className="num is-dir">{reais(l.entrou)}</span>
            <span className="num is-dir">{reais(l.saiu)}</span>
            <span className="fr-sobrou">
              <span className="fr-sobrou-trilho" aria-hidden>
                <i className={l.caixa < 0 ? 'is-neg' : ''} style={{ width: `${(Math.abs(l.caixa) / maxCaixa) * 100}%` }} />
              </span>
              <b className={`num ${l.caixa < 0 ? 'is-neg' : ''}`}>{reais(l.caixa)}</b>
              {!!l.rateio && <small className="fr-rateio num">{reais(l.rateio)} de rateio</small>}
            </span>
            <span className={`num is-dir ${l.margem != null && l.margem < 0 ? 'is-neg' : ''}`}>{pct(l.margem)}</span>
            <span className="num is-dir fr-aberto">
              {reais(l.aReceber)}
              {l.aReceberVencido > 0 && <small className="is-grave">{reais(l.aReceberVencido)} vencido</small>}
            </span>
            <span className="num is-dir fr-aberto">
              {reais(l.aPagar)}
              {l.aPagarVencido > 0 && <small className="is-alerta">{reais(l.aPagarVencido)} vencido</small>}
            </span>
            {por === 'empresa' ? (
              <button type="button" className="ct-tag fr-acao" onClick={() => (setEmpresa(l.empresaId), setPor('unidade'))}>
                Unidades →
              </button>
            ) : (
              <button type="button" className="ct-redondo fr-acao" onClick={() => onEntrar(l.id)} aria-label={`Abrir o financeiro de ${l.nome}`} title="Entrar na unidade">
                <ArrowUpRight size={15} />
              </button>
            )}
          </div>
        ))}
        {(linhas || []).some((l) => l.erro) && <p className="ct-vazio fr-nota">Algumas unidades não puderam ser lidas agora e ficaram de fora.</p>}
        <p className="ct-vazio fr-nota">
          “Entrou” e “saiu” é o que foi pago de verdade no período. “Sobrou” é a diferença{total.rateio ? ', já descontada a parte de cada unidade nos custos da empresa' : ''}. “A receber” e “a pagar” são os lançamentos em aberto, de qualquer data.
        </p>
      </section>
      <RateiosEmpresa empresaFiltro={empresa} onMudou={() => setVersao((v) => v + 1)} />
    </div>
  );
}
