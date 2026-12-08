// Painel de um processo: etapas com as 4 datas, ações, prazo com impacto e o cronograma deste cliente.
import { ResumoDoProcesso } from './IaV2';
import { HorasDoProcesso } from './Horas';
import { DependenciasDoProcesso } from './Dependencias';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Ban,
  BookmarkPlus,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Circle,
  CirclePause,
  CirclePlay,
  History,
  Handshake,
  MessageSquareText,
  ThumbsUp,
  Lock,
  LockOpen,
  Play,
  Plus,
  SkipForward,
  X,
} from 'lucide-react';
import {
  chamar,
  dataBr,
  SAUDE,
  STATUS_ETAPA,
  TRAVAS,
  type Etapa,
  type Impacto,
  type Pessoa,
  type Processo,
  type Validacao,
} from '../lib/processos';
import { NegociacaoForm, NegociacaoItem, type Negociacao } from './Negociacoes';
import { CamposProprios } from './CamposProprios';
import { RecursosDoProcesso } from './RecursosDoProcesso';

type Pedido =
  | { tipo: 'pular' | 'cancelar'; etapa?: Etapa }
  | { tipo: 'travar' | 'pausar'; etapa?: Etapa }
  | { tipo: 'prazo'; etapa: Etapa; campo: 'prevista' | 'comprometida' };

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function ProcessoPainel({ processoId, onFechar, onMudou, abrirProcesso }: { processoId: string; onFechar: () => void; onMudou: () => void; abrirProcesso?: (id: string) => void }) {
  const [p, setP] = useState<Processo | null>(null);
  const [equipe, setEquipe] = useState<Pessoa[]>([]);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [abertas, setAbertas] = useState<Record<string, boolean>>({});
  const [novaEtapa, setNovaEtapa] = useState<{ nome: string; duracao: string; depois: string } | null>(null);
  const [verHistorico, setVerHistorico] = useState(false);
  const [virarModelo, setVirarModelo] = useState<{ modo: 'novo' | 'atualizar'; nome: string } | null>(null);
  const [aviso, setAviso] = useState('');
  const [validacoes, setValidacoes] = useState<Validacao[]>([]);
  const [aprovar, setAprovar] = useState<{ entregavelId: string; link: string; mensagem: string } | null>(null);
  const [resposta, setResposta] = useState<{ validacaoId: string; decisao: 'aprovado' | 'ajuste' | 'cancelado'; comentario: string; quem: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [negociar, setNegociar] = useState(false);
  const [negociacoes, setNegociacoes] = useState<Negociacao[]>([]);

  const carregar = useCallback(async () => {
    try {
      setP(await chamar<Processo>(`/api/processos/${processoId}`));
      chamar<{ validacoes: Validacao[] }>(`/api/processos/${processoId}/validacoes`).then((r) => setValidacoes(r.validacoes)).catch(() => setValidacoes([]));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    }
  }, [processoId]);

  useEffect(() => {
    void carregar();
    chamar<{ pessoas: Pessoa[] }>('/api/processos/equipe')
      .then((r) => setEquipe(r.pessoas))
      .catch(() => setEquipe([]));
  }, [carregar]);

  const clienteDoProcesso = p?.cliente_id;
  const carregarNegociacoes = useCallback(async () => {
    if (!clienteDoProcesso) return;
    try {
      const r = await chamar<{ negociacoes: Negociacao[] }>(`/api/negociacoes?cliente=${encodeURIComponent(clienteDoProcesso)}`);
      setNegociacoes(r.negociacoes.filter((n) => n.processo?.id === processoId));
    } catch {
      setNegociacoes([]);
    }
  }, [clienteDoProcesso, processoId]);
  useEffect(() => {
    void carregarNegociacoes();
  }, [carregarNegociacoes]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !pedido && onFechar();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar, pedido]);

  const agir = async (url: string, body: unknown, method: 'POST' | 'PATCH' = 'POST') => {
    setOcupado(true);
    setErro('');
    try {
      const r = await chamar<Processo | { processo: Processo }>(url, { method, body });
      setP('processo' in r ? r.processo : r);
      onMudou();
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível.');
      return false;
    } finally {
      setOcupado(false);
    }
  };
  const acaoEtapa = (e: Etapa, acao: string, extra: Record<string, string> = {}) => agir(`/api/processos/${processoId}/etapas/${e.id}/acao`, { acao, ...extra });
  const editar = (e: Etapa, corpo: Record<string, unknown>) => agir(`/api/processos/${processoId}/etapas/${e.id}`, corpo, 'PATCH');
  const mover = (idx: number, delta: number) => {
    if (!p) return;
    const ids = p.etapas.map((x) => x.id);
    const alvo = idx + delta;
    if (alvo < 0 || alvo >= ids.length) return;
    [ids[idx], ids[alvo]] = [ids[alvo], ids[idx]];
    void agir(`/api/processos/${processoId}/reordenar`, { ordem: ids });
  };

  if (!p) {
    return (
      <div className="pp-fundo" role="presentation" onClick={onFechar}>
        <aside className="pp" role="dialog" aria-modal="true" aria-label="Processo" onClick={(e) => e.stopPropagation()}>
          <p className="pp-vazio">{erro || 'Carregando…'}</p>
        </aside>
      </div>
    );
  }

  const aberto = p.status !== 'concluido' && p.status !== 'cancelado';
  const saude = SAUDE[p.resumo.saude];
  const atrasoFinal = p.resumo.fimPrevisto > p.resumo.fimPlanejado;

  return (
    <div className="pp-fundo" role="presentation" onClick={onFechar}>
      <aside className="pp" role="dialog" aria-modal="true" aria-labelledby="pp-titulo" onClick={(e) => e.stopPropagation()}>
        <header className="pp-topo">
          <div className="pp-topo-texto">
            <span className="pp-num mono">{p.numero}</span>
            <h2 id="pp-titulo">{p.titulo}</h2>
            <p>
              {p.cliente?.name}
              {p.contrato && <> · contrato {p.contrato.numero || p.contrato.title}</>}
              {p.modelo && <> · modelo “{p.modelo.nome}”{p.modelo.desatualizado ? ' (versão antiga)' : ''}</>}
              {' · '}
              {p.dias_uteis ? 'dias úteis' : 'dias corridos'}
            </p>
          </div>
          <span className={`pc-saude ${saude.tom}`}>{saude.nome}</span>
          <button type="button" className="btn pp-icone" aria-label="Fechar" onClick={onFechar}>
            <X size={18} />
          </button>
        </header>

        <div className="pp-datas">
          <div><small>Começo</small><strong>{dataBr(p.inicio)}</strong></div>
          <div><small>Fim planejado</small><strong>{dataBr(p.resumo.fimPlanejado)}</strong></div>
          <div className={atrasoFinal ? 'alerta' : ''}><small>Fim previsto</small><strong>{dataBr(p.resumo.fimPrevisto)}</strong></div>
          <div className={p.resumo.prometido && p.resumo.fimPrevisto > p.resumo.prometido ? 'alerta' : ''}><small>Prometido ao cliente</small><strong>{dataBr(p.resumo.prometido)}</strong></div>
          <div><small>Andamento</small><strong>{p.resumo.progresso}%</strong></div>
        </div>

        {p.status === 'pausado' && (
          <div className="pp-faixa pausa">
            <CirclePause size={16} /> Pausado ({TRAVAS.find((t) => t.id === p.pausa_tipo)?.nome || 'outro'}): {p.pausa_motivo}. Os prazos não correm até retomar.
          </div>
        )}
        {erro && <p className="proposal-error pp-erro" role="alert">{erro}</p>}

        <ResumoDoProcesso key={p.id} processoId={p.id} />
        <div className="pp-acoes-topo">
          {aberto && p.status !== 'pausado' && (
            <button type="button" className="btn" disabled={ocupado} onClick={() => setPedido({ tipo: 'pausar' })}><CirclePause size={14} /> Pausar</button>
          )}
          {p.status === 'pausado' && (
            <button type="button" className="btn btn-acao" disabled={ocupado} onClick={() => agir(`/api/processos/${p.id}/acao`, { acao: 'retomar' })}><CirclePlay size={14} /> Retomar</button>
          )}
          {aberto && (
            <button type="button" className="btn" disabled={ocupado} onClick={() => setNovaEtapa({ nome: '', duracao: '3', depois: p.etapas.at(-1)?.id || '' })}><Plus size={14} /> Etapa</button>
          )}
          {aberto && (
            <button
              type="button"
              className="btn"
              disabled={ocupado}
              title="Um resumo do processo para mandar ao cliente pelo WhatsApp"
              onClick={async () => {
                try {
                  setStatus((await chamar<{ texto: string }>(`/api/processos/${p.id}/status-cliente`)).texto);
                } catch (e) {
                  setErro(e instanceof Error ? e.message : 'Não foi possível montar o status.');
                }
              }}
            >
              <MessageSquareText size={14} /> Status pro cliente
            </button>
          )}
          {aberto && <button type="button" className="btn" disabled={ocupado} title="Serviço a mais, prazo novo, desconto: vale quando o cliente aceitar" onClick={() => setNegociar(true)}><Handshake size={14} /> Negociar</button>}
          <button type="button" className="btn" onClick={() => setVerHistorico((v) => !v)}><History size={14} /> Histórico ({p.eventos.length})</button>
          <button type="button" className="btn" disabled={ocupado} title="O cronograma deste cliente deu certo? Guarde como modelo." onClick={() => setVirarModelo({ modo: 'novo', nome: '' })}><BookmarkPlus size={14} /> Salvar como modelo</button>
          {aberto && (
            <button type="button" className="btn btn-quieto pp-cancelar" disabled={ocupado} onClick={() => setPedido({ tipo: 'cancelar' })}><Ban size={14} /> Cancelar processo</button>
          )}
        </div>

        {aviso && <p className="pp-ok" role="status">{aviso}</p>}

        {status !== null && (
          <form
            className="pp-nova pp-status"
            onSubmit={async (ev) => {
              ev.preventDefault();
              setOcupado(true);
              try {
                const r = await chamar<{ enviado: boolean; motivo: string | null }>(`/api/processos/${p.id}/status-cliente`, { method: 'POST', body: { texto: status } });
                setStatus(null);
                setAviso(r.enviado ? 'Status enviado pelo WhatsApp.' : `Status guardado na conversa: o WhatsApp não enviou${r.motivo ? ` (${r.motivo})` : ''}.`);
                onMudou();
              } catch (e) {
                setErro(e instanceof Error ? e.message : 'Não foi possível enviar.');
              } finally {
                setOcupado(false);
              }
            }}
          >
            <label className="pn-campo pp-largo"><span>Status para o cliente (pode editar antes de mandar)</span><textarea className="input" rows={8} value={status} onChange={(e) => setStatus(e.target.value)} /></label>
            <div className="pp-nova-botoes">
              <button type="button" className="btn" onClick={() => setStatus(null)}>Cancelar</button>
              <button type="submit" className="btn btn-acao" disabled={ocupado || !status.trim()}>Mandar no WhatsApp</button>
            </div>
          </form>
        )}

        {negociar && (
          <div className="pp-nova pp-negociar">
            <strong className="pp-largo">Nova negociação neste processo</strong>
            <NegociacaoForm
              clienteId={p.cliente_id}
              processos={[]}
              processoFixo={{ id: p.id, numero: p.numero, titulo: p.titulo, etapas: p.etapas }}
              onCancelar={() => setNegociar(false)}
              onPronto={() => {
                setNegociar(false);
                setAviso('Rascunho criado. Envie ao cliente: o cronograma e o financeiro só mudam quando ele aceitar.');
                void carregarNegociacoes();
              }}
            />
          </div>
        )}
        {negociacoes.some((n) => n.status === 'rascunho' || n.status === 'enviada') && (
          <ul className="ng-lista pp-negociacoes" aria-label="Negociações deste processo">
            {negociacoes
              .filter((n) => n.status === 'rascunho' || n.status === 'enviada')
              .map((n) => (
                <NegociacaoItem
                  key={n.id}
                  n={n}
                  onMudou={(_, a) => {
                    setAviso(a || '');
                    void carregarNegociacoes();
                    void carregar();
                    onMudou();
                  }}
                />
              ))}
          </ul>
        )}
        {virarModelo && (
          <form
            className="pp-nova pp-virar"
            onSubmit={async (ev) => {
              ev.preventDefault();
              setErro('');
              setOcupado(true);
              try {
                const m = await chamar<{ nome: string; versao: number }>(`/api/processos/${p.id}/salvar-como-modelo`, { method: 'POST', body: virarModelo });
                setVirarModelo(null);
                setAviso(virarModelo.modo === 'atualizar' ? `Modelo “${m.nome}” atualizado (versão ${m.versao}). Os próximos processos já saem assim.` : `Modelo “${m.nome}” criado. Ligue a um produto em Processos › Modelos.`);
                await carregar();
                onMudou();
              } catch (e) {
                setErro(e instanceof Error ? e.message : 'Não foi possível salvar o modelo.');
              } finally {
                setOcupado(false);
              }
            }}
          >
            <div className="pp-largo pp-virar-opcoes" role="radiogroup" aria-label="Como salvar">
              <label className="pp-check"><input type="radio" name="virar" checked={virarModelo.modo === 'novo'} onChange={() => setVirarModelo({ ...virarModelo, modo: 'novo' })} /> Modelo novo</label>
              {p.modelo && (
                <label className="pp-check"><input type="radio" name="virar" checked={virarModelo.modo === 'atualizar'} onChange={() => setVirarModelo({ ...virarModelo, modo: 'atualizar' })} /> Atualizar “{p.modelo.nome}” <small>(processos abertos de outros clientes não mudam)</small></label>
              )}
            </div>
            {virarModelo.modo === 'novo' && (
              <label className="pn-campo pp-largo"><span>Nome do modelo</span><input className="input" autoFocus value={virarModelo.nome} placeholder={`${p.titulo} (de ${p.numero})`} onChange={(e) => setVirarModelo({ ...virarModelo, nome: e.target.value })} /></label>
            )}
            <small className="pp-largo pp-virar-nota">Entram as etapas que não foram tiradas, com a duração combinada, a ordem, os responsáveis e os entregáveis. Esperas e pausas não entram.</small>
            <div className="pp-nova-botoes">
              <button type="button" className="btn" onClick={() => setVirarModelo(null)}>Cancelar</button>
              <button type="submit" className="btn btn-acao" disabled={ocupado}>{virarModelo.modo === 'atualizar' ? 'Atualizar modelo' : 'Criar modelo'}</button>
            </div>
          </form>
        )}

        {novaEtapa && (
          <form
            className="pp-nova"
            onSubmit={async (ev) => {
              ev.preventDefault();
              if (await agir(`/api/processos/${p.id}/etapas`, { nome: novaEtapa.nome, duracao_dias: Number(novaEtapa.duracao), depois_de: novaEtapa.depois || undefined })) setNovaEtapa(null);
            }}
          >
            <label className="pn-campo pp-largo"><span>Nova etapa só deste cliente</span><input className="input" autoFocus required value={novaEtapa.nome} onChange={(e) => setNovaEtapa({ ...novaEtapa, nome: e.target.value })} placeholder="Ex.: Tradução para inglês" /></label>
            <label className="pn-campo"><span>Dias</span><input className="input" type="number" min={0} max={3650} value={novaEtapa.duracao} onChange={(e) => setNovaEtapa({ ...novaEtapa, duracao: e.target.value })} /></label>
            <label className="pn-campo"><span>Depois de</span>
              <select className="input" value={novaEtapa.depois} onChange={(e) => setNovaEtapa({ ...novaEtapa, depois: e.target.value })}>
                {p.etapas.filter((e) => e.status !== 'pulada').map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            </label>
            <div className="pp-nova-botoes">
              <button type="button" className="btn" onClick={() => setNovaEtapa(null)}>Cancelar</button>
              <button type="submit" className="btn btn-acao" disabled={ocupado}>Pôr no cronograma</button>
            </div>
          </form>
        )}

        <ol className="pp-etapas">
          {p.etapas.map((e, idx) => {
            const encerrada = e.status === 'concluida' || e.status === 'pulada';
            const podeEditar = aberto && !encerrada && p.status !== 'pausado';
            const aberta = abertas[e.id] ?? (e.status === 'andamento' || e.status === 'bloqueada');
            const entregue = e.entregaveis.filter((x) => x.status === 'entregue').length;
            return (
              <li key={e.id} className={`pp-etapa s-${e.status}${e.atrasada ? ' atrasada' : ''}`}>
                <div className="pp-etapa-linha">
                  <span className="pp-marca" aria-hidden>
                    {e.status === 'concluida' ? <CheckCircle2 size={18} /> : e.status === 'bloqueada' ? <Lock size={16} /> : e.status === 'pulada' ? <SkipForward size={16} /> : e.status === 'andamento' ? <Play size={15} /> : <Circle size={16} />}
                  </span>
                  <button type="button" className="pp-etapa-nome" onClick={() => setAbertas((a) => ({ ...a, [e.id]: !aberta }))} aria-expanded={aberta}>
                    <strong>{e.nome}</strong>
                    <small>
                      {STATUS_ETAPA[e.status]}
                      {e.paralela ? ' · em paralelo' : ''}
                      {e.responsavel_nome ? ` · ${e.responsavel_nome}` : ''}
                      {e.entregaveis.length ? ` · ${entregue}/${e.entregaveis.length} entregue(s)` : ''}
                    </small>
                  </button>
                  <div className="pp-etapa-datas">
                    <span title="Prevista"><CalendarClock size={12} /> {dataBr(e.status === 'concluida' ? e.data_realizada : e.data_prevista)}</span>
                    {e.atrasada && <em className="pp-flag atraso">atrasada</em>}
                    {e.estouraPromessa && <em className="pp-flag risco">passa do prometido</em>}
                  </div>
                  <ChevronDown size={16} className={`pp-seta${aberta ? ' aberta' : ''}`} aria-hidden />
                </div>

                {aberta && (
                  <div className="pp-etapa-corpo">
                    {e.status === 'bloqueada' && (
                      <div className="pp-faixa trava">
                        <Lock size={14} /> Travada por <strong>{TRAVAS.find((t) => t.id === e.bloqueio_tipo)?.nome}</strong> desde {e.bloqueado_em ? quando(e.bloqueado_em) : '—'}: {e.bloqueio_motivo}
                        {e.bloqueio_tipo === 'cliente' && <small> · Ao destravar, os dias parados estendem o prazo (não é atraso da equipe).</small>}
                      </div>
                    )}
                    {e.status === 'pulada' && <p className="pp-nota">Tirada do cronograma: {e.pular_motivo}</p>}

                    <div className="pp-quatro">
                      <div><small>Planejada</small><strong>{dataBr(e.data_planejada)}</strong></div>
                      <div className={e.atrasada ? 'alerta' : ''}>
                        <small>Prevista{e.prevista_fixada ? ' (ajustada)' : ''}</small>
                        <strong>{dataBr(e.data_prevista)}</strong>
                        {podeEditar && <button type="button" className="pp-link" onClick={() => setPedido({ tipo: 'prazo', etapa: e, campo: 'prevista' })}>mudar</button>}
                      </div>
                      <div><small>Realizada</small><strong>{dataBr(e.data_realizada)}</strong></div>
                      <div className={e.estouraPromessa ? 'alerta' : ''}>
                        <small>Prometida ao cliente</small>
                        <strong>{dataBr(e.data_comprometida)}</strong>
                        {aberto && !encerrada && <button type="button" className="pp-link" onClick={() => setPedido({ tipo: 'prazo', etapa: e, campo: 'comprometida' })}>{e.data_comprometida ? 'mudar' : 'definir'}</button>}
                      </div>
                    </div>
                    {e.espera_cliente_dias > 0 && <p className="pp-nota">Esperou o cliente {e.espera_cliente_dias} dia(s): o prazo foi estendido.</p>}

                    {podeEditar && (
                      <div className="pp-config">
                        <label className="pn-campo"><span>Nome</span><input className="input" defaultValue={e.nome} onBlur={(ev) => ev.target.value.trim() && ev.target.value.trim() !== e.nome && editar(e, { nome: ev.target.value })} /></label>
                        <label className="pn-campo"><span>Dias ({p.dias_uteis ? 'úteis' : 'corridos'})</span><input className="input" type="number" min={0} max={3650} defaultValue={e.duracao_dias} onBlur={(ev) => Number(ev.target.value) !== e.duracao_dias && editar(e, { duracao_dias: Number(ev.target.value) })} /></label>
                        <label className="pn-campo"><span>Responsável</span>
                          <select className="input" value={e.responsavel_id || ''} onChange={(ev) => editar(e, { responsavel_id: ev.target.value || null })}>
                            <option value="">Ninguém</option>
                            {equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                          </select>
                        </label>
                        {idx > 0 && (
                          <label className="pp-check"><input type="checkbox" checked={e.paralela} onChange={(ev) => editar(e, { paralela: ev.target.checked })} /> Corre junto com a anterior</label>
                        )}
                      </div>
                    )}

                    {(e.entregaveis.length > 0 || podeEditar) && (
                      <div className="pp-entregas">
                        <small>Entregáveis</small>
                        {e.entregaveis.map((x) => {
                          const pedidoAberto = validacoes.find((v) => v.entregavelId === x.id && !v.decisao);
                          const ultimo = validacoes.find((v) => v.entregavelId === x.id && v.decisao && v.decisao !== 'cancelado');
                          const podePedir = aberto && !encerrada && p.status !== 'pausado' && x.aprovacao !== 'aguardando' && x.aprovacao !== 'aprovado';
                          return (
                            <div key={x.id} className="pp-entregavel">
                              <label className={`pp-check${x.status === 'entregue' && x.aprovacao !== 'aguardando' ? ' feito' : ''}`}>
                                <input type="checkbox" disabled={!podeEditar || ocupado || x.aprovacao === 'aguardando'} checked={x.status === 'entregue'} onChange={(ev) => agir(`/api/processos/${p.id}/entregaveis/${x.id}`, { entregue: ev.target.checked })} />
                                {x.nome}
                                {x.obrigatorio && <em className="pp-flag">obrigatório</em>}
                                {x.aprovacao === 'aguardando' && <em className="pp-aprov aguardando">com o cliente{x.rodadas ? ` · rodada ${x.rodadas + 1}` : ''}</em>}
                                {x.aprovacao === 'aprovado' && <em className="pp-aprov aprovado"><ThumbsUp size={11} /> aprovado{ultimo?.canal ? ` (${ultimo.canal === 'equipe' ? ultimo.decididoPor || 'equipe' : ultimo.canal === 'whatsapp' ? 'WhatsApp' : 'link'})` : ''}</em>}
                                {x.aprovacao === 'ajuste' && <em className="pp-aprov ajuste" title={ultimo?.comentario || ''}>ajuste pedido{x.rodadas ? ` · ${x.rodadas} rodada(s)` : ''}{ultimo?.comentario ? `: “${ultimo.comentario}”` : ''}</em>}
                                {x.entregue_em && <small>{x.entregue_por ? `${x.entregue_por}, ` : ''}{quando(x.entregue_em)}</small>}
                              </label>
                              {podePedir && aprovar?.entregavelId !== x.id && (
                                <button type="button" className="pp-link" onClick={() => setAprovar({ entregavelId: x.id, link: x.evidencia || '', mensagem: '' })}>{x.aprovacao === 'ajuste' ? 'mandar de novo' : 'pedir aprovação'}</button>
                              )}
                              {pedidoAberto && resposta?.validacaoId !== pedidoAberto.id && (
                                <button type="button" className="pp-link" onClick={() => setResposta({ validacaoId: pedidoAberto.id, decisao: 'aprovado', comentario: '', quem: '' })}>registrar resposta</button>
                              )}
                              {aprovar?.entregavelId === x.id && (
                                <form
                                  className="pp-aprovar"
                                  onSubmit={async (ev) => {
                                    ev.preventDefault();
                                    setOcupado(true);
                                    setErro('');
                                    try {
                                      const r = await chamar<{ enviado: boolean; motivo: string | null; link: string | null; processo: Processo }>(`/api/processos/${p.id}/entregaveis/${x.id}/aprovacao`, { method: 'POST', body: { link: aprovar.link, mensagem: aprovar.mensagem } });
                                      setP(r.processo);
                                      setAprovar(null);
                                      setAviso(`${r.enviado ? 'Pedido enviado pelo WhatsApp.' : `Pedido guardado na conversa: o WhatsApp não enviou${r.motivo ? ` (${r.motivo})` : ''}.`} A etapa espera o cliente: o prazo da equipe não corre.${r.link ? '' : ' Sem endereço público, o cliente responde APROVO ou AJUSTE pelo WhatsApp.'}`);
                                      void carregar();
                                      onMudou();
                                    } catch (err) {
                                      setErro(err instanceof Error ? err.message : 'Não foi possível pedir.');
                                    } finally {
                                      setOcupado(false);
                                    }
                                  }}
                                >
                                  <input className="input" type="url" placeholder="Link da entrega (Drive, Figma...) — opcional" aria-label="Link da entrega" value={aprovar.link} onChange={(ev) => setAprovar({ ...aprovar, link: ev.target.value })} />
                                  <textarea className="input" rows={2} placeholder={`Mensagem (opcional). Padrão: “${x.nome} está pronto para você ver.”`} aria-label="Mensagem" value={aprovar.mensagem} onChange={(ev) => setAprovar({ ...aprovar, mensagem: ev.target.value })} />
                                  <div className="pp-nova-botoes">
                                    <button type="button" className="btn rdt-mini" onClick={() => setAprovar(null)}>Cancelar</button>
                                    <button type="submit" className="btn btn-acao rdt-mini" disabled={ocupado}>Mandar para aprovar</button>
                                  </div>
                                </form>
                              )}
                              {pedidoAberto && resposta?.validacaoId === pedidoAberto.id && (
                                <form
                                  className="pp-aprovar"
                                  onSubmit={async (ev) => {
                                    ev.preventDefault();
                                    setOcupado(true);
                                    setErro('');
                                    try {
                                      const r = await chamar<{ processo: Processo; concluiuEtapa: boolean; negociacaoSugerida: Negociacao | null }>(`/api/processos/${p.id}/validacoes/${resposta.validacaoId}/decidir`, { method: 'POST', body: resposta });
                                      setP(r.processo);
                                      setResposta(null);
                                      setAviso(r.negociacaoSugerida ? `Passou das rodadas incluídas: a negociação ${r.negociacaoSugerida.numero} ficou em rascunho. Defina valor e prazo e envie.` : r.concluiuEtapa ? 'Aprovado. Tudo da etapa estava aprovado: ela foi concluída.' : 'Resposta registrada.');
                                      void carregar();
                                      void carregarNegociacoes();
                                      onMudou();
                                    } catch (err) {
                                      setErro(err instanceof Error ? err.message : 'Não foi possível registrar.');
                                    } finally {
                                      setOcupado(false);
                                    }
                                  }}
                                >
                                  <div className="pp-virar-opcoes" role="radiogroup" aria-label="Resposta do cliente">
                                    <label className="pp-check"><input type="radio" name={`r-${x.id}`} checked={resposta.decisao === 'aprovado'} onChange={() => setResposta({ ...resposta, decisao: 'aprovado' })} /> Aprovou</label>
                                    <label className="pp-check"><input type="radio" name={`r-${x.id}`} checked={resposta.decisao === 'ajuste'} onChange={() => setResposta({ ...resposta, decisao: 'ajuste' })} /> Pediu ajuste</label>
                                    <label className="pp-check"><input type="radio" name={`r-${x.id}`} checked={resposta.decisao === 'cancelado'} onChange={() => setResposta({ ...resposta, decisao: 'cancelado' })} /> Cancelar o pedido</label>
                                  </div>
                                  {resposta.decisao !== 'cancelado' && <input className="input" placeholder="Como foi? Ex.: por telefone" aria-label="Como foi" value={resposta.quem} onChange={(ev) => setResposta({ ...resposta, quem: ev.target.value })} />}
                                  <textarea className="input" rows={2} required={resposta.decisao === 'ajuste'} placeholder={resposta.decisao === 'ajuste' ? 'O que o cliente pediu para mudar?' : 'Observação (opcional)'} aria-label="Comentário" value={resposta.comentario} onChange={(ev) => setResposta({ ...resposta, comentario: ev.target.value })} />
                                  <div className="pp-nova-botoes">
                                    <button type="button" className="btn rdt-mini" onClick={() => setResposta(null)}>Voltar</button>
                                    <button type="submit" className="btn btn-acao rdt-mini" disabled={ocupado}>Registrar</button>
                                  </div>
                                </form>
                              )}
                            </div>
                          );
                        })}
                        {podeEditar && (
                          <form
                            className="pp-add-ent"
                            onSubmit={async (ev) => {
                              ev.preventDefault();
                              const f = ev.currentTarget;
                              const nome = (f.elements.namedItem('nome') as HTMLInputElement).value;
                              if (nome.trim() && (await agir(`/api/processos/${p.id}/etapas/${e.id}/entregaveis`, { nome, obrigatorio: true }))) f.reset();
                            }}
                          >
                            <input className="input" name="nome" placeholder="+ entregável" aria-label="Novo entregável" />
                          </form>
                        )}
                      </div>
                    )}

                    {aberto && !encerrada && (
                      <div className="pp-etapa-acoes">
                        {e.status === 'nao_iniciada' && <button type="button" className="btn" disabled={ocupado || p.status === 'pausado'} onClick={() => acaoEtapa(e, 'iniciar')}><Play size={14} /> Começar</button>}
                        {(e.status === 'nao_iniciada' || e.status === 'andamento') && <button type="button" className="btn btn-acao" disabled={ocupado || p.status === 'pausado'} onClick={() => acaoEtapa(e, 'concluir')}><Check size={14} /> Concluir</button>}
                        {(e.status === 'nao_iniciada' || e.status === 'andamento') && <button type="button" className="btn" disabled={ocupado || p.status === 'pausado'} onClick={() => setPedido({ tipo: 'travar', etapa: e })}><Lock size={14} /> Travou</button>}
                        {e.status === 'bloqueada' && e.bloqueio_tipo !== 'dependencia' && <button type="button" className="btn btn-acao" disabled={ocupado || p.status === 'pausado'} onClick={() => acaoEtapa(e, 'desbloquear')}><LockOpen size={14} /> Destravou</button>}
                        <button type="button" className="btn btn-quieto" disabled={ocupado} onClick={() => setPedido({ tipo: 'pular', etapa: e })}><SkipForward size={14} /> Tirar do cronograma</button>
                        <span className="pp-mover">
                          <button type="button" className="btn pp-icone" aria-label="Subir etapa" disabled={ocupado || idx === 0} onClick={() => mover(idx, -1)}><ArrowUp size={14} /></button>
                          <button type="button" className="btn pp-icone" aria-label="Descer etapa" disabled={ocupado || idx === p.etapas.length - 1} onClick={() => mover(idx, 1)}><ArrowDown size={14} /></button>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {!p.etapas.length && <li className="pp-vazio">Processo em branco. Use “+ Etapa” para montar o cronograma deste cliente.</li>}
        </ol>

        <DependenciasDoProcesso processoId={p.id} etapas={p.etapas} aberto={aberto} onMudou={async () => (await carregar(), onMudou())} abrirProcesso={abrirProcesso} />
        <HorasDoProcesso processoId={p.id} etapas={p.etapas} aberto={aberto} />
        <RecursosDoProcesso
          p={p}
          onMudou={() => {
            void carregar();
            onMudou();
          }}
        />
        <CamposProprios entidade="processo" id={p.id} titulo="Campos do processo" />

        {verHistorico && (
          <ol className="pp-historico">
            {[...p.eventos].reverse().map((ev) => (
              <li key={ev.id}>
                <strong>{ev.resumo}</strong>
                {ev.motivo && <span>Motivo: {ev.motivo}</span>}
                <small>{ev.autor.nome || 'Sistema'} · {quando(ev.em)}</small>
              </li>
            ))}
          </ol>
        )}

        {pedido && (
          <PedidoModal
            pedido={pedido}
            processo={p}
            onFechar={() => setPedido(null)}
            enviar={async (dados) => {
              let ok = false;
              if (pedido.tipo === 'prazo') ok = await agir(`/api/processos/${p.id}/etapas/${pedido.etapa.id}/prazo`, { campo: pedido.campo, data: dados.data, motivo: dados.motivo });
              else if (pedido.tipo === 'pular') ok = await acaoEtapa(pedido.etapa!, 'pular', { motivo: dados.motivo });
              else if (pedido.tipo === 'travar') ok = await acaoEtapa(pedido.etapa!, 'bloquear', { motivo: dados.motivo, tipo: dados.tipo });
              else if (pedido.tipo === 'pausar') ok = await agir(`/api/processos/${p.id}/acao`, { acao: 'pausar', motivo: dados.motivo, tipo: dados.tipo });
              else if (pedido.tipo === 'cancelar') ok = await agir(`/api/processos/${p.id}/acao`, { acao: 'cancelar', motivo: dados.motivo });
              if (ok) setPedido(null);
              return ok;
            }}
            erro={erro}
            ocupado={ocupado}
          />
        )}
      </aside>
    </div>
  );
}

function PedidoModal({
  pedido,
  processo,
  onFechar,
  enviar,
  erro,
  ocupado,
}: {
  pedido: Pedido;
  processo: Processo;
  onFechar: () => void;
  enviar: (d: { motivo: string; tipo: string; data: string }) => Promise<boolean>;
  erro: string;
  ocupado: boolean;
}) {
  const etapa = 'etapa' in pedido ? pedido.etapa : undefined;
  const ehPrazo = pedido.tipo === 'prazo';
  const campo = ehPrazo ? pedido.campo : null;
  const [motivo, setMotivo] = useState('');
  const [tipo, setTipo] = useState('cliente');
  const [data, setData] = useState(ehPrazo ? (campo === 'prevista' ? etapa?.data_prevista : etapa?.data_comprometida) || '' : '');
  const [impacto, setImpacto] = useState<{ impacto: Impacto[]; estouraPromessa: Impacto[] } | null>(null);
  const [erroSim, setErroSim] = useState('');

  useEffect(() => {
    if (!ehPrazo || !etapa || !data || data.length !== 10) return;
    let vivo = true;
    chamar<{ impacto: Impacto[]; estouraPromessa: Impacto[] }>(`/api/processos/${processo.id}/etapas/${etapa.id}/prazo`, { method: 'POST', body: { campo, data, simular: true } })
      .then((r) => vivo && (setImpacto(r), setErroSim('')))
      .catch((e) => vivo && (setImpacto(null), setErroSim(e instanceof Error ? e.message : '')));
    return () => {
      vivo = false;
    };
  }, [data, ehPrazo, etapa, campo, processo.id]);

  const titulo = useMemo(() => {
    if (pedido.tipo === 'prazo') return pedido.campo === 'prevista' ? `Nova previsão para “${pedido.etapa.nome}”` : `Prazo prometido ao cliente em “${pedido.etapa.nome}”`;
    if (pedido.tipo === 'pular') return `Tirar “${pedido.etapa?.nome}” do cronograma`;
    if (pedido.tipo === 'travar') return `O que travou “${pedido.etapa?.nome}”?`;
    if (pedido.tipo === 'pausar') return `Pausar ${processo.numero}`;
    return `Cancelar ${processo.numero}`;
  }, [pedido, processo.numero]);

  const precisaTipo = pedido.tipo === 'travar' || pedido.tipo === 'pausar';
  return (
    <div className="pn-modal-fundo" role="presentation" onClick={onFechar}>
      <form
        className="pn-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pp-pedido-titulo"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void enviar({ motivo, tipo, data });
        }}
      >
        <div className="pn-modal-topo">
          <h3 id="pp-pedido-titulo">{titulo}</h3>
          <button type="button" className="btn pn-icone" aria-label="Fechar" onClick={onFechar}><X size={16} /></button>
        </div>
        {ehPrazo && (
          <label className="pn-campo">
            <span>Data</span>
            <input className="input" type="date" required={campo === 'prevista'} value={data} onChange={(e) => setData(e.target.value)} />
          </label>
        )}
        {ehPrazo && impacto && impacto.impacto.length > 0 && (
          <div className="pp-impacto">
            <small>O que muda no cronograma</small>
            <ul>
              {impacto.impacto.map((x) => (
                <li key={x.etapaId} className={x.comprometida && x.para > x.comprometida ? 'alerta' : ''}>
                  <span>{x.nome}</span>
                  <span className="mono">{dataBr(x.de)} → {dataBr(x.para)}</span>
                </li>
              ))}
            </ul>
            {impacto.estouraPromessa.length > 0 && (
              <p className="pp-alerta"><AlertTriangle size={14} /> Passa da data prometida ao cliente: o processo vai ficar “em risco”.</p>
            )}
          </div>
        )}
        {ehPrazo && erroSim && <p className="pp-alerta">{erroSim}</p>}
        {precisaTipo && (
          <label className="pn-campo">
            <span>Quem está segurando</span>
            <div className="pp-tipos" role="radiogroup">
              {TRAVAS.map((t) => (
                <button type="button" role="radio" aria-checked={tipo === t.id} key={t.id} className={`pp-tipo${tipo === t.id ? ' ativo' : ''}`} onClick={() => setTipo(t.id)}>
                  {t.nome}
                </button>
              ))}
            </div>
            {tipo === 'cliente' && pedido.tipo === 'travar' && <small>Os dias esperando o cliente não contam como atraso da equipe.</small>}
          </label>
        )}
        <label className="pn-campo">
          <span>Motivo</span>
          <textarea className="input" rows={2} required value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder={pedido.tipo === 'prazo' ? 'Ex.: cliente pediu outra paleta' : 'Fica no histórico do cliente'} />
        </label>
        {erro && <p className="proposal-error" role="alert">{erro}</p>}
        <div className="pn-acoes">
          <button type="button" className="btn" onClick={onFechar}>Voltar</button>
          <button type="submit" className={`btn ${pedido.tipo === 'cancelar' ? 'btn-perigo' : 'btn-acao'}`} disabled={ocupado || !motivo.trim()}>
            {pedido.tipo === 'cancelar' ? 'Cancelar processo' : 'Confirmar'}
          </button>
        </div>
      </form>
    </div>
  );
}
