// Construtor (V2, Fase 2): a empresa monta o ZapFlow do jeito dela, sem programar.
// Calendário (dias de trabalho, feriados da cidade, recessos) · Campos próprios · Automações "quando → então".
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
const RegrasCanvas = lazy(() => import('./RegrasCanvas').then((m) => ({ default: m.RegrasCanvas })));
import { Archive, ArchiveRestore, Building2, CalendarDays, Check, ChevronDown, ChevronUp, History, Pencil, Play, Plus, SlidersHorizontal, Store, Trash2, Workflow, X, Zap } from 'lucide-react';
import { chamar, dataBr, type Modelo, type Pessoa } from '../lib/processos';
import type { Campo } from './CamposProprios';

type Aba = 'calendario' | 'campos' | 'regras';

export function Construtor({ onToast }: { onToast?: (m: string) => void }) {
  const [aba, setAba] = useState<Aba>('regras');
  return (
    <div className="rdt ctr">
      <div className="cab-cabeca">
        <p className="prc-explica">
          Monte o ZapFlow do jeito da sua empresa: <strong>automações</strong> que agem sozinhas, <strong>campos</strong> com o que vocês precisam anotar e o <strong>calendário</strong> que os prazos respeitam.
        </p>
        <div className="segmentado" role="tablist" aria-label="Construtor">
          <button type="button" role="tab" aria-selected={aba === 'regras'} className={aba === 'regras' ? 'active' : ''} onClick={() => setAba('regras')}><Zap size={14} /> Automações</button>
          <button type="button" role="tab" aria-selected={aba === 'campos'} className={aba === 'campos' ? 'active' : ''} onClick={() => setAba('campos')}><SlidersHorizontal size={14} /> Campos</button>
          <button type="button" role="tab" aria-selected={aba === 'calendario'} className={aba === 'calendario' ? 'active' : ''} onClick={() => setAba('calendario')}><CalendarDays size={14} /> Calendário</button>
        </div>
      </div>
      {aba === 'calendario' && <Calendario onToast={onToast} />}
      {aba === 'campos' && <Campos onToast={onToast} />}
      {aba === 'regras' && <Regras onToast={onToast} />}
    </div>
  );
}

// Só a primeira letra: "WhatsApp" continua WhatsApp no meio da frase.
const mi = (t?: string) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : '');
const msg = (e: unknown, p = 'Não foi possível salvar.') => (e instanceof Error ? e.message : p);

// ── Calendário ─────────────────────────────────────────────────────────
type Folga = { de: string; ate: string; nome: string; origem?: 'nacional' | 'empresa' | 'unidade' };
type Cal = { empresa: { semana: number[]; nacionais: boolean; folgas: Folga[] }; unidade: { folgas: Folga[] }; proximas: Folga[]; podeEmpresa: boolean; dias: string[]; processosRecalculados?: number };
const ORIGEM_FOLGA = { nacional: 'Nacional', empresa: 'Empresa', unidade: 'Esta unidade' };
const periodo = (f: Folga) => (f.ate && f.ate !== f.de ? `${dataBr(f.de)} a ${dataBr(f.ate)}` : dataBr(f.de));

function Calendario({ onToast }: { onToast?: (m: string) => void }) {
  const [c, setC] = useState<Cal | null>(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    chamar<Cal>('/api/calendario').then(setC, (e) => setErro(msg(e, 'Falha ao carregar.')));
  }, []);
  if (!c) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  const salvar = async (url: string, body: unknown) => {
    setErro('');
    try {
      const r = await chamar<Cal>(url, { method: 'PUT', body });
      setC(r);
      onToast?.(r.processosRecalculados ? `Calendário salvo. ${r.processosRecalculados} processo(s) recalculado(s).` : 'Calendário salvo.');
    } catch (e) {
      setErro(msg(e));
    }
  };
  const empresa = (mudar: Partial<Cal['empresa']>) => salvar('/api/calendario/empresa', { ...c.empresa, ...mudar });
  const unidade = (folgas: Folga[]) => salvar('/api/calendario/unidade', { folgas });

  return (
    <>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      <section className="cab-bloco">
        <h3><Building2 size={15} /> Semana de trabalho da empresa</h3>
        <p className="cmp-ajuda">Os prazos em dias úteis só contam estes dias. Mudou aqui: as previsões dos processos abertos andam; o planejado nunca muda.</p>
        <div className="ctr-semana" role="group" aria-label="Dias de trabalho">
          {c.dias.map((d, i) => {
            const on = c.empresa.semana.includes(i);
            return (
              <button key={d} type="button" className={`ctr-dia${on ? ' on' : ''}`} aria-pressed={on} disabled={!c.podeEmpresa} onClick={() => empresa({ semana: on ? c.empresa.semana.filter((x) => x !== i) : [...c.empresa.semana, i] })}>
                {d.slice(0, 3)}
              </button>
            );
          })}
        </div>
        <label className="pp-check">
          <input type="checkbox" disabled={!c.podeEmpresa} checked={c.empresa.nacionais} onChange={(e) => empresa({ nacionais: e.target.checked })} />
          Para nos feriados nacionais
        </label>
        {!c.podeEmpresa && <small className="cmp-ajuda">Só o dono ou o gestor da empresa muda a semana e os recessos da empresa.</small>}
      </section>
      <div className="ctr-duas">
        <ListaDeFolgas titulo="Recessos da empresa" icone={<Building2 size={15} />} dica="Ex.: Férias coletivas, Recesso de fim de ano. Vale em todas as unidades." folgas={c.empresa.folgas} pode={c.podeEmpresa} onSalvar={(folgas) => empresa({ folgas })} />
        <ListaDeFolgas titulo="Feriados desta unidade" icone={<Store size={15} />} dica="Ex.: Aniversário da cidade, feriado estadual." folgas={c.unidade.folgas} pode onSalvar={unidade} />
      </div>
      <section className="cab-bloco">
        <h3><CalendarDays size={15} /> Próximas folgas</h3>
        {c.proximas.length ? (
          <ul className="ctr-proximas">
            {c.proximas.map((f, i) => (
              <li key={i}><strong>{periodo(f)}</strong><span>{f.nome}</span><small className={`ctr-origem ${f.origem}`}>{ORIGEM_FOLGA[f.origem || 'unidade']}</small></li>
            ))}
          </ul>
        ) : (
          <p className="cab-vazio">Nenhuma folga pela frente.</p>
        )}
      </section>
    </>
  );
}

function ListaDeFolgas({ titulo, icone, dica, folgas, pode, onSalvar }: { titulo: string; icone: React.ReactNode; dica: string; folgas: Folga[]; pode: boolean; onSalvar: (f: Folga[]) => void }) {
  const [nova, setNova] = useState<Folga | null>(null);
  return (
    <section className="cab-bloco">
      <h3>{icone} {titulo}</h3>
      {folgas.length ? (
        <ul className="ctr-folgas">
          {folgas.map((f, i) => (
            <li key={`${f.de}-${i}`}>
              <span><strong>{periodo(f)}</strong> {f.nome}</span>
              {pode && <button type="button" className="btn btn-quieto rdt-mini" aria-label={`Tirar ${f.nome}`} onClick={() => onSalvar(folgas.filter((_, j) => j !== i))}><X size={13} /></button>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="cab-vazio">Nenhuma ainda.</p>
      )}
      {pode && !nova && <button type="button" className="btn rdt-mini ctr-add" onClick={() => setNova({ de: '', ate: '', nome: '' })}><Plus size={13} /> Adicionar</button>}
      {nova && (
        <form
          className="ctr-folga-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSalvar([...folgas, { ...nova, ate: nova.ate || nova.de }].sort((a, b) => a.de.localeCompare(b.de)));
            setNova(null);
          }}
        >
          <label className="pn-campo ctr-largo"><span>Nome</span><input className="input" required autoFocus value={nova.nome} placeholder={dica} onChange={(e) => setNova({ ...nova, nome: e.target.value })} /></label>
          <label className="pn-campo"><span>De</span><input className="input" type="date" required value={nova.de} onChange={(e) => setNova({ ...nova, de: e.target.value })} /></label>
          <label className="pn-campo"><span>Até <small>(opcional)</small></span><input className="input" type="date" min={nova.de} value={nova.ate} onChange={(e) => setNova({ ...nova, ate: e.target.value })} /></label>
          <div className="pp-nova-botoes">
            <button type="button" className="btn" onClick={() => setNova(null)}>Cancelar</button>
            <button type="submit" className="btn btn-acao">Salvar</button>
          </div>
        </form>
      )}
    </section>
  );
}

// ── Campos ─────────────────────────────────────────────────────────────
type CamposResp = { campos: Campo[]; tipos: Record<string, string>; entidades: Record<string, string> };

function Campos({ onToast }: { onToast?: (m: string) => void }) {
  const [r, setR] = useState<CamposResp | null>(null);
  const [erro, setErro] = useState('');
  const [opcoes, setOpcoes] = useState<{ id: string; texto: string } | null>(null);
  const [novo, setNovo] = useState<{ entidade: string; nome: string; tipo: string; opcoes: string; ajuda: string; obrigatorio: boolean } | null>(null);
  const carregar = useCallback(() => chamar<CamposResp>('/api/construtor/campos').then(setR, (e) => setErro(msg(e, 'Falha ao carregar.'))), []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  if (!r) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  const agir = async (fn: () => Promise<unknown>, ok: string) => {
    setErro('');
    try {
      await fn();
      await carregar();
      onToast?.(ok);
      return true;
    } catch (e) {
      setErro(msg(e));
      return false;
    }
  };
  const editar = (c: Campo, body: Record<string, unknown>, ok: string) => agir(() => chamar(`/api/construtor/campos/${c.id}`, { method: 'PUT', body }), ok);
  const mover = (ent: string, lista: Campo[], i: number, d: number) => {
    const ids = lista.map((c) => c.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    void agir(() => chamar('/api/construtor/campos-ordem', { method: 'POST', body: { entidade: ent, ordem: ids } }), 'Ordem salva.');
  };

  return (
    <>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {Object.entries(r.entidades).map(([ent, nomeEnt]) => {
        const ativos = r.campos.filter((c) => c.entidade === ent && !c.arquivado);
        const arquivados = r.campos.filter((c) => c.entidade === ent && c.arquivado);
        return (
          <section key={ent} className="cab-bloco">
            <div className="cab-cabeca">
              <h3>No {nomeEnt.toLowerCase()}</h3>
              <button type="button" className="btn rdt-mini" onClick={() => setNovo({ entidade: ent, nome: '', tipo: 'texto', opcoes: '', ajuda: '', obrigatorio: false })}><Plus size={13} /> Campo</button>
            </div>
            {novo?.entidade === ent && (
              <form
                className="ctr-campo-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const body = { ...novo, opcoes: novo.opcoes.split(',').map((o) => o.trim()).filter(Boolean) };
                  if (await agir(() => chamar('/api/construtor/campos', { method: 'POST', body }), `Campo "${novo.nome}" criado.`)) setNovo(null);
                }}
              >
                <label className="pn-campo"><span>Nome</span><input className="input" required autoFocus value={novo.nome} placeholder={ent === 'cliente' ? 'Ex.: Plano, Quem aprova' : ent === 'processo' ? 'Ex.: Metragem, Endereço da obra' : 'Ex.: Índice de reajuste'} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} /></label>
                <label className="pn-campo"><span>Tipo</span>
                  <select className="input" value={novo.tipo} onChange={(e) => setNovo({ ...novo, tipo: e.target.value })}>
                    {Object.entries(r.tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                {novo.tipo === 'lista' && <label className="pn-campo ctr-largo"><span>Opções <small>(separe por vírgula)</small></span><input className="input" required value={novo.opcoes} placeholder="Básico, Premium, Ouro" onChange={(e) => setNovo({ ...novo, opcoes: e.target.value })} /></label>}
                <label className="pn-campo ctr-largo"><span>Ajuda <small>(opcional, aparece embaixo do campo)</small></span><input className="input" value={novo.ajuda} onChange={(e) => setNovo({ ...novo, ajuda: e.target.value })} /></label>
                <label className="pp-check"><input type="checkbox" checked={novo.obrigatorio} onChange={(e) => setNovo({ ...novo, obrigatorio: e.target.checked })} /> Obrigatório (avisa quando estiver vazio)</label>
                <div className="pp-nova-botoes">
                  <button type="button" className="btn" onClick={() => setNovo(null)}>Cancelar</button>
                  <button type="submit" className="btn btn-acao">Criar campo</button>
                </div>
              </form>
            )}
            {ativos.length ? (
              <ul className="rdt-lista">
                {ativos.map((c, i) => (
                  <li key={c.id}>
                    <div className="rdt-texto">
                      <strong>{c.nome}{c.obrigatorio && <span className="cmp-obr"> *</span>}</strong>
                      {opcoes?.id === c.id ? (
                        <form
                          className="ctr-opcoes"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            if (await editar(c, { opcoes: opcoes.texto.split(',').map((o) => o.trim()).filter(Boolean) }, 'Opções salvas.')) setOpcoes(null);
                          }}
                        >
                          <input className="input" autoFocus aria-label="Opções, separadas por vírgula" value={opcoes.texto} onChange={(e) => setOpcoes({ ...opcoes, texto: e.target.value })} />
                          <button type="submit" className="btn btn-acao rdt-mini">Salvar</button>
                          <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setOpcoes(null)}>Cancelar</button>
                        </form>
                      ) : (
                        <small>{r.tipos[c.tipo]}{c.tipo === 'lista' ? `: ${c.opcoes.join(', ')}` : ''}{c.ajuda ? ` · ${c.ajuda}` : ''}</small>
                      )}
                    </div>
                    <div className="rdt-controle">
                      <label className="pp-check"><input type="checkbox" checked={c.obrigatorio} onChange={(e) => editar(c, { obrigatorio: e.target.checked }, e.target.checked ? 'Agora é obrigatório.' : 'Deixou de ser obrigatório.')} /> obrigatório</label>
                      {c.tipo === 'lista' && opcoes?.id !== c.id && (
                        <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setOpcoes({ id: c.id, texto: c.opcoes.join(', ') })}><Pencil size={13} /> opções</button>
                      )}
                      <button type="button" className="btn btn-quieto rdt-mini" disabled={i === 0} aria-label="Subir" onClick={() => mover(ent, ativos, i, -1)}><ChevronUp size={13} /></button>
                      <button type="button" className="btn btn-quieto rdt-mini" disabled={i === ativos.length - 1} aria-label="Descer" onClick={() => mover(ent, ativos, i, 1)}><ChevronDown size={13} /></button>
                      <button type="button" className="btn btn-quieto rdt-mini" title="Arquivar: sai do formulário; o que já foi preenchido fica no histórico" onClick={() => editar(c, { arquivado: true }, `"${c.nome}" arquivado.`)}><Archive size={13} /> arquivar</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="cab-vazio">Nenhum campo ainda.</p>
            )}
            {arquivados.length > 0 && (
              <p className="cmp-ajuda">
                Arquivados:{' '}
                {arquivados.map((c) => (
                  <button key={c.id} type="button" className="pp-link" title="Voltar a usar" onClick={() => editar(c, { arquivado: false }, `"${c.nome}" voltou.`)}><ArchiveRestore size={12} /> {c.nome}</button>
                ))}
              </p>
            )}
          </section>
        );
      })}
    </>
  );
}

// ── Regras ─────────────────────────────────────────────────────────────
type Gatilho = { tipo: string; modelo_id?: string; etapa?: string; trava?: string; campo_id?: string; valor?: string; dias?: number };
type Acao = { tipo: string; para?: string; texto?: string; etapa?: string; modelo_id?: string };
type Regra = { id: string; nome: string; ativa: boolean; gatilho: Gatilho; acoes: Acao[]; execucoes: number; ultimaEm: string | null };
type RegrasResp = {
  regras: Regra[];
  gatilhos: Record<string, { nome: string; params: string[]; tempo: boolean }>;
  acoes: Record<string, { nome: string; params: string[] }>;
  variaveis: string[];
  funil: { id: string; nome: string }[];
};
type Execucao = { id: string; resumo: string; em: string; resultado: { acao: string; ok: boolean; detalhe: string }[] };
const TRAVAS_GATILHO: Record<string, string> = { cliente: 'Esperando o cliente', fornecedor: 'Esperando fornecedor', interno: 'Problema interno', outro: 'Outro' };
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const MODELOS_PRONTOS: { nome: string; gatilho: Gatilho; acoes: Acao[] }[] = [
  { nome: 'Avisar o cliente quando uma etapa terminar', gatilho: { tipo: 'etapa.concluida' }, acoes: [{ tipo: 'mensagem', texto: 'Oi {primeiro_nome}! A etapa "{etapa}" do seu {processo} ficou pronta. Qualquer dúvida, é só chamar.' }] },
  { nome: 'Lembrar o responsável 2 dias antes do prazo', gatilho: { tipo: 'prazo.chegando', dias: 2 }, acoes: [{ tipo: 'avisar', para: 'responsavel', texto: '"{etapa}" de {cliente} vence em {data}.' }] },
  { nome: 'Cobrar com jeito parcela vencida há 3 dias', gatilho: { tipo: 'parcela.vencida', dias: 3 }, acoes: [{ tipo: 'avisar', para: 'gestores', texto: '{cliente} está com {valor} em aberto desde {data}.' }, { tipo: 'atividade', texto: 'Ligar para {primeiro_nome} sobre a parcela de {data}' }] },
  { nome: 'Reativar cliente sumido há 90 dias', gatilho: { tipo: 'cliente.sem_comprar', dias: 90 }, acoes: [{ tipo: 'atividade', texto: 'Chamar {primeiro_nome}: sem comprar desde {data}' }] },
];

function Regras({ onToast }: { onToast?: (m: string) => void }) {
  const [r, setR] = useState<RegrasResp | null>(null);
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [campos, setCampos] = useState<Campo[]>([]);
  const [erro, setErro] = useState('');
  const [editando, setEditando] = useState<Partial<Regra> | null>(null);
  const [historico, setHistorico] = useState<{ regra: Regra; itens: Execucao[] } | null>(null);
  const [apagar, setApagar] = useState<string | null>(null);
  const [desenho, setDesenho] = useState(false);

  const carregar = useCallback(() => chamar<RegrasResp>('/api/construtor/regras').then(setR, (e) => setErro(msg(e, 'Falha ao carregar.'))), []);
  useEffect(() => {
    void carregar();
    chamar<{ modelos: Modelo[] }>('/api/processos/modelos').then((x) => setModelos(x.modelos), () => {});
    chamar<{ pessoas: Pessoa[] }>('/api/processos/equipe').then((x) => setPessoas(x.pessoas), () => {});
    chamar<{ campos: Campo[] }>('/api/construtor/campos').then((x) => setCampos(x.campos.filter((c) => !c.arquivado)), () => {});
  }, [carregar]);
  if (!r) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;

  const agir = async (fn: () => Promise<unknown>, ok: string) => {
    setErro('');
    try {
      await fn();
      await carregar();
      onToast?.(ok);
      return true;
    } catch (e) {
      setErro(msg(e));
      return false;
    }
  };
  const salvar = (x: Partial<Regra>) => agir(() => chamar(x.id ? `/api/construtor/regras/${x.id}` : '/api/construtor/regras', { method: x.id ? 'PUT' : 'POST', body: x }), x.id ? 'Automação salva.' : 'Automação criada.');
  const descrever = (g: Gatilho) => {
    const def = r.gatilhos[g.tipo];
    const partes = [def?.nome || g.tipo];
    if (g.modelo_id) partes.push(`em “${modelos.find((m) => m.id === g.modelo_id)?.nome || 'modelo'}”`);
    if (g.etapa) partes.push(`(etapa com “${g.etapa}”)`);
    if (g.trava) partes.push(`por ${TRAVAS_GATILHO[g.trava]?.toLowerCase()}`);
    if (g.campo_id) partes.push(`: ${campos.find((c) => c.id === g.campo_id)?.nome || 'campo'}${g.valor ? ` = ${g.valor === 'sim' ? 'Sim' : g.valor === 'nao' ? 'Não' : g.valor}` : ''}`);
    if (g.dias !== undefined) partes.push(g.tipo === 'prazo.chegando' ? `(${g.dias} dia(s) antes)` : `(${g.dias} dias)`);
    return partes.join(' ');
  };

  return (
    <>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {editando ? (
        <EditorDeRegra r={r} regra={editando} modelos={modelos} pessoas={pessoas} campos={campos} onCancelar={() => setEditando(null)} onSalvar={async (x) => (await salvar(x)) && setEditando(null)} />
      ) : (
        <>
          <div className="cab-cabeca">
            <span className="cmp-ajuda">Cada automação roda uma vez por acontecimento. Uma automação não dispara outra. As de tempo rodam a cada 30 minutos.</span>
            <div className="pp-acoes-topo">
              {r.regras.length > 0 && <button type="button" className={`btn${desenho ? ' btn-acao' : ''}`} aria-pressed={desenho} onClick={() => setDesenho(!desenho)}><Workflow size={14} /> {desenho ? 'Ver em lista' : 'Ver como desenho'}</button>}
              <button type="button" className="btn" onClick={() => agir(() => chamar('/api/construtor/regras-rodar', { method: 'POST', body: {} }), 'Automações de tempo conferidas agora.')}><Play size={14} /> Rodar agora</button>
              <button type="button" className="btn btn-acao" onClick={() => setEditando({ nome: '', ativa: true, gatilho: { tipo: 'etapa.concluida' }, acoes: [{ tipo: 'avisar', para: 'responsavel', texto: '' }] })}><Plus size={14} /> Nova automação</button>
            </div>
          </div>
          {r.regras.length && desenho ? (
            <Suspense fallback={<p className="cab-vazio">Desenhando…</p>}>
              <RegrasCanvas
                regras={r.regras}
                nomeGatilho={descrever}
                nomeAcao={(a) => `${mi(r.acoes[a.tipo]?.nome)}${a.tipo === 'processo' ? `: ${modelos.find((m) => m.id === a.modelo_id)?.nome || 'modelo'}` : a.tipo === 'avisar' ? ` (${a.para === 'responsavel' ? 'responsável' : pessoas.find((p) => p.id === a.para)?.nome || a.para})` : a.texto ? `: ${a.texto.slice(0, 40)}${a.texto.length > 40 ? '…' : ''}` : a.etapa ? `: ${a.etapa}` : ''}`}
                nomeModelo={(id) => modelos.find((m) => m.id === id)?.nome || 'modelo'}
                onAbrir={(id) => setEditando(r.regras.find((x) => x.id === id) || null)}
                escuro={document.documentElement.dataset.theme === 'dark' || document.body.classList.contains('dark')}
              />
            </Suspense>
          ) : r.regras.length ? (
            <ul className="ctr-regras">
              {r.regras.map((x) => (
                <li key={x.id} className={x.ativa ? '' : 'desligada'}>
                  <div className="ctr-regra-texto">
                    <strong>{x.nome}</strong>
                    <span><b>Quando</b> {mi(descrever(x.gatilho))}</span>
                    <span><b>Então</b> {x.acoes.map((a) => mi(r.acoes[a.tipo]?.nome)).join(' · ')}</span>
                    <small>{x.execucoes ? `Rodou ${x.execucoes} vez(es) · última ${quando(x.ultimaEm!)}` : 'Ainda não rodou'}</small>
                  </div>
                  <div className="rdt-controle">
                    <label className="pp-check"><input type="checkbox" checked={x.ativa} onChange={(e) => salvar({ ...x, ativa: e.target.checked })} /> {x.ativa ? 'Ligada' : 'Desligada'}</label>
                    <button type="button" className="btn btn-quieto rdt-mini" onClick={async () => setHistorico({ regra: x, itens: (await chamar<{ execucoes: Execucao[] }>(`/api/construtor/regras/${x.id}/execucoes`)).execucoes })}><History size={13} /> o que fez</button>
                    <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setEditando(x)}><Pencil size={13} /> editar</button>
                    {apagar === x.id ? (
                      <>
                        <button type="button" className="btn rdt-mini ctr-perigo" onClick={() => agir(() => chamar(`/api/construtor/regras/${x.id}`, { method: 'DELETE' }), 'Automação apagada.').then(() => setApagar(null))}><Check size={13} /> apagar mesmo</button>
                        <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setApagar(null)}>não</button>
                      </>
                    ) : (
                      <button type="button" className="btn btn-quieto rdt-mini" aria-label={`Apagar ${x.nome}`} onClick={() => setApagar(x.id)}><Trash2 size={13} /></button>
                    )}
                  </div>
                  {historico?.regra.id === x.id && (
                    <ol className="pp-historico ctr-execucoes">
                      {historico.itens.length ? historico.itens.map((ex) => (
                        <li key={ex.id}>
                          <strong>{ex.resumo}</strong>
                          {ex.resultado.map((rr, i) => <span key={i} className={rr.ok ? '' : 'ctr-falhou'}>{rr.ok ? '✓' : '✗'} {rr.detalhe}</span>)}
                          <small>{quando(ex.em)}</small>
                        </li>
                      )) : <li>Ainda não rodou.</li>}
                      <li><button type="button" className="pp-link" onClick={() => setHistorico(null)}>fechar</button></li>
                    </ol>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <section className="cab-bloco">
              <h3><Workflow size={15} /> Comece por uma destas</h3>
              <div className="prc-modelos">
                {MODELOS_PRONTOS.map((m) => (
                  <button key={m.nome} type="button" className="prc-modelo" onClick={() => setEditando({ nome: m.nome, ativa: true, gatilho: m.gatilho, acoes: m.acoes })}>
                    <strong>{m.nome}</strong>
                    <small>Quando: {mi(r.gatilhos[m.gatilho.tipo]?.nome)} · Então: {m.acoes.map((a) => mi(r.acoes[a.tipo]?.nome)).join(', ')}</small>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

function EditorDeRegra({ r, regra, modelos, pessoas, campos, onCancelar, onSalvar }: { r: RegrasResp; regra: Partial<Regra>; modelos: Modelo[]; pessoas: Pessoa[]; campos: Campo[]; onCancelar: () => void; onSalvar: (x: Partial<Regra>) => void }) {
  const [x, setX] = useState<Partial<Regra>>(regra);
  const g = x.gatilho || { tipo: 'etapa.concluida' };
  const def = r.gatilhos[g.tipo];
  const acoes = x.acoes || [];
  const setG = (m: Partial<Gatilho>) => setX({ ...x, gatilho: { ...g, ...m } });
  const setA = (i: number, m: Partial<Acao>) => setX({ ...x, acoes: acoes.map((a, j) => (j === i ? { ...a, ...m } : a)) });
  const campo = useMemo(() => campos.find((c) => c.id === g.campo_id), [campos, g.campo_id]);
  const modelosAtivos = modelos.filter((m) => !m.arquivado);

  return (
    <form
      className="cab-bloco ctr-editor"
      onSubmit={(e) => {
        e.preventDefault();
        onSalvar(x);
      }}
    >
      <label className="pn-campo"><span>Nome da automação</span><input className="input" required autoFocus value={x.nome || ''} placeholder="Ex.: Avisar o cliente quando o layout ficar pronto" onChange={(e) => setX({ ...x, nome: e.target.value })} /></label>

      <fieldset className="ctr-bloco quando">
        <legend>Quando</legend>
        <select className="input" value={g.tipo} onChange={(e) => setX({ ...x, gatilho: { tipo: e.target.value, ...(r.gatilhos[e.target.value]?.params.includes('dias') ? { dias: e.target.value === 'prazo.chegando' ? 2 : 30 } : {}) } })}>
          <optgroup label="Quando acontece">
            {Object.entries(r.gatilhos).filter(([, d]) => !d.tempo).map(([k, d]) => <option key={k} value={k}>{d.nome}</option>)}
          </optgroup>
          <optgroup label="Com o tempo">
            {Object.entries(r.gatilhos).filter(([, d]) => d.tempo).map(([k, d]) => <option key={k} value={k}>{d.nome}</option>)}
          </optgroup>
        </select>
        <div className="ctr-params">
          {def?.params.includes('modelo_id') && (
            <label className="pn-campo"><span>Só no modelo</span>
              <select className="input" value={g.modelo_id || ''} onChange={(e) => setG({ modelo_id: e.target.value || undefined })}>
                <option value="">Qualquer processo</option>
                {modelosAtivos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </label>
          )}
          {def?.params.includes('etapa') && <label className="pn-campo"><span>Só a etapa que tem no nome</span><input className="input" value={g.etapa || ''} placeholder="Ex.: Layout (vazio = qualquer)" onChange={(e) => setG({ etapa: e.target.value || undefined })} /></label>}
          {def?.params.includes('trava') && (
            <label className="pn-campo"><span>Travada por</span>
              <select className="input" value={g.trava || ''} onChange={(e) => setG({ trava: e.target.value || undefined })}>
                <option value="">Qualquer motivo</option>
                {Object.entries(TRAVAS_GATILHO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          {def?.params.includes('campo_id') && (
            <>
              <label className="pn-campo"><span>Campo</span>
                <select className="input" required value={g.campo_id || ''} onChange={(e) => setG({ campo_id: e.target.value, valor: undefined })}>
                  <option value="">Escolha…</option>
                  {campos.map((c) => <option key={c.id} value={c.id}>{c.nome} ({c.entidade})</option>)}
                </select>
              </label>
              <label className="pn-campo"><span>Ficou igual a</span>
                {campo?.tipo === 'lista' || campo?.tipo === 'sim_nao' ? (
                  <select className="input" value={g.valor || ''} onChange={(e) => setG({ valor: e.target.value || undefined })}>
                    <option value="">Qualquer mudança</option>
                    {(campo.tipo === 'lista' ? campo.opcoes.map((o) => [o, o]) : [['sim', 'Sim'], ['nao', 'Não']]).map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                  </select>
                ) : (
                  <input className="input" value={g.valor || ''} placeholder="Vazio = qualquer mudança" onChange={(e) => setG({ valor: e.target.value || undefined })} />
                )}
              </label>
            </>
          )}
          {def?.params.includes('dias') && (
            <label className="pn-campo ctr-dias"><span>{g.tipo === 'prazo.chegando' ? 'Quantos dias antes' : 'Há quantos dias'}</span><input className="input" type="number" min={0} max={3650} value={g.dias ?? 0} onChange={(e) => setG({ dias: Number(e.target.value) })} /></label>
          )}
        </div>
      </fieldset>

      <fieldset className="ctr-bloco entao">
        <legend>Então</legend>
        {acoes.map((a, i) => (
          <div key={i} className="ctr-acao">
            <div className="ctr-acao-topo">
              <span className="ctr-num">{i + 1}</span>
              <select className="input" value={a.tipo} onChange={(e) => setA(i, { tipo: e.target.value, ...(e.target.value === 'avisar' ? { para: 'responsavel' } : {}) })}>
                {Object.entries(r.acoes).map(([k, d]) => <option key={k} value={k}>{d.nome}</option>)}
              </select>
              <button type="button" className="btn btn-quieto rdt-mini" disabled={acoes.length === 1} aria-label="Tirar ação" onClick={() => setX({ ...x, acoes: acoes.filter((_, j) => j !== i) })}><X size={13} /></button>
            </div>
            {a.tipo === 'avisar' && (
              <label className="pn-campo"><span>Quem</span>
                <select className="input" value={a.para || 'responsavel'} onChange={(e) => setA(i, { para: e.target.value })}>
                  <option value="responsavel">O responsável pelo processo</option>
                  <option value="gestores">Os gestores (quem recebe avisos)</option>
                  {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              </label>
            )}
            {(a.tipo === 'avisar' || a.tipo === 'mensagem' || a.tipo === 'atividade') && (
              <label className="pn-campo"><span>{a.tipo === 'mensagem' ? 'Mensagem para o cliente' : a.tipo === 'atividade' ? 'Atividade' : 'Texto do aviso'}</span>
                {a.tipo === 'mensagem' ? (
                  <textarea className="input" required rows={3} value={a.texto || ''} onChange={(e) => setA(i, { texto: e.target.value })} />
                ) : (
                  <input className="input" required={a.tipo === 'atividade'} value={a.texto || ''} onChange={(e) => setA(i, { texto: e.target.value })} />
                )}
                {a.tipo === 'mensagem' && <small>Vai pelo WhatsApp da unidade. Se um atendente assumiu a conversa, não manda (fica registrado).</small>}
              </label>
            )}
            {a.tipo === 'funil' && (
              <label className="pn-campo"><span>Para a etapa</span>
                <select className="input" required value={a.etapa || ''} onChange={(e) => setA(i, { etapa: e.target.value })}>
                  <option value="">Escolha…</option>
                  {r.funil.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
                </select>
              </label>
            )}
            {a.tipo === 'processo' && (
              <label className="pn-campo"><span>Modelo do processo</span>
                <select className="input" required value={a.modelo_id || ''} onChange={(e) => setA(i, { modelo_id: e.target.value })}>
                  <option value="">Escolha…</option>
                  {modelosAtivos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
                </select>
              </label>
            )}
          </div>
        ))}
        {acoes.length < 5 && <button type="button" className="btn rdt-mini ctr-add" onClick={() => setX({ ...x, acoes: [...acoes, { tipo: 'atividade', texto: '' }] })}><Plus size={13} /> E também…</button>}
        <p className="cmp-ajuda">Dá para usar nos textos: {r.variaveis.map((v) => <code key={v}>{v}</code>)}</p>
      </fieldset>

      <div className="pp-nova-botoes">
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
        <button type="submit" className="btn btn-acao">{x.id ? 'Salvar' : 'Criar automação'}</button>
      </div>
    </form>
  );
}
