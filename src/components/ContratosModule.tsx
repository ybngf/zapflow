// Contratos (V2): a lista de contratos de clientes com a situação (vigente, vencendo, vencido,
// encerrado) e a ficha de cada um: itens fotografados no aceite, escopo com as versões, parcelas,
// processos, a renovação e o histórico. Encerrar exige motivo; renovar abre a proposta em rascunho.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarClock, CalendarRange, CircleDollarSign, FileSignature, History, ListChecks, Package, Repeat, RefreshCw, ScrollText, Search, Wallet, Workflow, XCircle } from 'lucide-react';
import { Avatar, Distribuicao, Kpi, KpiGrade, Painel } from './ui/Kit';
import { chamar, dataBr, reais } from '../lib/processos';

const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);
type Situacao = 'vigente' | 'vencendo' | 'vencido' | 'encerrado' | 'rascunho';
const SITUACOES: { id: Situacao | 'todos'; nome: string }[] = [
  { id: 'todos', nome: 'Todos' },
  { id: 'vigente', nome: 'Vigentes' },
  { id: 'vencendo', nome: 'Vencendo' },
  { id: 'vencido', nome: 'Vencidos' },
  { id: 'encerrado', nome: 'Encerrados' },
];
const TOM: Record<Situacao, string> = { vigente: 'ok', vencendo: 'risco', vencido: 'atrasado', encerrado: 'neutro', rascunho: 'neutro' };
const NOME: Record<Situacao, string> = { vigente: 'vigente', vencendo: 'vencendo', vencido: 'vencido', encerrado: 'encerrado', rascunho: 'rascunho' };
const PERIODO: Record<string, string> = { once: 'à vista / parcelado', monthly: 'mensal', quarterly: 'trimestral', yearly: 'anual' };

type Linha = {
  id: string;
  numero: string | null;
  title: string;
  contact_id: string | null;
  counterpartyName: string;
  total_cents: number;
  recurring_cents: number;
  periodicity: string;
  start_date: string;
  end_date: string;
  situacao: Situacao;
  vendedorNome: string | null;
  processos: number;
  processosAbertos: number;
  paidBrl: number;
  openBrl: number;
  nextDueDate: string | null;
};
type Detalhe = Linha & {
  object: string;
  readjustment_index: string;
  auto_renew: number;
  prazo_comprometido: string;
  notes: string;
  aceite: { canal?: string; quem?: string; em?: string } | null;
  cliente: { id: string; name: string; phone: string } | null;
  itens: { id: string; nome: string; descricao: string; quantidade: number; unidade: string; preco_unit_cents: number; desconto_cents: number; total_cents: number }[];
  escopos: { id: string; versao: number; incluido: string; excluido: string; limite_ajustes: number | null; prazo_comprometido: string; motivo: string; autor_nome: string; criado_em: string }[];
  parcelas: { id: string; title: string; status: string; amount_cents: number; paid_cents: number; due_date: string; installment_no: number; installment_total: number }[];
  recebido_cents: number;
  processos: { id: string; numero: string; titulo: string; status: string; inicio: string; concluido_em: string | null }[];
  renovacao: { id: string; data: string; status: string; proposta_id: string | null } | null;
  eventos: { id: string; tipo: string; resumo: string; motivo?: string; autor: { nome: string }; em: string }[];
};

function Pill({ s }: { s: Situacao }) {
  return <span className={`pc-saude ${TOM[s]}`}>{NOME[s]}</span>;
}

const STATUS_PARCELA: Record<string, string> = { planned: 'prevista', pending: 'a receber', partial: 'parcial', paid: 'paga', overdue: 'vencida', canceled: 'cancelada', refunded: 'estornada' };

function Ficha({ id, voltar, abrirCliente, abrirProcesso, abrirPropostas, onMudou }: { id: string; voltar: () => void; abrirCliente: (id: string) => void; abrirProcesso: (id: string) => void; abrirPropostas: () => void; onMudou: () => unknown }) {
  const [c, setC] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState('');
  const [encerrando, setEncerrando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [cancelarParcelas, setCancelarParcelas] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');
  const [verEscopos, setVerEscopos] = useState(false);
  const carregar = useCallback(() => chamar<Detalhe>(`/api/contratos/${id}`).then(setC, (e) => setErro(msg(e, 'Não abriu o contrato.'))), [id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  if (!c) return <p className="cab-vazio">{erro || 'Abrindo o contrato…'}</p>;
  const escopo = c.escopos[0];
  const aberto = c.parcelas.filter((p) => !['paid', 'canceled', 'refunded'].includes(p.status)).reduce((s, p) => s + Math.max(0, p.amount_cents - p.paid_cents), 0);
  const agir = async (fn: () => Promise<unknown>) => {
    setOcupado(true);
    setErro('');
    try {
      await fn();
      await carregar();
      await onMudou();
    } catch (e) {
      setErro(msg(e, 'Não deu certo.'));
    } finally {
      setOcupado(false);
    }
  };
  return (
    <div className="ctr-ficha">
      <button type="button" className="btn btn-quieto ctr-voltar" onClick={voltar}><ArrowLeft size={14} /> Contratos</button>
      <header className="ctr-cabeca">
        <div>
          <small className="ctr-num">{c.numero || 'sem número'}</small>
          <h2>{c.title}</h2>
          <p>
            {c.cliente ? <button type="button" className="cart-link" onClick={() => abrirCliente(c.cliente!.id)}>{c.cliente.name}</button> : c.counterpartyName}
            {c.vendedorNome && ` · vendido por ${c.vendedorNome}`}
            {c.aceite?.canal && ` · aceite por ${c.aceite.canal}${c.aceite.em ? ` em ${dataBr(c.aceite.em.slice(0, 10))}` : ''}`}
          </p>
        </div>
        <Pill s={c.situacao} />
      </header>

      <KpiGrade>
        <Kpi destaque icon={FileSignature} rotulo="Valor do contrato" valor={reais(c.total_cents)} sub={c.periodicity === 'once' && c.parcelas.length > 1 ? `${c.parcelas.length}× de ${reais(c.parcelas[0].amount_cents)}` : undefined} />
        {c.recurring_cents > 0 && c.periodicity !== 'once' && <Kpi icon={Repeat} rotulo={`Recorrente (${PERIODO[c.periodicity] || c.periodicity})`} valor={reais(c.recurring_cents)} />}
        <Kpi icon={Wallet} rotulo="Recebido" valor={reais(c.recebido_cents)} meta={c.recebido_cents + aberto > 0 ? c.recebido_cents / (c.recebido_cents + aberto) : null} />
        <Kpi icon={CircleDollarSign} tom={c.parcelas.some((p) => p.status === 'overdue') ? 'erro' : undefined} rotulo="A receber" valor={reais(aberto)} sub={c.parcelas.some((p) => p.status === 'overdue') ? 'tem parcela vencida' : undefined} />
        <Kpi icon={CalendarRange} rotulo={c.end_date ? 'Vigência' : 'Início (sem fim)'} valor={dataBr(c.start_date)} sub={c.end_date ? `até ${dataBr(c.end_date)}` : undefined} />
      </KpiGrade>

      <div className="pv-form-botoes">
        {c.situacao !== 'encerrado' && (
          c.renovacao?.proposta_id ? (
            <button type="button" className="btn" onClick={abrirPropostas}><RefreshCw size={14} /> Ver a proposta de renovação</button>
          ) : (
            <button type="button" className="btn btn-acao" disabled={ocupado} onClick={() => agir(async () => (await chamar(`/api/contratos/${c.id}/renovar`, { method: 'POST' }), setAviso('Proposta de renovação criada em rascunho (com o reajuste do índice, se houver). Revise e envie em Propostas.')))}>
              <RefreshCw size={14} /> Renovar
            </button>
          )
        )}
        {c.situacao !== 'encerrado' && !encerrando && (
          <button type="button" className="btn btn-quieto" onClick={() => (setEncerrando(true), setMotivo(''))}><XCircle size={14} /> Encerrar contrato</button>
        )}
        {c.readjustment_index && <span className="ng-nota">Reajuste: {c.readjustment_index}{c.auto_renew ? ' · renova sozinho' : ''}</span>}
      </div>
      {aviso && <p className="pv-aviso" role="status">{aviso}</p>}
      {encerrando && (
        <div className="pv-form">
          <input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por que está encerrando? (fica guardado)" autoFocus />
          <label className="pp-check"><input type="checkbox" checked={cancelarParcelas} onChange={(e) => setCancelarParcelas(e.target.checked)} /> Cancelar as parcelas que ainda não foram pagas</label>
          <div className="pv-form-botoes">
            <button type="button" className="btn btn-perigo" disabled={ocupado || !motivo.trim()} onClick={() => agir(async () => (await chamar(`/api/contratos/${c.id}/encerrar`, { method: 'POST', body: { motivo, cancelar_parcelas: cancelarParcelas } }), setEncerrando(false)))}>
              Encerrar
            </button>
            <button type="button" className="btn" onClick={() => setEncerrando(false)}>Voltar</button>
          </div>
        </div>
      )}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}

      <div className="ctr-grade">
        <Painel icon={Package} titulo="Itens" sub="Como foram vendidos no aceite">
          {c.itens.length ? (
            <table className="k-tabela">
              <thead><tr><th>Item</th><th>Qtd.</th><th>Unitário</th><th>Total</th></tr></thead>
              <tbody>
                {c.itens.map((i) => (
                  <tr key={i.id}>
                    <td>{i.nome}{i.descricao && <small className="ctr-sub">{i.descricao}</small>}</td>
                    <td>{String(i.quantidade).replace('.', ',')} {i.unidade}</td>
                    <td>{reais(i.preco_unit_cents)}</td>
                    <td>{reais(i.total_cents)}{i.desconto_cents > 0 && <small className="ctr-sub">−{reais(i.desconto_cents)}</small>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="cab-vazio">{c.object || 'Contrato sem itens (criado direto no Financeiro).'}</p>
          )}
        </Painel>

        <Painel
          icon={ScrollText}
          titulo="Escopo"
          sub={escopo ? `Versão ${escopo.versao}` : undefined}
          acoes={c.escopos.length > 1 ? <button type="button" className="k-link" onClick={() => setVerEscopos(!verEscopos)}>{verEscopos ? 'Só a atual' : `Ver as ${c.escopos.length} versões`}</button> : undefined}
        >
          {escopo ? (
            (verEscopos ? c.escopos : [escopo]).map((e) => (
              <div key={e.id} className="ctr-escopo">
                {verEscopos && <strong>Versão {e.versao} · {dataBr(e.criado_em.slice(0, 10))}{e.autor_nome ? ` · ${e.autor_nome}` : ''}{e.motivo ? ` · ${e.motivo}` : ''}</strong>}
                {e.incluido && <p><b>Inclui:</b> {e.incluido}</p>}
                {e.excluido && <p><b>Não inclui:</b> {e.excluido}</p>}
                <p className="ng-nota">
                  {e.limite_ajustes !== null ? `Até ${e.limite_ajustes} ajuste(s).` : 'Ajustes sem limite.'}
                  {e.prazo_comprometido && ` Prazo prometido: ${dataBr(e.prazo_comprometido)}.`}
                </p>
              </div>
            ))
          ) : (
            <p className="cab-vazio">Sem escopo registrado.</p>
          )}
        </Painel>

        <Painel icon={CalendarClock} titulo="Parcelas" sub={c.parcelas.length ? `${c.parcelas.filter((p) => p.status === 'paid').length} de ${c.parcelas.length} pagas` : undefined}>
          {c.parcelas.length ? (
            <>
              <Distribuicao
                partes={[
                  { rotulo: 'Pagas', valor: c.parcelas.filter((p) => p.status === 'paid').length, tom: 'ok' },
                  { rotulo: 'Em aberto', valor: c.parcelas.filter((p) => !['paid', 'overdue', 'canceled', 'refunded'].includes(p.status)).length, tom: 'neutro' },
                  { rotulo: 'Vencidas', valor: c.parcelas.filter((p) => p.status === 'overdue').length, tom: 'erro' },
                ]}
              />
              <ul className="ctr-parcelas">
                {c.parcelas.map((p) => (
                  <li key={p.id} className={`s-${p.status}`}>
                    <span className="ctr-parc-n num">{p.installment_total > 1 ? `${p.installment_no}/${p.installment_total}` : '1'}</span>
                    <span className="ctr-parc-data">{dataBr(p.due_date)}</span>
                    <strong className="num">{reais(p.amount_cents)}</strong>
                    <span className={`gtt-saude ${p.status === 'paid' ? 's-em_dia' : p.status === 'overdue' ? 's-atrasado' : ''}`}>{STATUS_PARCELA[p.status] || p.status}{p.paid_cents > 0 && p.status !== 'paid' ? ` · pago ${reais(p.paid_cents)}` : ''}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="cab-vazio">Sem parcelas.</p>
          )}
        </Painel>

        <Painel icon={Workflow} titulo="Processos">
          {c.processos.length ? (
            <ul className="hr-lista">
              {c.processos.map((p) => (
                <li key={p.id}>
                  <div className="hr-linha">
                    <button type="button" className="cart-link" onClick={() => abrirProcesso(p.id)}>{p.numero} · {p.titulo}</button>
                    <span className="hr-o-que">{p.status.replace('_', ' ')}{p.concluido_em ? ` em ${dataBr(p.concluido_em.slice(0, 10))}` : ''}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="cab-vazio">Nenhum processo deste contrato.</p>
          )}
        </Painel>
      </div>

      <Painel icon={History} titulo="Histórico">
        <ul className="ctr-eventos">
          {[...c.eventos].reverse().map((e) => (
            <li key={e.id}>
              <span className="hr-dia">{dataBr(e.em.slice(0, 10))}</span>
              <span>{e.resumo}{e.motivo ? ` · ${e.motivo}` : ''}</span>
              <small>{e.autor?.nome}</small>
            </li>
          ))}
        </ul>
        {c.notes && <p className="ng-nota ctr-notas">{c.notes}</p>}
      </Painel>
    </div>
  );
}

export function ContratosModule({ abrirCliente, abrirProcesso, abrirPropostas }: { abrirCliente: (id: string) => void; abrirProcesso: (id: string) => void; abrirPropostas: () => void }) {
  const [lista, setLista] = useState<Linha[] | null>(null);
  const [filtro, setFiltro] = useState<Situacao | 'todos'>('todos');
  const [busca, setBusca] = useState('');
  const [aberto, setAberto] = useState<string | null>(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => chamar<{ contratos: Linha[] }>('/api/contratos').then((r) => setLista(r.contratos), (e) => setErro(msg(e, 'Não carregou os contratos.'))), []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  const contagem = useMemo(() => {
    const m: Record<string, number> = { todos: lista?.length || 0 };
    for (const c of lista || []) m[c.situacao] = (m[c.situacao] || 0) + 1;
    return m;
  }, [lista]);
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista || []).filter((c) => (filtro === 'todos' || c.situacao === filtro) && (!q || `${c.numero || ''} ${c.title} ${c.counterpartyName}`.toLowerCase().includes(q)));
  }, [lista, filtro, busca]);

  if (aberto) return <Ficha id={aberto} voltar={() => setAberto(null)} abrirCliente={abrirCliente} abrirProcesso={abrirProcesso} abrirPropostas={abrirPropostas} onMudou={carregar} />;
  if (!lista) return <p className="cab-vazio">{erro || 'Carregando os contratos…'}</p>;
  const vigentes = lista.filter((c) => ['vigente', 'vencendo'].includes(c.situacao));
  const mensal = vigentes.reduce((s, c) => s + (c.periodicity === 'monthly' ? c.recurring_cents : c.periodicity === 'quarterly' ? c.recurring_cents / 3 : c.periodicity === 'yearly' ? c.recurring_cents / 12 : 0), 0);
  return (
    <div className="ctr">
      <KpiGrade>
        <Kpi destaque icon={FileSignature} rotulo="Contratado (vigentes)" valor={reais(vigentes.reduce((s, c) => s + c.total_cents, 0))} sub={`${vigentes.length} contrato(s) vigente(s)`} />
        <Kpi icon={Repeat} rotulo="Recorrente por mês" valor={reais(Math.round(mensal))} sub={`${reais(Math.round(mensal * 12))} por ano`} />
        <Kpi icon={Wallet} rotulo="Recebido" valor={reais(Math.round(lista.reduce((s, c) => s + (c.paidBrl || 0), 0) * 100))} meta={(() => { const pg = lista.reduce((s, c) => s + (c.paidBrl || 0), 0); const ab = lista.reduce((s, c) => s + (c.openBrl || 0), 0); return pg + ab > 0 ? pg / (pg + ab) : null; })()} />
        <Kpi icon={CalendarClock} tom={contagem.vencendo ? 'alerta' : undefined} rotulo="Vencendo" valor={contagem.vencendo || 0} sub="próximos 60 dias" onClick={() => setFiltro('vencendo')} />
        <Kpi icon={ListChecks} tom={contagem.vencido ? 'erro' : undefined} rotulo="Vencidos sem renovar" valor={contagem.vencido || 0} onClick={() => setFiltro('vencido')} />
      </KpiGrade>
      {lista.length > 0 && (
        <Painel icon={ListChecks} titulo="Carteira de contratos">
          <Distribuicao
            partes={[
              { rotulo: 'Vigentes', valor: contagem.vigente || 0, tom: 'ok', onClick: () => setFiltro('vigente') },
              { rotulo: 'Vencendo', valor: contagem.vencendo || 0, tom: 'alerta', onClick: () => setFiltro('vencendo') },
              { rotulo: 'Vencidos', valor: contagem.vencido || 0, tom: 'erro', onClick: () => setFiltro('vencido') },
              { rotulo: 'Encerrados', valor: contagem.encerrado || 0, tom: 'neutro', onClick: () => setFiltro('encerrado') },
            ]}
          />
        </Painel>
      )}
      <div className="ctr-filtros">
        <div className="segmentado" role="tablist" aria-label="Situação">
          {SITUACOES.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={filtro === s.id} className={filtro === s.id ? 'active' : ''} onClick={() => setFiltro(s.id)}>
              {s.nome} ({contagem[s.id] || 0})
            </button>
          ))}
        </div>
        <label className="ctr-busca">
          <Search size={14} aria-hidden />
          <input className="input" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por número, título ou cliente" aria-label="Buscar contrato" />
        </label>
      </div>
      {visiveis.length ? (
        <section className="k-painel ctr-lista">
        <table className="k-tabela ctr-tabela">
          <thead><tr><th>Contrato</th><th>Cliente</th><th>Valor</th><th>Vigência</th><th>Processos</th><th>Situação</th></tr></thead>
          <tbody>
            {visiveis.map((c) => (
              <tr key={c.id} className="is-clic" onClick={() => setAberto(c.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setAberto(c.id)}>
                <td><strong>{c.title}</strong><small className="ctr-sub">{c.numero || 'sem número'}{c.vendedorNome ? ` · ${c.vendedorNome}` : ''}</small></td>
                <td><span className="ctr-cliente"><Avatar nome={c.counterpartyName} tamanho={28} /> {c.counterpartyName}</span></td>
                <td>{reais(c.total_cents)}{c.recurring_cents > 0 && <small className="ctr-sub">{c.periodicity === 'once' ? `parcelas de ${reais(c.recurring_cents)}` : `${reais(c.recurring_cents)} ${PERIODO[c.periodicity] || ''}`}</small>}</td>
                <td>{dataBr(c.start_date)}{c.end_date ? ` → ${dataBr(c.end_date)}` : ''}</td>
                <td>{c.processos ? `${c.processosAbertos} aberto(s) de ${c.processos}` : '—'}</td>
                <td><Pill s={c.situacao} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        </section>
      ) : (
        <div className="cab-vazio ctr-vazio">
          <FileSignature size={22} aria-hidden />
          <p>{lista.length ? 'Nenhum contrato nesse filtro.' : 'Nenhum contrato ainda. Eles nascem sozinhos quando o cliente aceita uma proposta.'}</p>
        </div>
      )}
    </div>
  );
}
