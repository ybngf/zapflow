// Central de gestão (V2, Fase 6): as visões do dono e do gestor, e a pergunta em português.
// Todo número abre a lista de origem; cada item abre o processo ou o cliente (na unidade aberta).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, BarChart3, Briefcase, Building2, CalendarClock, CircleDollarSign, Clock3, FileSignature, Hourglass, HeartPulse, Layers, Lock, MessageSquareWarning, Percent, PiggyBank, RefreshCcw, Repeat, Search, ShieldAlert, Sparkles, Star, ThumbsDown, TrendingUp, Truck, UserX, Users, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Avatar, Distribuicao, Kpi, KpiGrade, Painel, Ranking, type Tom } from './ui/Kit';
import { chamar, reais } from '../lib/processos';
import { abrirUnidade } from '../lib/rede';
import { hm } from './Horas';

type Ir = { tipo: 'processo' | 'cliente'; id: string; clienteId?: string } | null;
type Item = { ir: Ir; titulo: string; cliente?: string; responsavel?: string; texto: string; unidadeId?: string; unidade?: string };
type Visao = { numeros: Record<string, number | null>; listas: Record<string, Item[]> };
type Gargalo = { modelo: string; etapa: string; vezes: number; atrasos: number; travas: number; mediaDias: number; taxa: number | null; exemplos: Item[] };
type Central = {
  escopo: 'unidade' | 'rede';
  unidades: { id: string; nome: string; empresa: string; visoes: string[] }[];
  executiva: Record<string, number | null>;
  operacional?: Visao & { gargalos: Gargalo[] };
  equipes?: Visao & { pessoas: { id: string; nome: string; unidade?: string; abertas: number; andamento: number; atrasadas: number; travadas: number; processos: number; horasSemana: number; extrasSemana: number; itens: Item[] }[] };
  contratual?: Visao;
  financeira?: Visao & { porUnidade?: (Record<string, number | null> & { unidade: string })[] };
  qualidade?: Visao & { porResponsavel: { nome: string; unidade?: string; notaMedia: number | null; entregas: number; nps: number | null; respostasNps: number }[] };
  carteira?: Visao & { porVendedor: { nome: string; unidade?: string; lead: number; ativo: number; em_risco: number; inativo: number; perdido: number }[] };
};
type Aba = 'operacional' | 'contratual' | 'financeira' | 'equipes' | 'qualidade' | 'carteira';

const ABAS: { id: Aba; nome: string; Icon: typeof BarChart3 }[] = [
  { id: 'operacional', nome: 'Operacional', Icon: Briefcase },
  { id: 'contratual', nome: 'Contratual', Icon: FileSignature },
  { id: 'financeira', nome: 'Financeira', Icon: Wallet },
  { id: 'equipes', nome: 'Equipes', Icon: Users },
  { id: 'qualidade', nome: 'Qualidade', Icon: Star },
  { id: 'carteira', nome: 'Carteira', Icon: HeartPulse },
];
const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);
const n = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString('pt-BR'));
const pctTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${String(v).replace('.', ',')}%`);

/** Abre um processo/cliente de outra unidade: entra nela e abre ao carregar (App lê 'zf-abrir-depois'). */
export function abrirEmOutraUnidade(unidadeId: string, ir: NonNullable<Ir>) {
  sessionStorage.setItem('zf-abrir-depois', JSON.stringify({ tipo: ir.tipo, id: ir.id }));
  void abrirUnidade(unidadeId, ir.tipo === 'processo' ? 'processos' : 'customers').catch(() => sessionStorage.removeItem('zf-abrir-depois'));
}

export function GestaoModule({ unidadeAtualId, multi, abrir, naCentral }: { unidadeAtualId: string | null; multi: boolean; abrir: (ir: NonNullable<Ir>) => void; naCentral?: { empresas: { id: string; nome: string }[] } }) {
  const [escopo, setEscopo] = useState<'unidade' | 'rede'>(naCentral ? 'rede' : 'unidade');
  const [empresa, setEmpresa] = useState('');
  const [resp, setResp] = useState('');
  const [c, setC] = useState<Central | null>(null);
  const [erro, setErro] = useState('');
  const [aba, setAba] = useState<Aba>('operacional');
  const [lista, setLista] = useState<{ titulo: string; itens: Item[] } | null>(null);

  const carregar = useCallback(async () => {
    try {
      const q = new URLSearchParams({ escopo, ...(resp ? { responsavel: resp } : {}), ...(empresa ? { empresa } : {}) });
      const r = await chamar<Central>(`/api/gestao?${q}`);
      setC(r);
      setErro('');
      if (!r[aba]) setAba((ABAS.find((a) => r[a.id]) || ABAS[0]).id);
    } catch (e) {
      setErro(msg(e, 'Falha ao carregar a Central.'));
    }
  }, [escopo, resp, aba, empresa]);
  useEffect(() => {
    void carregar();
  }, [escopo, resp, empresa]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setLista(null), [aba, escopo, resp]);

  const pessoas = useMemo(() => (c?.equipes?.pessoas || []).filter((p) => p.id !== 'ninguem'), [c]);
  if (!c) return <div className="miolo"><p className="cab-vazio">{erro || 'Montando a Central…'}</p></div>;
  const e = c.executiva;
  const abrirItem = (i: Item) => {
    if (!i.ir) return;
    if (i.unidadeId && i.unidadeId !== unidadeAtualId) return abrirEmOutraUnidade(i.unidadeId, i.ir);
    abrir(i.ir);
  };
  const Num = ({ rotulo, valor, tom, itens, titulo, dica, icon, pastel, destaque }: { rotulo: string; valor: string; tom?: string; itens?: Item[]; titulo?: string; dica?: string; icon?: LucideIcon; pastel?: boolean; destaque?: boolean }) => {
    if (valor === '0' && (tom === 'erro' || tom === 'alerta')) tom = '';
    const sel = Boolean(lista && titulo && lista.titulo === titulo);
    const t: Tom = tom === 'erro' ? 'erro' : tom === 'alerta' ? 'alerta' : tom === 'ok' ? 'ok' : (tom as Tom) || 'neutro';
    return (
      <Kpi
        icon={icon}
        tom={t}
        rotulo={rotulo.charAt(0).toUpperCase() + rotulo.slice(1)}
        valor={valor}
        pastel={pastel}
        destaque={destaque}
        sel={sel}
        title={dica || (itens ? 'Ver de onde vem' : undefined)}
        onClick={itens ? () => setLista(sel ? null : { titulo: titulo || rotulo, itens: itens || [] }) : undefined}
      />
    );
  };

  const abasNav = (
    <div className="segmentado gst-abas" role="tablist" aria-label="Visões">
      {ABAS.filter((a) => c[a.id]).map(({ id, nome, Icon }) => (
        <button key={id} type="button" role="tab" aria-selected={aba === id} className={aba === id ? 'active' : ''} onClick={() => setAba(id)}>
          <Icon size={14} /> {nome}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`miolo gst ${naCentral ? 'is-central' : 'ci mz gst-ci'}`}>
      <div className="trk-toolbar gst-topo">
        {naCentral && abasNav}
        {naCentral && naCentral.empresas.length > 1 && (
          <label className="gst-resp">
            <span>Empresa</span>
            <select className="input" value={empresa} onChange={(ev) => setEmpresa(ev.target.value)}>
              <option value="">Todas</option>
              {naCentral.empresas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </label>
        )}
        {multi && !naCentral && (
          <div className="segmentado" role="tablist" aria-label="Escopo">
            <button type="button" role="tab" aria-selected={escopo === 'unidade'} className={escopo === 'unidade' ? 'active' : ''} onClick={() => setEscopo('unidade')}>Esta unidade</button>
            <button type="button" role="tab" aria-selected={escopo === 'rede'} className={escopo === 'rede' ? 'active' : ''} onClick={() => setEscopo('rede')}>Todas as minhas unidades{c.escopo === 'rede' ? ` (${c.unidades.length})` : ''}</button>
          </div>
        )}
        {pessoas.length > 0 && (
          <label className="gst-resp">
            <span>Responsável</span>
            <select className="input" value={resp} onChange={(ev) => setResp(ev.target.value)}>
              <option value="">Todos</option>
              {pessoas.map((p) => <option key={`${p.unidade || ''}${p.id}`} value={p.id}>{p.nome}{p.unidade && c.escopo === 'rede' ? ` (${p.unidade})` : ''}</option>)}
            </select>
          </label>
        )}
      </div>

      <Pergunta escopo={escopo} unidadeAtualId={unidadeAtualId} abrir={abrir} compacta={Boolean(naCentral)} />

      {!naCentral && (
      <section className="gst-exec" aria-label="Executiva">
        <KpiGrade min={200}>
        {c.escopo === 'rede' && <Num icon={Building2} rotulo={`unidade(s) em ${e.empresas} empresa(s)`} valor={n(e.unidades)} />}
        {e.processosAtivos !== undefined && <Num icon={Layers} rotulo="processos ativos" valor={n(e.processosAtivos)} />}
        {e.atrasados !== undefined && <Num icon={Clock3} rotulo="atrasados" valor={n(e.atrasados)} tom={e.atrasados ? 'erro' : undefined} itens={c.operacional?.listas.atrasados} titulo="Atrasados" />}
        {e.esperandoCliente !== undefined && <Num icon={Hourglass} rotulo="esperando o cliente" valor={n(e.esperandoCliente)} tom={e.esperandoCliente ? 'alerta' : ''} itens={c.operacional?.listas.esperandoCliente} titulo="Esperando o cliente" />}
        {e.contratadoCents !== undefined && <Num icon={FileSignature} rotulo="contratado (vigente)" valor={reais(e.contratadoCents || 0)} />}
        {e.recebidoMesCents !== undefined && <Num icon={CircleDollarSign} rotulo="recebido no mês" valor={reais(e.recebidoMesCents || 0)} />}
        {e.margemPct !== undefined && <Num icon={Percent} rotulo="margem real" valor={pctTxt(e.margemPct)} tom={e.margemPct !== null && (e.margemPct as number) < 20 ? 'alerta' : ''} itens={c.financeira?.listas.margens} titulo="Margem por processo (menores primeiro)" />}
        {e.nps !== undefined && <Num icon={Star} rotulo="NPS" valor={n(e.nps)} />}
        {e.clientesEmRisco !== undefined && <Num icon={HeartPulse} rotulo="clientes em risco" valor={n(e.clientesEmRisco)} tom={e.clientesEmRisco ? 'alerta' : ''} itens={c.carteira?.listas.emRisco} titulo="Clientes em risco" />}
        </KpiGrade>
      </section>
      )}

      {!naCentral && abasNav}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}

      {aba === 'operacional' && c.operacional && (() => {
        const o = c.operacional!;
        const nn = (k: string) => Number(o.numeros[k] || 0);
        const ver = (titulo: string, itens?: Item[]) => () => setLista(lista?.titulo === titulo ? null : { titulo, itens: itens || [] });
        return (
          <>
            <KpiGrade min={170}>
              <Num icon={Activity} rotulo="Em dia" valor={n(o.numeros.emDia)} />
              <Num icon={ShieldAlert} tom={nn('emRisco') ? 'alerta' : undefined} rotulo="Em risco" valor={n(o.numeros.emRisco)} itens={o.listas.emRisco} titulo="Em risco" />
              <Num icon={Clock3} tom={nn('atrasados') ? 'erro' : undefined} rotulo="Atrasados" valor={n(o.numeros.atrasados)} itens={o.listas.atrasados} titulo="Atrasados" />
              <Num icon={Lock} tom={nn('travados') ? 'erro' : undefined} rotulo="Travados" valor={n(o.numeros.travados)} itens={o.listas.travados} titulo="Travados" dica="Travado por fornecedor, equipe ou outra dependência" />
              <Num icon={Hourglass} rotulo="Esperando o cliente" valor={n(o.numeros.esperandoCliente)} itens={o.listas.esperandoCliente} titulo="Esperando o cliente" />
              <Num icon={Truck} rotulo="Entregas em 7 dias" valor={n(o.numeros.entregasSemana)} itens={o.listas.entregasSemana} titulo="Entregas dos próximos 7 dias" />
            </KpiGrade>
            <Lista lista={lista} abrir={abrirItem} unidadeAtualId={unidadeAtualId} />
            <div className="k-grade-paineis">
              <Painel icon={Activity} tom="escuro" titulo="Saúde da operação" sub="Como estão os processos ativos agora" span={1}>
                <Distribuicao
                  partes={[
                    { rotulo: 'Em dia', valor: nn('emDia'), tom: 'ok' },
                    { rotulo: 'Em risco', valor: nn('emRisco'), tom: 'alerta', onClick: ver('Em risco', o.listas.emRisco) },
                    { rotulo: 'Atrasados', valor: nn('atrasados'), tom: 'erro', onClick: ver('Atrasados', o.listas.atrasados) },
                    { rotulo: 'Travados', valor: nn('travados'), tom: 'roxo', onClick: ver('Travados', o.listas.travados) },
                  ]}
                />
                <p className="gst-saude">
                  {(() => {
                    const tot = nn('emDia') + nn('emRisco') + nn('atrasados') + nn('travados');
                    if (!tot) return 'Nenhum processo ativo.';
                    const ok = Math.round((nn('emDia') / tot) * 100);
                    return <><strong>{ok}%</strong> dos processos estão no prazo.</>;
                  })()}
                </p>
              </Painel>
              <Painel icon={AlertTriangle} titulo="Gargalos" sub="Onde o trabalho mais atrasa ou trava (180 dias)" span={2}>
                {o.gargalos.length ? (
                  <Ranking
                    fmt={(v) => `${v}×`}
                    itens={o.gargalos.map((g) => ({
                      rotulo: <>{g.etapa}</>,
                      sub: `${g.modelo} · ${g.atrasos} atraso(s), ${g.travas} trava(s)${g.mediaDias ? ` · média ${String(g.mediaDias).replace('.', ',')} dia(s)` : ''}`,
                      valor: g.atrasos + g.travas,
                      cor: 'var(--tinta-1)',
                      onClick: () => setLista({ titulo: `${g.modelo} › ${g.etapa}`, itens: g.exemplos }),
                    }))}
                  />
                ) : (
                  <p className="cab-vazio">Nenhuma etapa atrasando ou travando nos últimos 180 dias.</p>
                )}
              </Painel>
            </div>
          </>
        );
      })()}

      {aba === 'contratual' && c.contratual && (
        <>
          <KpiGrade min={180}>
            <Num icon={FileSignature} rotulo="contratos vigentes" valor={n(c.contratual.numeros.vigentes)} />
            <Num icon={Activity} rotulo="em execução" valor={n(c.contratual.numeros.emExecucao)} />
            <Num icon={CalendarClock} rotulo="vencendo (60 dias)" valor={n(c.contratual.numeros.vencendo)} tom="alerta" itens={c.contratual.listas.vencendo} titulo="Vencendo em 60 dias" />
            <Num icon={RefreshCcw} rotulo="renovações abertas" valor={n(c.contratual.numeros.aRenovar)} itens={c.contratual.listas.aRenovar} titulo="Renovações abertas" />
            <Num icon={UserX} rotulo={`inadimplentes (${reais(c.contratual.numeros.inadimplenciaCents || 0)})`} valor={n(c.contratual.numeros.inadimplentes)} tom="erro" itens={c.contratual.listas.inadimplentes} titulo="Inadimplentes" />
            <Num icon={Repeat} rotulo="mudanças de escopo no mês" valor={n(c.contratual.numeros.mudancasMes)} itens={c.contratual.listas.mudancas} titulo="Negociações aceitas no mês" />
          </KpiGrade>
          <Lista lista={lista} abrir={abrirItem} unidadeAtualId={unidadeAtualId} />
        </>
      )}

      {aba === 'financeira' && c.financeira && (
        <>
          <KpiGrade min={180}>
            <Num icon={FileSignature} destaque rotulo="contratado (vigente)" valor={reais(c.financeira.numeros.contratadoCents || 0)} />
            <Num icon={CircleDollarSign} rotulo="recebido no mês" valor={reais(c.financeira.numeros.recebidoMesCents || 0)} />
            <Num icon={PiggyBank} rotulo="a receber" valor={reais(c.financeira.numeros.aReceberCents || 0)} dica={`inclui ${reais(c.financeira.numeros.planejadoCents || 0)} esperando etapa`} />
            <Num icon={AlertTriangle} rotulo="vencido" valor={reais(c.financeira.numeros.vencidoCents || 0)} tom={c.financeira.numeros.vencidoCents ? 'erro' : ''} />
            <Num icon={TrendingUp} rotulo="receita recorrente (MRR)" valor={reais(c.financeira.numeros.mrrCents || 0)} />
            <Num icon={Percent} rotulo={`margem real (prevista ${pctTxt(c.financeira.numeros.margemPrevistaPct)})`} valor={pctTxt(c.financeira.numeros.margemPct)} itens={c.financeira.listas.margens} titulo="Margem por processo (menores primeiro)" />
            <Num icon={Truck} rotulo="fornecedores com atraso" valor={n(c.financeira.listas.fornecedores?.length)} tom={c.financeira.listas.fornecedores?.length ? 'alerta' : ''} itens={c.financeira.listas.fornecedores} titulo="Fornecedores que mais atrasam (180 dias)" />
          </KpiGrade>
          <Lista lista={lista} abrir={abrirItem} unidadeAtualId={unidadeAtualId} />
          {c.escopo === 'rede' && c.financeira.porUnidade && c.financeira.porUnidade.length > 1 && (
            <section className="k-painel">
              <h3>Por unidade</h3>
              <table className="k-tabela">
                <thead><tr><th>Unidade</th><th>Contratado</th><th>Recebido no mês</th><th>Vencido</th><th>MRR</th><th>Margem</th></tr></thead>
                <tbody>
                  {c.financeira.porUnidade.map((u) => (
                    <tr key={u.unidade}><td>{u.unidade}</td><td>{reais(u.contratadoCents || 0)}</td><td>{reais(u.recebidoMesCents || 0)}</td><td>{reais(u.vencidoCents || 0)}</td><td>{reais(u.mrrCents || 0)}</td><td>{pctTxt(u.margemPct)}</td></tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}

      {aba === 'equipes' && c.equipes && (
        <>
          <KpiGrade min={180}>
            <Num icon={Users} rotulo="pessoas com etapa aberta" valor={n(c.equipes.numeros.pessoas)} />
            <Num icon={Clock3} rotulo="com atraso" valor={n(c.equipes.numeros.comAtraso)} tom={c.equipes.numeros.comAtraso ? 'erro' : 'ok'} />
            <Num icon={UserX} rotulo="etapas sem responsável" valor={n(c.equipes.numeros.semResponsavel)} tom={c.equipes.numeros.semResponsavel ? 'alerta' : ''} />
            <Num icon={Clock3} rotulo={`horas na semana (${hm(Number(c.equipes.numeros.extrasSemana || 0))} extras)`} valor={hm(Number(c.equipes.numeros.horasSemana || 0))} tom={c.equipes.numeros.extrasSemana ? 'alerta' : ''} />
            <Num icon={CalendarClock} rotulo="reuniões hoje" valor={n(c.equipes.numeros.reunioesHoje)} itens={c.equipes.listas.agendaHoje} titulo="Agenda de hoje" />
          </KpiGrade>
          <Lista lista={lista} abrir={abrirItem} unidadeAtualId={unidadeAtualId} />
          <section className="k-painel">
            <h3><Users size={16} /> Carga por pessoa</h3>
            {c.equipes.pessoas.length ? (
              <table className="k-tabela">
                <thead><tr><th>Pessoa</th><th>Etapas abertas</th><th>Em andamento</th><th>Atrasadas</th><th>Travadas</th><th>Processos</th><th>Horas na semana</th><th>Extras</th></tr></thead>
                <tbody>
                  {c.equipes.pessoas.map((p) => (
                    <tr key={`${p.unidade || ''}${p.id}`} className="is-clic" onClick={() => setLista({ titulo: p.nome, itens: p.itens })}>
                      <td><span className="k-pessoa"><Avatar nome={p.nome} tamanho={30} /><span><strong>{p.nome}</strong>{p.unidade && c.escopo === 'rede' ? <small>{p.unidade}</small> : null}</span></span></td>
                      <td>
                        <span className="k-mini" aria-hidden><i style={{ width: `${Math.min(100, p.abertas * 10)}%` }} /></span> {p.abertas}
                      </td>
                      <td>{p.andamento}</td>
                      <td className={p.atrasadas ? 'gst-erro' : ''}>{p.atrasadas}</td>
                      <td>{p.travadas}</td>
                      <td>{p.processos}</td>
                      <td>{p.horasSemana ? hm(p.horasSemana) : '—'}</td>
                      <td className={p.extrasSemana ? 'gst-alerta' : ''}>{p.extrasSemana ? hm(p.extrasSemana) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="cab-vazio">Ninguém com etapa aberta.</p>
            )}
          </section>
        </>
      )}

      {aba === 'qualidade' && c.qualidade && (
        <>
          <KpiGrade min={180}>
            <Num icon={Star} rotulo="nota média das entregas" valor={n(c.qualidade.numeros.notaMedia)} />
            <Num icon={TrendingUp} rotulo={`NPS (${n(c.qualidade.numeros.npsN)} resposta(s))`} valor={n(c.qualidade.numeros.nps)} />
            <Num icon={ThumbsDown} rotulo="notas baixas (≤ 6)" valor={n(c.qualidade.listas.notasBaixas?.length)} tom={c.qualidade.listas.notasBaixas?.length ? 'erro' : 'ok'} itens={c.qualidade.listas.notasBaixas} titulo="Notas baixas" />
            <Num icon={Repeat} rotulo={`pedidos de ajuste (${n(c.qualidade.numeros.ajustesPorProcesso)} por processo)`} valor={n(c.qualidade.numeros.ajustes)} itens={c.qualidade.listas.retrabalho} titulo="Retrabalho por processo" />
          </KpiGrade>
          <Lista lista={lista} abrir={abrirItem} unidadeAtualId={unidadeAtualId} />
          {c.qualidade.porResponsavel.length > 0 && (
            <section className="k-painel">
              <h3>Por responsável (180 dias)</h3>
              <table className="k-tabela">
                <thead><tr><th>Responsável</th><th>Nota média</th><th>Entregas avaliadas</th><th>NPS</th></tr></thead>
                <tbody>{c.qualidade.porResponsavel.map((p) => <tr key={`${p.unidade || ''}${p.nome}`}><td>{p.nome}{p.unidade && c.escopo === 'rede' ? <small> · {p.unidade}</small> : null}</td><td>{n(p.notaMedia)}</td><td>{p.entregas}</td><td>{p.nps === null ? '—' : `${p.nps} (${p.respostasNps})`}</td></tr>)}</tbody>
              </table>
            </section>
          )}
        </>
      )}

      {aba === 'carteira' && c.carteira && (
        <>
          <KpiGrade min={180}>
            <Num icon={HeartPulse} rotulo="ativos" valor={n(c.carteira.numeros.ativo)} />
            <Num icon={ShieldAlert} rotulo="em risco" valor={n(c.carteira.numeros.em_risco)} tom="alerta" itens={c.carteira.listas.emRisco} titulo="Clientes em risco" />
            <Num icon={Clock3} tom="neutro" rotulo="inativos" valor={n(c.carteira.numeros.inativo)} />
            <Num icon={UserX} rotulo="perdidos" valor={n(c.carteira.numeros.perdido)} tom="erro" />
            <Num icon={MessageSquareWarning} rotulo="pós-venda atrasado" valor={n(c.carteira.numeros.posVendaAtrasado)} tom={c.carteira.numeros.posVendaAtrasado ? 'erro' : ''} itens={c.carteira.listas.posVendaAtrasado} titulo="Pós-venda atrasado" />
            <Num icon={FileSignature} rotulo={`propostas no mês (${n(c.carteira.numeros.aceitasMes)} aceitas)`} valor={n(c.carteira.numeros.propostasMes)} />
          </KpiGrade>
          <Lista lista={lista} abrir={abrirItem} unidadeAtualId={unidadeAtualId} />
          <section className="k-painel">
            <h3>Por vendedor</h3>
            <table className="k-tabela">
              <thead><tr><th>Vendedor</th><th>Ativos</th><th>Em risco</th><th>Inativos</th><th>Perdidos</th><th>Leads</th></tr></thead>
              <tbody>{c.carteira.porVendedor.map((v) => <tr key={`${v.unidade || ''}${v.nome}`}><td>{v.nome}{v.unidade && c.escopo === 'rede' ? <small> · {v.unidade}</small> : null}</td><td>{v.ativo}</td><td className={v.em_risco ? 'gst-alerta' : ''}>{v.em_risco}</td><td>{v.inativo}</td><td>{v.perdido}</td><td>{v.lead}</td></tr>)}</tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}

function Lista({ lista, abrir, unidadeAtualId }: { lista: { titulo: string; itens: Item[] } | null; abrir: (i: Item) => void; unidadeAtualId: string | null }) {
  if (!lista) return <p className="gst-dica">Clique num número para ver de onde ele vem.</p>;
  return (
    <section className="cab-bloco gst-lista" aria-label={lista.titulo}>
      <h3><Search size={15} /> {lista.titulo} ({lista.itens.length})</h3>
      {lista.itens.length ? (
        <ul>
          {lista.itens.map((i, k) => {
            const fora = Boolean(i.unidadeId && i.unidadeId !== unidadeAtualId);
            return (
              <li key={k}>
                <button type="button" disabled={!i.ir} onClick={() => abrir(i)} title={fora ? `Entrar na unidade${i.unidade ? ` ${i.unidade}` : ''} e abrir` : i.ir ? `Abrir ${i.ir.tipo}` : ''}>
                  <strong>{i.titulo}</strong>
                  <span>
                    {[i.cliente, i.texto, i.responsavel && `resp.: ${i.responsavel}`, i.unidade].filter(Boolean).join(' · ')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="cab-vazio">Nada aqui.</p>
      )}
    </section>
  );
}

/** Texto com [[tipo:id]] ou [[tipo:id@unidade]] → links que abrem a origem. Negrito com **. */
export function TextoComOrigens({ texto, abrir, unidadeAtualId }: { texto: string; abrir: (ir: NonNullable<Ir>) => void; unidadeAtualId: string | null }) {
  return (
    <div className="gst-resposta">
      {texto.split('\n').map((linha, i) => (
        <p key={i}>
          {linha.split(/(\[\[(?:processo|cliente):[^\]]+\]\]|\*\*[^*]+\*\*)/g).map((parte, j) => {
            const m = parte.match(/^\[\[(processo|cliente):([^@\]]+)(?:@([^\]]+))?\]\]$/);
            if (m) {
              const fora = Boolean(m[3] && m[3] !== unidadeAtualId);
              const ir = { tipo: m[1] as 'processo' | 'cliente', id: m[2] };
              return (
                <button key={j} type="button" className="gst-origem" title={fora ? 'Entrar na outra unidade e abrir' : 'Abrir a origem'} onClick={() => (fora ? abrirEmOutraUnidade(m[3], ir) : abrir(ir))}>
                  {m[1] === 'processo' ? 'abrir processo' : 'abrir cliente'}
                </button>
              );
            }
            if (/^\*\*[^*]+\*\*$/.test(parte)) return <strong key={j}>{parte.slice(2, -2)}</strong>;
            return <React.Fragment key={j}>{parte}</React.Fragment>;
          })}
        </p>
      ))}
    </div>
  );
}

function Pergunta({ escopo, unidadeAtualId, abrir, compacta }: { escopo: 'unidade' | 'rede'; unidadeAtualId: string | null; abrir: (ir: NonNullable<Ir>) => void; compacta?: boolean }) {
  const [q, setQ] = useState('');
  const [r, setR] = useState<{ resposta: string; fonte: string; aviso: string | null } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const perguntar = async (texto = q) => {
    if (!texto.trim()) return;
    setOcupado(true);
    setErro('');
    try {
      setR(await chamar('/api/gestao/perguntar', { method: 'POST', body: { pergunta: texto, escopo } }));
    } catch (e) {
      setErro(msg(e, 'Não foi possível responder.'));
    } finally {
      setOcupado(false);
    }
  };
  const sugestoes = ['O que está travando?', 'Quem está atrasado?', 'Como está a margem?', 'Quais contratos vencem?', 'Quais clientes estão em risco?'];
  return (
    <section className={`cab-bloco gst-pergunta ${compacta ? 'is-compacta' : ''}`} aria-label="Perguntar à Central">
      <form
        className="gst-pergunta-linha"
        onSubmit={(ev) => {
          ev.preventDefault();
          void perguntar();
        }}
      >
        <Sparkles size={16} aria-hidden />
        <input className="input" value={q} onChange={(ev) => setQ(ev.target.value)} placeholder={compacta ? 'Pergunte à IA: o que está travando? quem está atrasado? como está a margem?' : 'Pergunte em português: o que está travando a operação?'} aria-label="Pergunta" maxLength={500} />
        <button type="submit" className="btn btn-acao" disabled={ocupado || !q.trim()}>{ocupado ? 'Pensando…' : 'Perguntar'}</button>
      </form>
      {!r && !compacta && (
        <div className="gst-sugestoes">
          {sugestoes.map((s) => <button key={s} type="button" className="btn btn-quieto" onClick={() => (setQ(s), void perguntar(s))}>{s}</button>)}
        </div>
      )}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {r && (
        <>
          <TextoComOrigens texto={r.resposta} abrir={abrir} unidadeAtualId={unidadeAtualId} />
          <p className="gst-fonte">{r.fonte === 'ia' ? 'Respondido pela IA com os dados da Central.' : r.aviso || 'Respondido pelas regras.'} <button type="button" className="cart-link" onClick={() => setR(null)}>Limpar</button></p>
        </>
      )}
    </section>
  );
}
