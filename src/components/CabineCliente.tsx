// Cabine do cliente (V2): onde ele está, o que falta, onde travou e o cronograma de todos os processos dele.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarDays, CheckCircle2, ClipboardList, Lock, MessageCircle, Plus, Wallet, X } from 'lucide-react';
import { ProcessoPainel } from './ProcessoPainel';
import { CamposProprios } from './CamposProprios';
import { Combinados } from './Combinados';
import { Avaliacoes, Negociacoes } from './Negociacoes';
import { CarteiraCliente } from './Carteira';
import { PacotesDoCliente } from './Pacotes';
import { emitZapFlowSync } from '../lib/liveSync';
import { chamar, dataBr, dataCurta, hojeIso, reais, SAUDE, type Cabine, type Modelo, type Pessoa, type ProcessoResumo } from '../lib/processos';

const diaMs = 86400000;
const emMs = (iso: string) => new Date(`${iso}T12:00:00Z`).getTime();

/**
 * parte: 'operacao' = onde está, o que falta, cronograma e reuniões (aba Resumo da ficha);
 *        'negocios' = negociações, avaliações, carteira e pacotes (aba Negócios);
 *        'tudo' = as duas e os campos próprios (uso antigo).
 */
export function CabineCliente({ clienteId, abrirConversa, abrirProcessoId, onClienteMudou, parte = 'tudo' }: { clienteId: string; abrirConversa?: () => void; abrirProcessoId?: string | null; onClienteMudou?: () => unknown; parte?: 'operacao' | 'negocios' | 'tudo' }) {
  const [cab, setCab] = useState<Cabine | null>(null);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState<string | null>(abrirProcessoId || null);
  const [criando, setCriando] = useState(false);
  const [verConcluidos, setVerConcluidos] = useState(false);
  const [funis, setFunis] = useState<{ id: string; nome: string }[]>([]);
  useEffect(() => {
    chamar<{ funis: { id: string; nome: string }[] }>('/api/funis').then((r) => setFunis(r.funis), () => setFunis([]));
  }, []);
  const mudarFunil = async (funilId: string) => {
    try {
      await chamar(`/api/contacts/${clienteId}/funil`, { method: 'POST', body: { funil_id: funilId } });
      await carregar();
      // A ficha (etapa no topo) e o quadro do funil precisam do cliente novo.
      await onClienteMudou?.();
      emitZapFlowSync(['kanban', 'customers']);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível trocar de funil.');
    }
  };

  const carregar = useCallback(async () => {
    try {
      setCab(await chamar<Cabine>(`/api/contacts/${clienteId}/cabine`));
      setErro('');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    }
  }, [clienteId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (!cab) return <p className="cab-vazio">{erro || 'Carregando a operação do cliente…'}</p>;

  const processos = cab.processos || [];
  const abertos = processos.filter((p) => p.status !== 'concluido' && p.status !== 'cancelado');
  const encerrados = processos.filter((p) => p.status === 'concluido' || p.status === 'cancelado');
  const idxJornada = cab.jornada.etapas.findIndex((e) => e.id === cab.jornada.etapa);
  const t = cab.travado;

  if (parte === 'negocios') {
    return (
      <div className="cab cab-negocios">
        {erro && <p className="proposal-error" role="alert">{erro}</p>}
        <Negociacoes clienteId={clienteId} processos={abertos} onMudou={carregar} sinal={cab} />
        <CarteiraCliente clienteId={clienteId} sinal={cab} />
        <PacotesDoCliente clienteId={clienteId} />
        <Avaliacoes clienteId={clienteId} sinal={cab} />
      </div>
    );
  }

  return (
    <div className="cab">
      {t && (
        <div className={`cab-travado ${t.tipo === 'atraso' ? 'atraso' : 'trava'}`} role="status">
          <span className="cab-travado-icone">{t.tipo === 'atraso' ? <AlertTriangle size={18} /> : <Lock size={17} />}</span>
          <div className="cab-travado-texto">
            <strong>{t.tipo === 'atraso' ? 'Atrasado' : 'Travado'} · {t.processo} › {t.etapa}</strong>
            <span>
              {t.tipo === 'atraso' ? `${t.dias} dia(s) depois do previsto (${t.motivo})` : `${t.tipoNome}${t.dias ? ` há ${t.dias} dia(s)` : ' desde hoje'}: ${t.motivo}`}
            </span>
          </div>
          {t.tipo === 'cliente' && abrirConversa && (
            <button type="button" className="btn" onClick={abrirConversa}><MessageCircle size={14} /> Falar com o cliente</button>
          )}
          <button type="button" className="btn btn-acao" onClick={() => setAberto(t.processoId)}>Abrir</button>
        </div>
      )}

      <section className="cab-bloco cab-jornada" aria-label="Jornada">
        <div className="cab-jornada-trilha">
          {cab.jornada.etapas.map((e, i) => (
            <span key={e.id} className={`cab-passo${i < idxJornada ? ' feito' : ''}${i === idxJornada ? ' atual' : ''}${e.id === 'execucao' ? ' exec' : ''}`}>
              <i aria-hidden />
              {e.nome}
            </span>
          ))}
        </div>
        <div className="cab-jornada-lado">
          {funis.length > 1 && (
            <label className="cab-funil" title="Cada cliente pode andar num funil diferente">
              <span>Funil</span>
              <select className="input" value={cab.funil?.id || 'principal'} onChange={(e) => mudarFunil(e.target.value)}>
                {funis.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </select>
            </label>
          )}
          {cab.saude && <span className={`pc-saude ${SAUDE[cab.saude].tom}`}>{SAUDE[cab.saude].nome}</span>}
        </div>
      </section>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}

      <Combinados clienteId={clienteId} />

      <section className="cab-falta" aria-label="O que falta">
        {cab.falta && (
          <>
            <div><ClipboardList size={16} /><strong>{cab.falta.etapas}</strong><small>etapa(s) faltando</small></div>
            <div><CheckCircle2 size={16} /><strong>{cab.falta.entregaveis}</strong><small>entrega(s) pendente(s)</small></div>
            <div><CalendarDays size={16} /><strong>{cab.falta.reunioes}</strong><small>reunião(ões) marcada(s)</small></div>
          </>
        )}
        {cab.dinheiro && cab.dinheiro.contratadoCents > 0 && (
          <div className={cab.dinheiro.vencidoCents ? 'alerta' : ''}>
            <Wallet size={16} />
            <strong>{reais(cab.dinheiro.aReceberCents)}</strong>
            <small>a receber{cab.dinheiro.vencidoCents ? ` · ${reais(cab.dinheiro.vencidoCents)} vencido` : ''} · {reais(cab.dinheiro.contratadoCents)} contratado</small>
          </div>
        )}
      </section>

      {cab.processos !== null && (
        <section className="cab-bloco" aria-label="Cronograma">
          <div className="cab-cabeca">
            <h3>Cronograma</h3>
            <button type="button" className="btn btn-acao" onClick={() => setCriando(true)}><Plus size={14} /> Novo processo</button>
          </div>
          {abertos.length ? (
            <Gantt processos={abertos} abrir={setAberto} semCliente />
          ) : (
            <p className="cab-vazio">Nenhum processo em andamento. Quando um contrato com item ligado a um modelo é aceito, o processo abre sozinho; ou crie um aqui.</p>
          )}
          {encerrados.length > 0 && (
            <button type="button" className="btn btn-quieto cab-mais" onClick={() => setVerConcluidos((v) => !v)}>
              {verConcluidos ? 'Esconder' : 'Ver'} {encerrados.length} processo(s) encerrado(s)
            </button>
          )}
          {verConcluidos && (
            <ul className="cab-encerrados">
              {encerrados.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => setAberto(p.id)}>
                    <span className="mono">{p.numero}</span> {p.titulo}
                    <span className={`pc-saude ${SAUDE[p.saude].tom}`}>{SAUDE[p.saude].nome}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {cab.reunioes.length > 0 && (
        <section className="cab-bloco" aria-label="Próximas reuniões">
          <h3>Próximas reuniões</h3>
          <ul className="cab-reunioes">
            {cab.reunioes.map((r) => (
              <li key={r.id}><CalendarDays size={14} /> {r.title} <span>{new Date(r.scheduled_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span></li>
            ))}
          </ul>
        </section>
      )}

      {parte === 'tudo' && (
        <>
          <Negociacoes clienteId={clienteId} processos={abertos} onMudou={carregar} sinal={cab} />
          <Avaliacoes clienteId={clienteId} sinal={cab} />
          <CarteiraCliente clienteId={clienteId} sinal={cab} />
          <PacotesDoCliente clienteId={clienteId} />
          <CamposProprios entidade="cliente" id={clienteId} />
        </>
      )}

      {aberto && <ProcessoPainel processoId={aberto} onFechar={() => setAberto(null)} onMudou={carregar} />}
      {criando && (
        <NovoProcesso
          clienteId={clienteId}
          onFechar={() => setCriando(false)}
          onCriado={(id) => {
            setCriando(false);
            void carregar();
            setAberto(id);
          }}
        />
      )}
    </div>
  );
}

/** Linha do tempo dos processos abertos: cada etapa é uma barra; a linha vermelha é hoje; o losango, o prometido. */
export function Gantt({ processos, abrir, semCliente = false }: { processos: ProcessoResumo[]; abrir: (id: string) => void; semCliente?: boolean }) {
  const hoje = hojeIso();
  const { ini, fim } = useMemo(() => {
    const datas = processos.flatMap((p) => [p.inicio, p.fimPrevisto, p.prometido || p.inicio, ...p.etapas.flatMap((e) => [e.inicio || p.inicio, e.fim || p.inicio])]).concat(hoje);
    const a = datas.reduce((m, d) => (d < m ? d : m));
    const b = datas.reduce((m, d) => (d > m ? d : m));
    return { ini: emMs(a) - diaMs, fim: emMs(b) + diaMs * 2 };
  }, [processos, hoje]);
  const pct = (ms: number) => ((ms - ini) / (fim - ini)) * 100;
  const pos = (iso: string) => `${pct(emMs(iso))}%`;
  const larg = (a: string, b: string) => `${Math.max(0.8, ((emMs(b) - emMs(a) + diaMs) / (fim - ini)) * 100)}%`;
  // marcas da régua: no máximo ~10, em passos redondos (1, 2, 7, 14 ou 30 dias)
  const marcas = useMemo(() => {
    const dias = (fim - ini) / diaMs;
    const passo = [1, 2, 7, 14, 30].find((p) => dias / p <= 10) || 30;
    const out: number[] = [];
    const primeiro = new Date(ini);
    primeiro.setUTCHours(12, 0, 0, 0);
    if (passo === 7 || passo === 14) primeiro.setUTCDate(primeiro.getUTCDate() + ((8 - primeiro.getUTCDay()) % 7));
    for (let t = primeiro.getTime(); t < fim; t += passo * diaMs) if (t > ini) out.push(t);
    return out;
  }, [ini, fim]);
  const rot = (t: number) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: 'UTC' }).replace('.', '');

  return (
    <div className="gtt">
      <div className="gtt-linha is-cab" aria-hidden>
        <span className="gtt-rot">Processo</span>
        <span className="gtt-trilho">
          {marcas.filter((t) => Math.abs(pct(t) - pct(emMs(hoje))) > 5).map((t) => (
            <span key={t} className="gtt-marca" style={{ left: `${pct(t)}%` }}>{rot(t)}</span>
          ))}
          <span className="gtt-hoje-tag" style={{ left: pos(hoje) }}>hoje</span>
        </span>
        <span className="gtt-pct">%</span>
      </div>
      {processos.map((p) => (
        <button type="button" key={p.id} className="gtt-linha" onClick={() => abrir(p.id)}>
          <span className="gtt-rot">
            <span className="gtt-tit">
              <strong>{p.titulo}</strong>
              <small>
                <span className={`gtt-saude s-${p.saude}`}>{SAUDE[p.saude].nome}</span>
                {semCliente ? p.numero : p.cliente}
                {p.responsavel ? ` · ${p.responsavel.split(' ')[0]}` : ''}
              </small>
            </span>
          </span>
          <span className="gtt-trilho">
            {marcas.map((t) => <i key={t} className="gtt-grade" style={{ left: `${pct(t)}%` }} aria-hidden />)}
            <i className="gtt-hoje" style={{ left: pos(hoje) }} aria-hidden />
            {p.etapas.map((e) =>
              e.inicio && e.fim ? (
                <i
                  key={e.id}
                  className={`gtt-barra s-${e.status}${e.status !== 'concluida' && e.fim < hoje ? ' atrasada' : ''}`}
                  style={{ left: pos(e.inicio), width: larg(e.inicio, e.fim) }}
                  title={`${e.nome}: ${dataBr(e.inicio)} → ${dataBr(e.fim)}`}
                />
              ) : null
            )}
            {p.prometido && <i className="gtt-promessa" style={{ left: pos(p.prometido) }} title={`Prometido: ${dataBr(p.prometido)}`} aria-hidden />}
          </span>
          <span className="gtt-pct">
            <span className="gtt-anel" style={{ ['--p' as string]: p.progresso }} aria-hidden />
            <b className="num">{p.progresso}%</b>
          </span>
        </button>
      ))}
      <p className="gtt-legenda">
        <span><i className="gtt-barra s-concluida" /> concluída</span>
        <span><i className="gtt-barra s-andamento" /> em andamento</span>
        <span><i className="gtt-barra s-nao_iniciada" /> a fazer</span>
        <span><i className="gtt-barra s-bloqueada" /> travada</span>
        <span><i className="gtt-barra atrasada" /> atrasada</span>
        <span><i className="gtt-promessa" /> prometido ao cliente</span>
      </p>
    </div>
  );
}

function NovoProcesso({ clienteId, onFechar, onCriado }: { clienteId: string; onFechar: () => void; onCriado: (id: string) => void }) {
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [equipe, setEquipe] = useState<Pessoa[]>([]);
  const [contratos, setContratos] = useState<{ id: string; numero: string | null; title: string }[]>([]);
  const [f, setF] = useState({ modelo_id: '', titulo: '', inicio: hojeIso(), prometido: '', responsavel_id: '', contrato_id: '', dias_uteis: true });
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    chamar<{ modelos: Modelo[] }>('/api/processos/modelos').then((r) => setModelos(r.modelos)).catch(() => {});
    chamar<{ pessoas: Pessoa[] }>('/api/processos/equipe').then((r) => setEquipe(r.pessoas)).catch(() => {});
    chamar<{ contratos: { id: string; numero: string | null; title: string }[] }>(`/api/contratos?cliente=${clienteId}`).then((r) => setContratos(r.contratos)).catch(() => {});
  }, [clienteId]);
  const modelo = modelos.find((m) => m.id === f.modelo_id);

  return (
    <div className="pn-modal-fundo" role="presentation" onClick={onFechar}>
      <form
        className="pn-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="np-titulo"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          setOcupado(true);
          setErro('');
          try {
            const p = await chamar<{ id: string }>('/api/processos', {
              method: 'POST',
              body: { cliente_id: clienteId, modelo_id: f.modelo_id || null, titulo: f.titulo, inicio: f.inicio, prometido: f.prometido || null, responsavel_id: f.responsavel_id || null, contrato_id: f.contrato_id || null, dias_uteis: f.modelo_id ? undefined : f.dias_uteis },
            });
            onCriado(p.id);
          } catch (err) {
            setErro(err instanceof Error ? err.message : 'Não foi possível criar.');
          } finally {
            setOcupado(false);
          }
        }}
      >
        <div className="pn-modal-topo">
          <h3 id="np-titulo">Novo processo</h3>
          <button type="button" className="btn pn-icone" aria-label="Fechar" onClick={onFechar}><X size={16} /></button>
        </div>
        <label className="pn-campo">
          <span>Modelo</span>
          <select className="input" value={f.modelo_id} onChange={(e) => setF({ ...f, modelo_id: e.target.value })}>
            <option value="">Em branco (monto as etapas deste cliente)</option>
            {modelos.map((m) => <option key={m.id} value={m.id}>{m.nome} · {m.etapas.length} etapa(s)</option>)}
          </select>
          {modelo && <small>{modelo.etapas.map((e) => `${e.nome} (${e.duracao_dias}d)`).join(' → ')} · {modelo.dias_uteis ? 'dias úteis' : 'dias corridos'}</small>}
        </label>
        <label className="pn-campo">
          <span>Nome</span>
          <input className="input" value={f.titulo} required={!f.modelo_id} placeholder={modelo?.nome || 'Ex.: Reforma da cozinha'} onChange={(e) => setF({ ...f, titulo: e.target.value })} />
        </label>
        <div className="pp-dupla">
          <label className="pn-campo"><span>Começa em</span><input className="input" type="date" required value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value })} /></label>
          <label className="pn-campo"><span>Prometido ao cliente</span><input className="input" type="date" value={f.prometido} onChange={(e) => setF({ ...f, prometido: e.target.value })} /></label>
        </div>
        <label className="pn-campo">
          <span>Responsável</span>
          <select className="input" value={f.responsavel_id} onChange={(e) => setF({ ...f, responsavel_id: e.target.value })}>
            <option value="">Ninguém por enquanto</option>
            {equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
        </label>
        {contratos.length > 0 && (
          <label className="pn-campo">
            <span>Contrato</span>
            <select className="input" value={f.contrato_id} onChange={(e) => setF({ ...f, contrato_id: e.target.value })}>
              <option value="">Sem contrato</option>
              {contratos.map((c) => <option key={c.id} value={c.id}>{c.numero || '—'} · {c.title}</option>)}
            </select>
          </label>
        )}
        {!f.modelo_id && (
          <label className="pp-check"><input type="checkbox" checked={f.dias_uteis} onChange={(e) => setF({ ...f, dias_uteis: e.target.checked })} /> Contar prazos em dias úteis (pula fim de semana e feriado)</label>
        )}
        {erro && <p className="proposal-error" role="alert">{erro}</p>}
        <div className="pn-acoes">
          <button type="button" className="btn" onClick={onFechar}>Cancelar</button>
          <button type="submit" className="btn btn-acao" disabled={ocupado}>Criar processo</button>
        </div>
      </form>
    </div>
  );
}
