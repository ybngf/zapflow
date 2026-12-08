// Processos (V2): a visão do gestor sobre todos os clientes, e os modelos que a empresa monta.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Archive, Layers, Lock, Plus, Save, Trash2, UserRound, Wand2, Clock } from 'lucide-react';
import { Gantt } from './CabineCliente';
import { ProcessoPainel } from './ProcessoPainel';
import { PosVendaDoModelo } from './Carteira';
import { MontarComIA } from './IaV2';
import { HorasModule } from './Horas';
import { Avatar, Kpi, KpiGrade, Painel } from './ui/Kit';
import { Activity, Clock3, PauseCircle, ShieldAlert, Workflow } from 'lucide-react';
import { chamar, SAUDE, type EtapaDeModelo, type Modelo, type ProcessoResumo, type Saude } from '../lib/processos';
import type { ProductItem } from '../types';

type Filtro = 'todos' | 'travados' | Saude;

export function ProcessosModule({ products, abrirCliente, abrirProcessoId, onAbriuProcesso }: { products: ProductItem[]; abrirCliente: (clienteId: string) => void; abrirProcessoId?: string | null; onAbriuProcesso?: () => void }) {
  const [secao, setSecao] = useState<'andamento' | 'modelos' | 'horas'>('andamento');
  useEffect(() => {
    if (abrirProcessoId) setSecao('andamento');
  }, [abrirProcessoId]);
  return (
    <div className="miolo prc">
      <div className="trk-toolbar">
        <div className="segmentado" role="tablist" aria-label="Processos">
          <button type="button" role="tab" aria-selected={secao === 'andamento'} className={secao === 'andamento' ? 'active' : ''} onClick={() => setSecao('andamento')}>Em andamento</button>
          <button type="button" role="tab" aria-selected={secao === 'modelos'} className={secao === 'modelos' ? 'active' : ''} onClick={() => setSecao('modelos')}><Layers size={14} /> Modelos</button>
          <button type="button" role="tab" aria-selected={secao === 'horas'} className={secao === 'horas' ? 'active' : ''} onClick={() => setSecao('horas')}><Clock size={14} /> Horas</button>
        </div>
      </div>
      {secao === 'andamento' ? <Andamento abrirCliente={abrirCliente} abrirProcessoId={abrirProcessoId} onAbriuProcesso={onAbriuProcesso} /> : secao === 'horas' ? <HorasModule /> : <Modelos products={products} />}
    </div>
  );
}

function Andamento({ abrirCliente, abrirProcessoId, onAbriuProcesso }: { abrirCliente: (id: string) => void; abrirProcessoId?: string | null; onAbriuProcesso?: () => void }) {
  const [lista, setLista] = useState<ProcessoResumo[] | null>(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [resp, setResp] = useState('');
  const [aberto, setAberto] = useState<string | null>(abrirProcessoId || null);
  useEffect(() => {
    if (!abrirProcessoId) return;
    setAberto(abrirProcessoId);
    onAbriuProcesso?.();
  }, [abrirProcessoId, onAbriuProcesso]);

  const carregar = useCallback(async () => {
    try {
      setLista((await chamar<{ processos: ProcessoResumo[] }>('/api/processos')).processos);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const contagem = useMemo(() => {
    const c: Record<string, number> = { todos: 0, travados: 0, atrasado: 0, em_risco: 0, pausado: 0, em_dia: 0 };
    for (const p of lista || []) {
      c.todos += 1;
      c[p.saude] = (c[p.saude] || 0) + 1;
      if (p.travas.length) c.travados += 1;
    }
    return c;
  }, [lista]);
  const responsaveis = useMemo(() => [...new Map((lista || []).filter((p) => p.responsavelId).map((p) => [p.responsavelId!, p.responsavel])).entries()], [lista]);
  const visiveis = (lista || [])
    .filter((p) => filtro === 'todos' || (filtro === 'travados' ? p.travas.length > 0 : p.saude === filtro))
    .filter((p) => !resp || p.responsavelId === resp)
    .sort((a, b) => ['atrasado', 'em_risco', 'pausado', 'em_dia'].indexOf(a.saude) - ['atrasado', 'em_risco', 'pausado', 'em_dia'].indexOf(b.saude));
  const travas = (lista || []).flatMap((p) => p.travas.map((t) => ({ ...t, cliente: p.cliente, clienteId: p.clienteId }))).sort((a, b) => b.dias - a.dias);

  if (!lista) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  const FILTROS: { id: Filtro; nome: string }[] = [
    { id: 'todos', nome: 'Todos' },
    { id: 'atrasado', nome: 'Atrasados' },
    { id: 'em_risco', nome: 'Em risco' },
    { id: 'travados', nome: 'Travados' },
    { id: 'pausado', nome: 'Pausados' },
    { id: 'em_dia', nome: 'Em dia' },
  ];

  return (
    <div className="prc-corpo">
      <KpiGrade>
        {([
          { id: 'todos', nome: 'Processos abertos', icon: Workflow, tom: undefined },
          { id: 'em_dia', nome: 'Em dia', icon: Activity, tom: undefined },
          { id: 'em_risco', nome: 'Em risco', icon: ShieldAlert, tom: 'alerta' },
          { id: 'atrasado', nome: 'Atrasados', icon: Clock3, tom: 'erro' },
          { id: 'travados', nome: 'Travados', icon: Lock, tom: 'roxo' },
          { id: 'pausado', nome: 'Pausados', icon: PauseCircle, tom: undefined },
        ] as const).map((f) => (
          <Kpi
            key={f.id}
            icon={f.icon}
            tom={contagem[f.id] ? f.tom : undefined}
            rotulo={f.nome}
            valor={contagem[f.id] || 0}
            sub={f.id === 'todos' ? `${lista.length ? Math.round(((contagem.em_dia || 0) / lista.length) * 100) : 0}% no prazo` : undefined}
            sel={filtro === f.id && f.id !== 'todos'}
            onClick={() => setFiltro(filtro === f.id ? 'todos' : f.id)}
          />
        ))}
      </KpiGrade>

      {travas.length > 0 && (
        <Painel icon={Lock} titulo="Onde está travado" sub={`${travas.length} trava(s) segurando entregas`}>
          <div className="prc-travas-grade">
            {travas.slice(0, 6).map((t) => (
              <button type="button" key={`${t.processoId}-${t.etapaId}`} className="prc-trava" onClick={() => setAberto(t.processoId)}>
                <span className="prc-trava-topo">
                  <Avatar nome={t.cliente} tamanho={30} />
                  <span>
                    <strong>{t.cliente}</strong>
                    <small>{t.processo} › {t.etapa}</small>
                  </span>
                  {t.dias > 0 && <em className="num">{t.dias}d</em>}
                </span>
                <span className="prc-trava-motivo"><b>{t.tipoNome}</b> {t.motivo}</span>
              </button>
            ))}
          </div>
        </Painel>
      )}

      <Painel
        icon={Workflow}
        titulo={`${FILTROS.find((f) => f.id === filtro)?.nome} · ${visiveis.length}`}
        sub="Cada linha é um processo; cada barra, uma etapa. Clique para abrir."
        acoes={
          responsaveis.length > 0 ? (
            <select className="input prc-resp" value={resp} onChange={(e) => setResp(e.target.value)} aria-label="Filtrar por responsável">
              <option value="">Todos os responsáveis</option>
              {responsaveis.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
            </select>
          ) : undefined
        }
      >
        {visiveis.length ? (
          <Gantt processos={visiveis} abrir={setAberto} />
        ) : (
          <p className="cab-vazio">{lista.length ? 'Nada neste filtro.' : 'Nenhum processo aberto. Eles nascem quando um contrato é aceito (item ligado a um modelo) ou na aba Operação do cliente.'}</p>
        )}
      </Painel>

      {aberto && <ProcessoPainel key={aberto} processoId={aberto} onFechar={() => setAberto(null)} onMudou={carregar} abrirProcesso={setAberto} />}
    </div>
  );
}

type EtapaRascunho = EtapaDeModelo & { _k: string };
type Rascunho = Partial<Omit<Modelo, 'etapas'>> & { etapas: EtapaRascunho[]; produtosIds: string[] };

const etapaVazia = (): EtapaRascunho => ({ _k: Math.random().toString(36).slice(2), nome: '', duracao_dias: 3, paralela: false, entregaveis: [] });

function Modelos({ products }: { products: ProductItem[] }) {
  const [modelos, setModelos] = useState<Modelo[] | null>(null);
  const [montando, setMontando] = useState(false);
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      setModelos((await chamar<{ modelos: Modelo[] }>('/api/processos/modelos?arquivados=1')).modelos);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  const abrir = (m?: Modelo) =>
    setEditando(
      m
        ? { ...m, etapas: m.etapas.map((e) => ({ ...e, _k: Math.random().toString(36).slice(2) })), produtosIds: m.produtos.map((p) => p.id) }
        : { nome: '', descricao: '', dias_uteis: true, etapas: [etapaVazia()], produtosIds: [] }
    );

  const salvar = async (arquivar?: boolean) => {
    if (!editando) return;
    setOcupado(true);
    setErro('');
    setOk('');
    try {
      const corpo = {
        nome: editando.nome,
        descricao: editando.descricao,
        dias_uteis: editando.dias_uteis,
        arquivado: arquivar ?? editando.arquivado,
        produtos: editando.produtosIds,
        etapas: editando.etapas.map(({ _k, ...e }) => e),
      };
      const m = editando.id ? await chamar<Modelo>(`/api/processos/modelos/${editando.id}`, { method: 'PUT', body: corpo }) : await chamar<Modelo>('/api/processos/modelos', { method: 'POST', body: corpo });
      await carregar();
      if (arquivar) setEditando(null);
      else {
        abrir(m);
        setOk(editando.id ? `Salvo (versão ${m.versao}). Processos já abertos continuam como estão.` : 'Modelo criado.');
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setOcupado(false);
    }
  };

  if (!modelos) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  if (editando) {
    const set = (patch: Partial<typeof editando>) => setEditando({ ...editando, ...patch });
    const setEtapa = (i: number, patch: Partial<EtapaDeModelo>) => set({ etapas: editando.etapas.map((e, k) => (k === i ? { ...e, ...patch } : e)) });
    const mover = (i: number, d: number) => {
      const l = [...editando.etapas];
      if (i + d < 0 || i + d >= l.length) return;
      [l[i], l[i + d]] = [l[i + d], l[i]];
      if (l[0]) l[0] = { ...l[0], paralela: false };
      set({ etapas: l });
    };
    const total = editando.etapas.reduce((s, e, i) => (e.paralela && i > 0 ? s : s + Number(e.duracao_dias || 0)), 0);
    return (
      <div className="prc-corpo">
        <section className="cab-bloco prc-editor">
          <div className="cab-cabeca">
            <h3>{editando.id ? `Modelo: ${editando.nome}` : 'Novo modelo'}</h3>
            <button type="button" className="btn" onClick={() => setEditando(null)}>Voltar</button>
          </div>
          {editando.versaoAntiga ? <p className="pp-alerta"><AlertTriangle size={14} /> {editando.versaoAntiga} processo(s) aberto(s) usam uma versão antiga deste modelo. Mudar aqui não mexe neles.</p> : null}
          <div className="pn-grade">
            <label className="pn-campo pn-largo"><span>Nome (do jeito que a sua empresa chama)</span><input className="input" value={editando.nome || ''} onChange={(e) => set({ nome: e.target.value })} placeholder="Ex.: Projeto de site, Tratamento ortodôntico, Obra de reforma" /></label>
            <label className="pn-campo pn-largo"><span>Descrição</span><input className="input" value={editando.descricao || ''} onChange={(e) => set({ descricao: e.target.value })} /></label>
            <label className="pp-check pn-largo"><input type="checkbox" checked={editando.dias_uteis !== false} onChange={(e) => set({ dias_uteis: e.target.checked })} /> Prazos em dias úteis (pula fim de semana e feriado nacional)</label>
          </div>

          <ol className="prc-etapas">
            {editando.etapas.map((e, i) => (
              <li key={e._k}>
                <span className="prc-n mono">{i + 1}</span>
                <input className="input" aria-label="Nome da etapa" value={e.nome} placeholder="Nome da etapa" onChange={(ev) => setEtapa(i, { nome: ev.target.value })} />
                <label className="prc-dias"><input className="input" type="number" min={0} max={3650} aria-label="Dias" value={e.duracao_dias} onChange={(ev) => setEtapa(i, { duracao_dias: Number(ev.target.value) })} /> dias</label>
                {i > 0 ? <label className="pp-check"><input type="checkbox" checked={Boolean(e.paralela)} onChange={(ev) => setEtapa(i, { paralela: ev.target.checked })} /> junto com a anterior</label> : <span aria-hidden />}
                <input
                  className="input prc-ent"
                  aria-label="Entregáveis"
                  placeholder="Entregáveis (separe por vírgula)"
                  defaultValue={e.entregaveis.map((x) => x.nome).join(', ')}
                  onBlur={(ev) => setEtapa(i, { entregaveis: ev.target.value.split(',').map((x) => x.trim()).filter(Boolean).map((nome) => ({ nome, obrigatorio: true })) })}
                />
                <span className="prc-botoes">
                  <button type="button" className="btn pp-icone" aria-label="Subir" onClick={() => mover(i, -1)}><ArrowUp size={14} /></button>
                  <button type="button" className="btn pp-icone" aria-label="Descer" onClick={() => mover(i, 1)}><ArrowDown size={14} /></button>
                  <button type="button" className="btn pp-icone" aria-label="Tirar etapa" onClick={() => set({ etapas: editando.etapas.filter((_, k) => k !== i) })}><Trash2 size={14} /></button>
                </span>
              </li>
            ))}
          </ol>
          <div className="pn-acoes prc-acoes-etapas">
            <span className="prc-total">≈ {total} dia(s) {editando.dias_uteis !== false ? 'úteis' : 'corridos'} do começo ao fim</span>
            <button type="button" className="btn" onClick={() => set({ etapas: [...editando.etapas, etapaVazia()] })}><Plus size={14} /> Etapa</button>
          </div>

          {products.length > 0 && (
            <div className="prc-produtos">
              <small>Abrir este processo sozinho quando o contrato tiver:</small>
              <div>
                {products.map((p) => (
                  <label key={p.id} className="pp-check">
                    <input type="checkbox" checked={editando.produtosIds.includes(p.id)} onChange={(e) => set({ produtosIds: e.target.checked ? [...editando.produtosIds, p.id] : editando.produtosIds.filter((x) => x !== p.id) })} />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
          )}

          {editando.id ? <PosVendaDoModelo modeloId={editando.id} /> : <p className="ng-nota">Salve o modelo para configurar o pós-venda.</p>}
          {(erro || ok) && <p className={erro ? 'proposal-error' : 'pn-ok'} role={erro ? 'alert' : 'status'}>{erro || ok}</p>}
          <div className="pn-acoes">
            {editando.id && !editando.arquivado && <button type="button" className="btn btn-quieto" disabled={ocupado} onClick={() => salvar(true)}><Archive size={14} /> Arquivar</button>}
            {editando.arquivado && <button type="button" className="btn" disabled={ocupado} onClick={() => salvar(false)}>Desarquivar</button>}
            <button type="button" className="btn btn-acao" disabled={ocupado} onClick={() => salvar()}><Save size={14} /> Salvar modelo</button>
          </div>
        </section>
      </div>
    );
  }

  const ativos = modelos.filter((m) => !m.arquivado);
  const arquivados = modelos.filter((m) => m.arquivado);
  return (
    <div className="prc-corpo">
      <div className="prc-mod-topo">
        <span className="prc-mod-conta"><b className="num">{ativos.length}</b> modelo(s) · <b className="num">{ativos.reduce((t, m) => t + m.emUso, 0)}</b> processo(s) rodando</span>
        <div className="prc-botoes-topo">
          {!montando && <button type="button" className="btn" onClick={() => setMontando(true)}><Wand2 size={14} /> Montar com IA</button>}
          <button type="button" className="btn btn-acao" onClick={() => abrir()}><Plus size={14} /> Novo modelo</button>
        </div>
      </div>
      {montando && <MontarComIA onCriou={carregar} onFechar={() => setMontando(false)} />}
      {!ativos.length && <p className="cab-vazio">Nenhum modelo ainda. Crie o primeiro com as etapas do jeito que a sua empresa trabalha.</p>}
      <div className="prc-modelos">
        {ativos.map((m) => (
          <button type="button" key={m.id} className="prc-modelo" onClick={() => abrir(m)}>
            <span className="prc-mod-cab">
              <strong>{m.nome}</strong>
              <span className="k-pil">v{m.versao}</span>
            </span>
            <small>{m.etapas.length} etapas · ≈ {m.etapas.filter((e, i) => i === 0 || !e.paralela).reduce((t, e) => t + (Number(e.duracao_dias) || 0), 0)} {m.dias_uteis ? 'dias úteis' : 'dias corridos'}</small>
            <span className="prc-mod-barra" aria-hidden>
              {m.etapas.map((e, i) => <i key={i} style={{ flexGrow: Math.max(1, Number(e.duracao_dias) || 1) }} />)}
            </span>
            <span className="prc-mod-etapas">
              {m.etapas.map((e, i) => (
                <span key={i} className="prc-mod-etapa"><b className="num">{i + 1}</b>{e.nome}</span>
              ))}
            </span>
            <span className="prc-mod-pe">
              <span><b className="num">{m.emUso}</b> em uso</span>
              {m.produtos.length > 0 && <span className="prc-mod-prod">abre com {m.produtos.map((p) => p.name).join(', ')}</span>}
            </span>
          </button>
        ))}
      </div>
      {arquivados.length > 0 && (
        <p className="cab-vazio">Arquivados: {arquivados.map((m) => <button key={m.id} type="button" className="pp-link" onClick={() => abrir(m)}>{m.nome}</button>)}</p>
      )}
    </div>
  );
}
