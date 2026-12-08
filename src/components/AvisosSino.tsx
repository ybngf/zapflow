// O sino: avisos de atraso, risco, trava e clientes recebidos de outra unidade.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, ArrowUpRight, Bell, CheckCheck, Clock, Lock, MessageCircle } from 'lucide-react';
import { chamar } from '../lib/processos';

export type Aviso = { id: string; tipo: string; titulo: string; texto: string; clienteId: string | null; processoId: string | null; criadoEm: string; lido: boolean };

// Aonde cada aviso leva. Os de etapa (atraso, trava, falta, compra, parcela) abrem o processo;
// os do calendário, o Calendário e mural; horas extras, a Gestão; o resto, a ficha do cliente.
const DO_PROCESSO = new Set(['atraso', 'risco', 'trava', 'falta_material', 'compra_atrasada', 'compra_chegou', 'parcela_liberada', 'negociacao']);
export type DestinoAviso = { tipo: 'cliente' | 'processo'; id: string } | { tipo: 'equipe' | 'gestao' };
export function destinoDoAviso(a: Aviso): DestinoAviso | null {
  if (a.tipo.startsWith('equipe')) return { tipo: 'equipe' };
  if (a.tipo === 'horas_extras') return { tipo: 'gestao' };
  if (a.processoId && (DO_PROCESSO.has(a.tipo) || !a.clienteId)) return { tipo: 'processo', id: a.processoId };
  if (a.clienteId) return { tipo: 'cliente', id: a.clienteId };
  if (a.processoId) return { tipo: 'processo', id: a.processoId };
  return null;
}
const ROTULO_DESTINO = { cliente: 'Abrir cliente', processo: 'Abrir processo', equipe: 'Abrir calendário', gestao: 'Abrir na Gestão' } as const;

const ICONE: Record<string, React.ReactNode> = {
  atraso: <AlertTriangle size={15} />,
  risco: <Clock size={15} />,
  trava: <Lock size={15} />,
  transferencia: <ArrowRightLeft size={15} />,
};
const quando = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.round(min / 60)} h`;
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
};

export function AvisosSino({ onAbrir }: { onAbrir: (destino: DestinoAviso) => void }) {
  const [dados, setDados] = useState<{ avisos: Aviso[]; naoLidos: number }>({ avisos: [], naoLidos: 0 });
  const [aberto, setAberto] = useState(false);
  const [verWhats, setVerWhats] = useState(false);
  const [verEmail, setVerEmail] = useState(false);
  const [todosAgora, setTodosAgora] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);

  const carregar = useCallback(async () => {
    try {
      setDados(await chamar('/api/avisos'));
    } catch {
      /* sem acesso ou fora do ar: o sino só fica quieto */
    }
  }, []);
  useEffect(() => {
    void carregar();
    const t = window.setInterval(carregar, 60_000);
    return () => window.clearInterval(t);
  }, [carregar]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => !caixa.current?.contains(e.target as Node) && setAberto(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false);
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [aberto]);

  // Marca na hora (o número desce no clique) e confirma com o servidor; se falhar, volta como estava.
  const marcar = async (ids?: string[]) => {
    const antes = dados;
    if (!ids) {
      setTodosAgora(true);
      window.setTimeout(() => setTodosAgora(false), 600);
    }
    const vira = new Set(ids || antes.avisos.map((a) => a.id));
    const descontados = antes.avisos.filter((a) => !a.lido && vira.has(a.id)).length;
    setDados({ avisos: antes.avisos.map((a) => (vira.has(a.id) ? { ...a, lido: true } : a)), naoLidos: ids ? Math.max(0, antes.naoLidos - descontados) : 0 });
    try {
      setDados(await chamar('/api/avisos/lidos', { method: 'POST', body: ids ? { ids } : {} }));
    } catch {
      setDados(antes);
    }
  };
  const selo = useSelo(dados.naoLidos);

  return (
    <div className="sino" ref={caixa}>
      <button
        type="button"
        className="topbar-circle-btn sino-botao"
        aria-label={dados.naoLidos ? `Avisos: ${dados.naoLidos} novo(s)` : 'Avisos'}
        aria-expanded={aberto}
        title="Avisos"
        onClick={() => {
          setAberto((v) => !v);
          if (!aberto) void carregar();
        }}
      >
        <Bell size={16} />
        {selo.mostra && (
          <span key={selo.n} className={`sino-num${selo.saindo ? ' is-saindo' : ''}`} aria-hidden="true">
            {selo.n > 99 ? '99+' : selo.n}
          </span>
        )}
      </button>
      {aberto && (
        <div className="sino-caixa" role="dialog" aria-label="Avisos">
          <div className="sino-topo">
            <strong>Avisos</strong>
            <button type="button" className={`btn btn-quieto sino-mini${verWhats ? ' on' : ''}`} onClick={() => setVerWhats(!verWhats)} aria-expanded={verWhats}><MessageCircle size={14} /> No WhatsApp</button>
            <button type="button" className={`btn btn-quieto sino-mini${verEmail ? ' on' : ''}`} onClick={() => setVerEmail(!verEmail)} aria-expanded={verEmail}>Por e-mail</button>
            {dados.naoLidos > 0 && (
              <button type="button" className="btn btn-quieto sino-mini" onClick={() => marcar()}><CheckCheck size={14} /> Marcar todos como lidos</button>
            )}
          </div>
          {verWhats && <AvisoNoWhats />}
          {verEmail && <AvisoPorEmail />}
          {dados.avisos.length ? (
            <ul className={`sino-lista${todosAgora ? ' is-todos' : ''}`}>
              {dados.avisos.map((a, i) => {
                const destino = destinoDoAviso(a);
                return (
                  <li key={a.id} style={{ ['--i' as string]: Math.min(i, 10) }}>
                    <button
                      type="button"
                      className={`sino-item t-${a.tipo}${a.lido ? '' : ' novo'}${destino ? ' tem-destino' : ''}`}
                      title={destino ? ROTULO_DESTINO[destino.tipo] : 'Marcar como lido'}
                      onClick={() => {
                        if (!a.lido) void marcar([a.id]);
                        if (destino) {
                          onAbrir(destino);
                          setAberto(false);
                        }
                      }}
                    >
                      <span className="sino-icone">{ICONE[a.tipo] || <Bell size={15} />}</span>
                      <span className="sino-texto">
                        <strong>{a.titulo}</strong>
                        <small>{a.texto}</small>
                        {destino && (
                          <em className="sino-ir">
                            {ROTULO_DESTINO[destino.tipo]} <ArrowUpRight size={12} aria-hidden />
                          </em>
                        )}
                      </span>
                      <span className="sino-quando">{quando(a.criadoEm)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="sino-vazio">Nada por aqui. Quando uma etapa atrasar, travar ou um cliente chegar de outra unidade, aparece aqui.</p>
          )}
        </div>
      )}
    </div>
  );
}

/** O número do sino: dá um pulinho quando muda e sai devagar quando zera (em vez de sumir seco). */
function useSelo(naoLidos: number) {
  const [ultimo, setUltimo] = useState(naoLidos);
  const [saindo, setSaindo] = useState(false);
  useEffect(() => {
    if (naoLidos > 0) {
      setUltimo(naoLidos);
      setSaindo(false);
      return;
    }
    setSaindo(true);
    const t = window.setTimeout(() => setSaindo(false), 220);
    return () => window.clearTimeout(t);
  }, [naoLidos]);
  return { mostra: naoLidos > 0 || saindo, n: naoLidos > 0 ? naoLidos : ultimo, saindo: naoLidos === 0 && saindo };
}

type PrefWhats = { telefone: string; ativo: boolean; todos: boolean; podeTodos: boolean; ligadoNaEmpresa: boolean; envios: { status: string; motivo: string; em: string; titulo: string }[] };
const STATUS_ENVIO: Record<string, string> = { enviado: 'enviado', falhou: 'não foi', silencio: 'fora do horário', limite: 'limite da hora' };

/** Cada pessoa liga o aviso no próprio WhatsApp (sai pelo WhatsApp da unidade). */
function AvisoNoWhats() {
  const [p, setP] = useState<PrefWhats | null>(null);
  const [tel, setTel] = useState('');
  const [estado, setEstado] = useState('');
  useEffect(() => {
    chamar<PrefWhats>('/api/avisos/whatsapp').then((r) => (setP(r), setTel(r.telefone.replace(/^55/, ''))), () => setP(null));
  }, []);
  if (!p) return null;
  const salvar = async (mudar: Partial<PrefWhats>) => {
    setEstado('');
    try {
      const r = await chamar<PrefWhats>('/api/avisos/whatsapp', { method: 'PUT', body: { telefone: tel, ativo: p.ativo, todos: p.todos, ...mudar } });
      setP({ ...p, ...r });
      setEstado('Salvo.');
    } catch (e) {
      setEstado(e instanceof Error ? e.message : 'Não salvou.');
    }
  };
  return (
    <div className="sino-whats">
      {!p.ligadoNaEmpresa && <small className="sino-whats-off">O aviso no WhatsApp está desligado nos ajustes da empresa.</small>}
      <label className="pp-check"><input type="checkbox" checked={p.ativo} onChange={(e) => salvar({ ativo: e.target.checked })} /> Receber meus avisos no WhatsApp</label>
      <div className="sino-whats-linha">
        <input className="input" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="Seu WhatsApp com DDD" aria-label="Seu WhatsApp" />
        <button type="button" className="btn btn-quieto" onClick={() => salvar({})}>Salvar</button>
        {p.telefone && (
          <button
            type="button"
            className="btn btn-quieto"
            onClick={async () => {
              try {
                await chamar('/api/avisos/whatsapp/teste', { method: 'POST' });
                setEstado('Mandei um teste.');
              } catch (e) {
                setEstado(e instanceof Error ? e.message : 'Não enviou.');
              }
            }}
          >
            Testar
          </button>
        )}
      </div>
      {p.podeTodos && <label className="pp-check"><input type="checkbox" checked={p.todos} onChange={(e) => salvar({ todos: e.target.checked })} /> Todos os avisos da unidade (não só os meus)</label>}
      <small>Das 22h às 7h não mando: fica só aqui no sino.</small>
      {estado && <small role="status">{estado}</small>}
      {p.envios.length > 0 && (
        <small className="sino-whats-envios">Últimos: {p.envios.slice(0, 3).map((e) => `${e.titulo} (${STATUS_ENVIO[e.status] || e.status})`).join(' · ')}</small>
      )}
    </div>
  );
}

type PrefEmail = { email: string; ativo: boolean; propostas: boolean; todos: boolean; salvo: boolean; podeTodos: boolean; configurado: boolean; envios: { status: string; motivo: string; em: string; titulo: string }[] };

/** Cada pessoa liga os avisos e as cópias de propostas no próprio e-mail (sai por Conexões → E-mail). */
function AvisoPorEmail() {
  const [p, setP] = useState<PrefEmail | null>(null);
  const [email, setEmail] = useState('');
  const [estado, setEstado] = useState('');
  useEffect(() => {
    chamar<PrefEmail>('/api/avisos/email').then((r) => (setP(r), setEmail(r.email)), () => setP(null));
  }, []);
  if (!p) return null;
  const salvar = async (mudar: Partial<PrefEmail>) => {
    setEstado('');
    try {
      const r = await chamar<PrefEmail>('/api/avisos/email', { method: 'PUT', body: { email, ativo: p.ativo, propostas: p.propostas, todos: p.todos, ...mudar } });
      setP(r);
      setEstado('Salvo.');
    } catch (e) {
      setEstado(e instanceof Error ? e.message : 'Não salvou.');
    }
  };
  return (
    <div className="sino-whats">
      {!p.configurado && <small className="sino-whats-off">O envio de e-mail ainda não foi configurado em Conexões → E-mail.</small>}
      <label className="pp-check"><input type="checkbox" checked={p.ativo} onChange={(e) => salvar({ ativo: e.target.checked })} /> Receber meus avisos por e-mail</label>
      <label className="pp-check"><input type="checkbox" checked={p.propostas} onChange={(e) => salvar({ propostas: e.target.checked })} /> Receber cópia das propostas enviadas</label>
      {p.podeTodos && <label className="pp-check"><input type="checkbox" checked={p.todos} onChange={(e) => salvar({ todos: e.target.checked })} /> Todos os avisos da unidade (não só os meus)</label>}
      <div className="sino-whats-linha">
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Seu e-mail" aria-label="Seu e-mail" />
        <button type="button" className="btn btn-quieto" onClick={() => salvar({})}>Salvar</button>
        {p.salvo && (
          <button
            type="button"
            className="btn btn-quieto"
            onClick={async () => {
              try {
                await chamar('/api/avisos/email/teste', { method: 'POST' });
                setEstado('Mandei um teste.');
              } catch (e) {
                setEstado(e instanceof Error ? e.message : 'Não enviou.');
              }
            }}
          >
            Testar
          </button>
        )}
      </div>
      {estado && <small role="status">{estado}</small>}
      {p.envios.length > 0 && (
        <small className="sino-whats-envios">Últimos: {p.envios.slice(0, 3).map((e) => `${e.titulo} (${STATUS_ENVIO[e.status] || e.status})`).join(' · ')}</small>
      )}
    </div>
  );
}
