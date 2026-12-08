// Horas trabalhadas e horas extras automáticas (V2).
// - CronometroTopo: o cronômetro da pessoa no topo da tela (aparece só quando está rodando).
// - HorasModule: Processos › Horas. Semana, cronômetro, lançar à mão, extras e jornada (gestor).
// - HorasDoProcesso: bloco no painel do processo.
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, Play, Plus, Square, X } from 'lucide-react';
import { chamar, dataBr, hojeIso, reais } from '../lib/processos';
import { Kpi, KpiGrade } from './ui/Kit';
import { CircleDollarSign, Hourglass, TimerReset } from 'lucide-react';

export const hm = (min: number) => `${Math.floor(min / 60)}h${String(Math.round(min) % 60).padStart(2, '0')}`;
const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);
const somar = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const segunda = (iso: string) => somar(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));
const EVENTO = 'zapflow:cronometro';
const avisarCronometro = () => window.dispatchEvent(new Event(EVENTO));

type Cronometro = { inicio: string; processoId: string | null; etapaId: string | null; descricao: string; processo: { id: string; numero: string; titulo: string; cliente?: string } | null; minutos: number } | null;
type Lanc = { id: string; pessoaId: string; pessoa: string; data: string; inicio: string | null; fim: string | null; minutos: number; extraMinutos: number; extraPct: number; custoCents?: number; processo: { id: string; numero: string; titulo: string } | null; etapa: string | null; descricao: string; origem: string; status: string; canceladoMotivo: string };
type Semana = {
  pessoaId: string;
  pessoa: string;
  de: string;
  ate: string;
  dias: { data: string; dia: string; esperado: number; feriado: boolean; especial: boolean; feito: number; extra: number }[];
  totais: { feito: number; extra: number; esperado: number; custoCents?: number };
  lancamentos: Lanc[];
  jornada: { propria: number[] | null; padraoMinutos: number; custoHoraCents?: number | null };
  gestor: boolean;
  equipe: { id: string; nome: string }[];
  cronometro: Cronometro;
};
type ProcOpcao = { id: string; numero: string; titulo: string; cliente: string };

function useCronometro() {
  const [c, setC] = useState<Cronometro>(null);
  const [agora, setAgora] = useState(Date.now());
  const carregar = useCallback(() => chamar<{ cronometro: Cronometro }>('/api/horas/cronometro').then((r) => setC(r.cronometro), () => setC(null)), []);
  useEffect(() => {
    void carregar();
    const t = setInterval(() => setAgora(Date.now()), 30_000);
    window.addEventListener(EVENTO, carregar);
    return () => {
      clearInterval(t);
      window.removeEventListener(EVENTO, carregar);
    };
  }, [carregar]);
  const minutos = c ? Math.max(0, Math.floor((agora - Date.parse(c.inicio)) / 60000)) : 0;
  return { c, minutos, carregar };
}

/** No topo da tela: mostra o tempo rodando e para com um clique. */
export function CronometroTopo() {
  const { c, minutos } = useCronometro();
  const [aviso, setAviso] = useState('');
  if (!c) return aviso ? <span className="crn-topo-aviso" role="status">{aviso}</span> : null;
  return (
    <span className="crn-topo" title={c.processo ? `${c.processo.numero} · ${c.processo.titulo}` : c.descricao || 'Cronômetro'}>
      <i className="crn-ponto" aria-hidden />
      <span>{hm(minutos)}</span>
      {c.processo && <small>{c.processo.numero}</small>}
      <button
        type="button"
        aria-label="Parar o cronômetro e lançar as horas"
        onClick={async () => {
          try {
            const r = await chamar<{ aviso: string | null }>('/api/horas/cronometro/parar', { method: 'POST' });
            setAviso(r.aviso || 'Horas lançadas.');
            setTimeout(() => setAviso(''), 4000);
          } catch (e) {
            setAviso(msg(e, 'Não parou.'));
          }
          avisarCronometro();
        }}
      >
        <Square size={11} />
      </button>
    </span>
  );
}

function LancarForm({ processos, processoFixo, etapas, pessoaId, onFeito }: { processos?: ProcOpcao[]; processoFixo?: string; etapas?: { id: string; nome: string }[]; pessoaId?: string; onFeito: () => unknown }) {
  const [f, setF] = useState({ data: hojeIso(), modo: 'duracao' as 'duracao' | 'horario', horas: '', inicio: '', fim: '', processo_id: processoFixo || '', etapa_id: '', descricao: '' });
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const salvar = async () => {
    setOcupado(true);
    setErro('');
    try {
      const [h, m] = f.horas.replace(',', '.').split(/[:h]/);
      const minutos = f.horas.includes(':') || f.horas.includes('h') ? Number(h || 0) * 60 + Number(m || 0) : Math.round(Number(f.horas) * 60);
      await chamar('/api/horas', {
        method: 'POST',
        body: { data: f.data, ...(f.modo === 'horario' ? { inicio: f.inicio, fim: f.fim } : { minutos }), processo_id: f.processo_id || null, etapa_id: f.etapa_id || null, descricao: f.descricao, ...(pessoaId ? { pessoa_id: pessoaId } : {}) },
      });
      setF({ ...f, horas: '', inicio: '', fim: '', descricao: '' });
      await onFeito();
    } catch (e) {
      setErro(msg(e, 'Não foi possível lançar.'));
    } finally {
      setOcupado(false);
    }
  };
  const valido = f.modo === 'horario' ? Boolean(f.inicio && f.fim) : Number(f.horas.replace(',', '.').replace(/[:h].*/, '')) > 0 || /\d+[:h]\d+/.test(f.horas);
  return (
    <div className="hr-form">
      <div className="pv-novo-linha">
        <input className="input" type="date" max={hojeIso()} value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} aria-label="Dia" />
        <select className="input" value={f.modo} onChange={(e) => setF({ ...f, modo: e.target.value as 'duracao' | 'horario' })} aria-label="Como lançar">
          <option value="duracao">Quanto tempo</option>
          <option value="horario">De que horas a que horas</option>
        </select>
        {f.modo === 'duracao' ? (
          <input className="input hr-tempo" value={f.horas} onChange={(e) => setF({ ...f, horas: e.target.value })} placeholder="ex.: 1,5 ou 1:30" aria-label="Tempo" />
        ) : (
          <>
            <input className="input hr-tempo" type="time" value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value })} aria-label="Início" />
            <input className="input hr-tempo" type="time" value={f.fim} onChange={(e) => setF({ ...f, fim: e.target.value })} aria-label="Fim" />
          </>
        )}
        {!processoFixo && processos && (
          <select className="input" value={f.processo_id} onChange={(e) => setF({ ...f, processo_id: e.target.value })} aria-label="Processo">
            <option value="">Sem processo (interno)</option>
            {processos.map((p) => <option key={p.id} value={p.id}>{p.numero} · {p.titulo} ({p.cliente})</option>)}
          </select>
        )}
        {etapas && etapas.length > 0 && (
          <select className="input" value={f.etapa_id} onChange={(e) => setF({ ...f, etapa_id: e.target.value })} aria-label="Etapa">
            <option value="">Qualquer etapa</option>
            {etapas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        )}
        <input className="input pv-novo-titulo" value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} placeholder="O que fez (opcional)" aria-label="O que fez" />
        <button type="button" className="btn btn-acao" disabled={ocupado || !valido} onClick={salvar}><Plus size={14} /> Lançar</button>
      </div>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
    </div>
  );
}

function CronometroCartao({ processos, processoFixo, etapas, onMudou }: { processos?: ProcOpcao[]; processoFixo?: string; etapas?: { id: string; nome: string }[]; onMudou: () => unknown }) {
  const { c, minutos, carregar } = useCronometro();
  const [proc, setProc] = useState(processoFixo || '');
  const [etapa, setEtapa] = useState('');
  const [desc, setDesc] = useState('');
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const outro = c && processoFixo && c.processoId !== processoFixo;
  const agir = async (url: string, body?: unknown) => {
    setErro('');
    try {
      const r = await chamar<{ aviso?: string | null }>(url, { method: 'POST', body });
      setAviso(r?.aviso || '');
      await carregar();
      avisarCronometro();
      await onMudou();
    } catch (e) {
      setErro(msg(e, 'Não foi possível.'));
    }
  };
  return (
    <div className={`hr-crono${c && !outro ? ' rodando' : ''}`}>
      {c && !outro ? (
        <>
          <span className="hr-crono-tempo"><i className="crn-ponto" aria-hidden /> {hm(minutos)}</span>
          <span className="hr-crono-o-que">{c.processo ? `${c.processo.numero} · ${c.processo.titulo}` : 'Sem processo'}{c.descricao ? ` · ${c.descricao}` : ''}</span>
          <button type="button" className="btn btn-acao" onClick={() => agir('/api/horas/cronometro/parar')}><Square size={13} /> Parar e lançar</button>
        </>
      ) : (
        <>
          <Clock size={16} aria-hidden />
          {!processoFixo && processos && (
            <select className="input" value={proc} onChange={(e) => setProc(e.target.value)} aria-label="Processo do cronômetro">
              <option value="">Sem processo (interno)</option>
              {processos.map((p) => <option key={p.id} value={p.id}>{p.numero} · {p.titulo}</option>)}
            </select>
          )}
          {etapas && etapas.length > 0 && (
            <select className="input" value={etapa} onChange={(e) => setEtapa(e.target.value)} aria-label="Etapa do cronômetro">
              <option value="">Qualquer etapa</option>
              {etapas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          )}
          <input className="input pv-novo-titulo" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="No que vai trabalhar (opcional)" aria-label="Descrição" />
          <button type="button" className="btn btn-acao" onClick={() => agir('/api/horas/cronometro/iniciar', { processo_id: proc || null, etapa_id: etapa || null, descricao: desc })}>
            <Play size={13} /> {outro ? 'Trocar para este' : 'Iniciar'}
          </button>
          {outro && <small className="ng-nota">Rodando em {c?.processo?.numero || 'outra tarefa'} ({hm(minutos)}): trocar lança esse tempo.</small>}
        </>
      )}
      {aviso && <small className="pv-aviso" role="status">{aviso}</small>}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
    </div>
  );
}

function ListaLancamentos({ itens, verPessoa, onMudou }: { itens: Lanc[]; verPessoa?: boolean; onMudou: () => unknown }) {
  const [cancelando, setCancelando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  if (!itens.length) return <p className="cab-vazio">Nenhuma hora lançada.</p>;
  return (
    <ul className="hr-lista">
      {itens.map((l) => (
        <li key={l.id} className={l.status !== 'ok' ? 'cancelado' : ''}>
          <div className="hr-linha">
            <span className="hr-dia">{dataBr(l.data)}{l.inicio ? ` · ${l.inicio}${l.fim ? `–${l.fim}` : ''}` : ''}</span>
            <strong>{hm(l.minutos)}</strong>
            {l.extraMinutos > 0 && <span className="pc-saude risco mini">{hm(l.extraMinutos)} extra +{l.extraPct}%</span>}
            <span className="hr-o-que">
              {verPessoa && `${l.pessoa} · `}
              {l.processo ? `${l.processo.numero}${l.etapa ? ` › ${l.etapa}` : ''}` : 'interno'}
              {l.descricao && ` · ${l.descricao}`}
              {l.origem === 'cronometro' && ' · cronômetro'}
              {l.status !== 'ok' && ` · cancelado: ${l.canceladoMotivo}`}
            </span>
            {l.custoCents !== undefined && l.status === 'ok' && <span className="hr-custo">{reais(l.custoCents)}</span>}
            {l.status === 'ok' && cancelando !== l.id && (
              <button type="button" className="btn pp-icone" aria-label="Cancelar lançamento" title="Cancelar lançamento" onClick={() => (setCancelando(l.id), setMotivo(''), setErro(''))}><X size={13} /></button>
            )}
          </div>
          {cancelando === l.id && (
            <div className="pv-form pv-form-linha">
              <input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (fica guardado)" autoFocus />
              <button
                type="button"
                className="btn btn-perigo"
                disabled={!motivo.trim()}
                onClick={async () => {
                  try {
                    await chamar(`/api/horas/${l.id}/cancelar`, { method: 'POST', body: { motivo } });
                    setCancelando(null);
                    await onMudou();
                  } catch (e) {
                    setErro(msg(e, 'Não cancelou.'));
                  }
                }}
              >
                Cancelar lançamento
              </button>
              <button type="button" className="btn" onClick={() => setCancelando(null)}>Voltar</button>
              {erro && <span className="proposal-error">{erro}</span>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
function JornadaForm({ pessoaId, s, onSalvo }: { pessoaId: string; s: Semana; onSalvo: () => unknown }) {
  const base = s.jornada.propria || [0, 1, 2, 3, 4, 5, 6].map((d) => (d >= 1 && d <= 5 ? s.jornada.padraoMinutos : 0));
  const [dias, setDias] = useState(base.map((m) => String(m / 60).replace('.', ',')));
  const [custo, setCusto] = useState(s.jornada.custoHoraCents !== null && s.jornada.custoHoraCents !== undefined ? String(s.jornada.custoHoraCents / 100).replace('.', ',') : '');
  const [estado, setEstado] = useState('');
  return (
    <fieldset className="pvm hr-jornada">
      <legend>Jornada e custo da hora de {s.pessoa}</legend>
      <div className="hr-jornada-dias">
        {DIAS_CURTOS.map((d, i) => (
          <label key={d}>
            <span>{d}</span>
            <input className="input" inputMode="decimal" value={dias[i]} onChange={(e) => setDias(dias.map((x, k) => (k === i ? e.target.value : x)))} aria-label={`Horas em ${d}`} />
          </label>
        ))}
        <label>
          <span>R$/hora</span>
          <input className="input" inputMode="decimal" value={custo} onChange={(e) => setCusto(e.target.value)} placeholder="—" aria-label="Custo da hora" />
        </label>
      </div>
      <p className="ng-nota">Passou disso no dia, vira extra sozinho. Domingo e feriado é tudo extra. O custo da hora entra no custo real dos processos (o mês atual é recalculado ao salvar).</p>
      <div className="pv-form-botoes">
        <button
          type="button"
          className="btn btn-acao"
          onClick={async () => {
            try {
              await chamar(`/api/horas/jornada/${pessoaId}`, { method: 'PUT', body: { jornada: dias.map((x) => Math.round(Number(String(x).replace(',', '.') || 0) * 60)), custo_hora_cents: custo.trim() ? Math.round(Number(custo.replace(/\./g, '').replace(',', '.')) * 100) : null } });
              setEstado('Jornada salva.');
              await onSalvo();
            } catch (e) {
              setEstado(msg(e, 'Não salvou.'));
            }
          }}
        >
          Salvar jornada
        </button>
        {s.jornada.propria && (
          <button type="button" className="btn btn-quieto" onClick={async () => (await chamar(`/api/horas/jornada/${pessoaId}`, { method: 'PUT', body: { jornada: null } }), setEstado('Voltou ao padrão da empresa.'), await onSalvo())}>
            Usar o padrão da empresa
          </button>
        )}
        {estado && <span className="ng-nota" role="status">{estado}</span>}
      </div>
    </fieldset>
  );
}

/** Processos › Horas. */
export function HorasModule() {
  const [de, setDe] = useState(segunda(hojeIso()));
  const [pessoa, setPessoa] = useState('');
  const [s, setS] = useState<Semana | null>(null);
  const [procs, setProcs] = useState<ProcOpcao[]>([]);
  const [erro, setErro] = useState('');
  const [verJornada, setVerJornada] = useState(false);
  const carregar = useCallback(async () => {
    try {
      setS(await chamar<Semana>(`/api/horas?de=${de}&ate=${somar(de, 6)}${pessoa ? `&pessoa=${pessoa}` : ''}`));
      setErro('');
    } catch (e) {
      setErro(msg(e, 'Falha ao carregar as horas.'));
    }
  }, [de, pessoa]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  useEffect(() => {
    chamar<{ processos: ProcOpcao[] }>('/api/processos').then((r) => setProcs(r.processos), () => setProcs([]));
    const f = () => void carregar();
    window.addEventListener(EVENTO, f);
    return () => window.removeEventListener(EVENTO, f);
  }, [carregar]);
  if (!s) return <p className="cab-vazio">{erro || 'Carregando as horas…'}</p>;
  const maxDia = Math.max(...s.dias.map((d) => Math.max(d.feito, d.esperado)), 60);
  return (
    <div className="hr">
      <div className="hr-topo">
        <div className="hr-semana">
          <button type="button" className="btn pp-icone" aria-label="Semana anterior" onClick={() => setDe(somar(de, -7))}><ChevronLeft size={15} /></button>
          <strong>{dataBr(de)} a {dataBr(somar(de, 6))}</strong>
          <button type="button" className="btn pp-icone" aria-label="Próxima semana" disabled={somar(de, 7) > hojeIso()} onClick={() => setDe(somar(de, 7))}><ChevronRight size={15} /></button>
          {de !== segunda(hojeIso()) && <button type="button" className="btn btn-quieto" onClick={() => setDe(segunda(hojeIso()))}>Esta semana</button>}
        </div>
        {s.gestor && (
          <label className="gst-resp">
            <span>Pessoa</span>
            <select className="input" value={pessoa || s.pessoaId} onChange={(e) => setPessoa(e.target.value)}>
              {s.equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </label>
        )}
      </div>

      {!pessoa && <CronometroCartao processos={procs} onMudou={carregar} />}

      <KpiGrade>
        <Kpi icon={Clock} rotulo="Trabalhadas" valor={hm(s.totais.feito)} sub={`jornada de ${hm(s.totais.esperado)}`} meta={s.totais.esperado ? Math.min(1, s.totais.feito / s.totais.esperado) : null} />
        <Kpi icon={TimerReset} tom={s.totais.extra ? 'alerta' : undefined} rotulo="Horas extras" valor={hm(s.totais.extra)} />
        <Kpi icon={Hourglass} rotulo="Faltam para a jornada" valor={hm(Math.max(0, s.totais.esperado - s.totais.feito + s.totais.extra))} />
        {s.totais.custoCents !== undefined && <Kpi icon={CircleDollarSign} rotulo="Custo (com adicional)" valor={reais(s.totais.custoCents)} />}
      </KpiGrade>

      <section className="cab-bloco">
        <div className="hr-dias" role="table" aria-label="Horas por dia">
          {s.dias.map((d) => (
            <div key={d.data} className={`hr-dia-col${d.data === hojeIso() ? ' hoje' : ''}${d.especial ? ' especial' : ''}`} role="row">
              <span className="hr-dia-nome">{d.dia} {d.data.slice(8, 10)}{d.feriado ? ' · feriado' : ''}</span>
              <div className="hr-barra" aria-hidden>
                <i className="normal" style={{ height: `${((d.feito - d.extra) / maxDia) * 100}%` }} />
                <i className="extra" style={{ height: `${(d.extra / maxDia) * 100}%` }} />
                {d.esperado > 0 && <b style={{ bottom: `${(d.esperado / maxDia) * 100}%` }} />}
              </div>
              <strong>{d.feito ? hm(d.feito) : '—'}</strong>
              {d.extra > 0 && <small className="hr-extra">+{hm(d.extra)}</small>}
              <small>{d.esperado ? `de ${hm(d.esperado)}` : 'folga'}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="cab-bloco">
        <h3><Plus size={15} /> Lançar horas{pessoa ? ` de ${s.pessoa}` : ''}</h3>
        <LancarForm processos={procs} pessoaId={pessoa || undefined} onFeito={carregar} />
      </section>

      <section className="cab-bloco">
        <div className="cab-cabeca">
          <h3><Clock size={15} /> Lançamentos {pessoa ? `de ${s.pessoa}` : ''}</h3>
          {s.gestor && <button type="button" className="btn btn-quieto" onClick={() => setVerJornada(!verJornada)}>{verJornada ? 'Fechar jornada' : 'Jornada e custo da hora'}</button>}
        </div>
        {verJornada && s.gestor && <JornadaForm key={s.pessoaId} pessoaId={s.pessoaId} s={s} onSalvo={carregar} />}
        <ListaLancamentos itens={s.lancamentos} onMudou={carregar} />
        <p className="ng-nota">As extras contam as horas da pessoa em todas as unidades da empresa.</p>
      </section>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
    </div>
  );
}

/** Bloco "Horas" no painel do processo. */
export function HorasDoProcesso({ processoId, etapas, aberto }: { processoId: string; etapas: { id: string; nome: string; status: string }[]; aberto: boolean }) {
  const [h, setH] = useState<{ totais: { minutos: number; extra: number; custoCents?: number }; porPessoa: { pessoa: string; minutos: number; extra: number; custoCents?: number }[]; lancamentos: Lanc[] } | null>(null);
  const [lancar, setLancar] = useState(false);
  const [verTodos, setVerTodos] = useState(false);
  const carregar = useCallback(() => chamar<NonNullable<typeof h>>(`/api/processos/${processoId}/horas`).then(setH, () => setH(null)), [processoId]);
  useEffect(() => {
    void carregar();
    const f = () => void carregar();
    window.addEventListener(EVENTO, f);
    return () => window.removeEventListener(EVENTO, f);
  }, [carregar]);
  if (!h) return null;
  const abertas = etapas.filter((e) => !['concluida', 'pulada'].includes(e.status));
  return (
    <section className="pp-bloco hr-proc" aria-label="Horas">
      <div className="cab-cabeca">
        <h4><Clock size={15} /> Horas</h4>
        <span className="hr-proc-total">
          {hm(h.totais.minutos)}
          {h.totais.extra > 0 && <> · <span className="hr-extra">{hm(h.totais.extra)} extra</span></>}
          {h.totais.custoCents !== undefined && ` · ${reais(h.totais.custoCents)}`}
        </span>
      </div>
      {aberto && <CronometroCartao processoFixo={processoId} etapas={abertas} onMudou={carregar} />}
      {h.porPessoa.length > 0 && (
        <p className="ng-nota">{h.porPessoa.map((p) => `${p.pessoa}: ${hm(p.minutos)}${p.extra ? ` (${hm(p.extra)} extra)` : ''}${p.custoCents !== undefined ? ` ${reais(p.custoCents)}` : ''}`).join(' · ')}</p>
      )}
      <div className="pv-form-botoes">
        {!lancar && <button type="button" className="btn btn-quieto" onClick={() => setLancar(true)}><Plus size={13} /> Lançar à mão</button>}
        {h.lancamentos.length > 0 && <button type="button" className="cart-link" onClick={() => setVerTodos(!verTodos)}>{verTodos ? 'Esconder lançamentos' : `Ver ${h.lancamentos.length} lançamento(s)`}</button>}
      </div>
      {lancar && <LancarForm processoFixo={processoId} etapas={abertas} onFeito={async () => (setLancar(false), carregar())} />}
      {verTodos && <ListaLancamentos itens={h.lancamentos} verPessoa onMudou={carregar} />}
    </section>
  );
}
