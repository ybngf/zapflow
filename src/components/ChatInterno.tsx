// Chat interno: a equipe da rede conversando dentro do ZapFlow, sem WhatsApp.
// Salas da unidade, da empresa, recados do dono, unidade com unidade,
// empresa com empresa e conversa direta entre duas pessoas.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, Building2, Lock, Megaphone, Plus, Search, SendHorizontal, Users, X } from 'lucide-react';

type Sala = {
  id: string;
  tipo: 'rede' | 'uni' | 'emp' | 'uu' | 'ee' | 'dm';
  titulo: string;
  sub: string;
  cor: string;
  podeEscrever: boolean;
  naoLidas: number;
  ultima: { autor: string; texto: string; em: string } | null;
};
type Mensagem = { id: string; autorId: string; autor: string; local: string; texto: string; em: string; meu: boolean; apagada?: boolean; podeApagar?: boolean };
type Contatos = {
  minhasUnidades: { id: string; nome: string; empresa: string }[];
  unidades: { id: string; nome: string; empresa: string; cor: string; cidade: string; uf: string }[];
  minhasEmpresas: { id: string; nome: string; cor: string }[];
  empresas: { id: string; nome: string; cor: string }[];
  pessoas: { id: string; nome: string; onde: string }[];
};

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const iniciais = (s: string) =>
  s
    .split(/\s+/)
    .filter((p) => p && p !== '↔')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function quando(iso: string) {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(Date.now() - 86400_000);
  if (d.toDateString() === hoje.toDateString()) return hora(iso);
  if (d.toDateString() === ontem.toDateString()) return 'ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}
function dia(iso: string) {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return 'Hoje';
  if (d.toDateString() === new Date(Date.now() - 86400_000).toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
}
// Cor estável por pessoa, para o nome em cima do balão.
const CORES = ['#0f766e', '#7c3aed', '#c2410c', '#1d4ed8', '#be185d', '#15803d', '#a16207', '#0369a1'];
const corDe = (id: string) => CORES[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % CORES.length];

async function pedir<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Não deu certo. Tente de novo.');
  return j as T;
}

/** Total de mensagens não lidas, para o número no menu. */
export function useChatNaoLidas(ativo = true, soDaUnidade = false) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    const ler = () =>
      fetch(`/api/rede/chat/nao-lidas${soDaUnidade ? '?escopo=unidade' : ''}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => vivo && j && setN(j.total || 0))
        .catch(() => {});
    ler();
    const t = setInterval(ler, 20000);
    const aoAtualizar = () => ler();
    window.addEventListener('zf-chat-lido', aoAtualizar);
    return () => {
      vivo = false;
      clearInterval(t);
      window.removeEventListener('zf-chat-lido', aoAtualizar);
    };
  }, [ativo, soDaUnidade]);
  return n;
}

function Avatar({ sala, tam = 42 }: { sala: Pick<Sala, 'tipo' | 'titulo' | 'cor'>; tam?: number }) {
  const ico = tam * 0.42;
  return (
    <span className={`chat-avatar is-${sala.tipo}`} style={{ width: tam, height: tam, ['--cor' as string]: sala.cor }} aria-hidden>
      {sala.tipo === 'rede' ? (
        <Megaphone size={ico} />
      ) : sala.tipo === 'emp' ? (
        <Building2 size={ico} />
      ) : sala.tipo === 'uni' ? (
        <Users size={ico} />
      ) : sala.tipo === 'uu' || sala.tipo === 'ee' ? (
        <ArrowLeftRight size={ico} />
      ) : (
        <b style={{ fontSize: tam * 0.34 }}>{iniciais(sala.titulo)}</b>
      )}
    </span>
  );
}

export function ChatInterno({ className = '', soDaUnidade = false }: { className?: string; soDaUnidade?: boolean }) {
  const q = soDaUnidade ? '?escopo=unidade' : '';
  const [salas, setSalas] = useState<Sala[] | null>(null);
  const [atual, setAtualCru] = useState<string>(() => sessionStorage.getItem(`zf-chat-sala${soDaUnidade ? '-u' : ''}`) || '');
  const [extra, setExtra] = useState<Sala | null>(null); // conversa nova, ainda sem mensagem
  const [msgs, setMsgs] = useState<Mensagem[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<'todas' | 'naolidas' | 'pessoas'>('todas');
  const [nova, setNova] = useState(false);
  const [texto, setTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const fimRef = useRef<HTMLDivElement>(null);
  const caixaRef = useRef<HTMLTextAreaElement>(null);
  const rolagemRef = useRef<HTMLDivElement>(null);
  const colado = useRef(true);

  const setAtual = (id: string) => {
    sessionStorage.setItem(`zf-chat-sala${soDaUnidade ? '-u' : ''}`, id);
    setAtualCru(id);
    setErro('');
  };

  // Quem trabalha comigo: para começar uma conversa direta sem abrir o "Nova conversa".
  const [equipe, setEquipe] = useState<Contatos['pessoas']>([]);
  const [verComo, setVerComo] = useState(false);
  useEffect(() => {
    pedir<Contatos>(`/api/rede/chat/contatos${q}`)
      .then((j) => setEquipe(j.pessoas || []))
      .catch(() => setEquipe([]));
  }, [q]);
  const conversarCom = async (pessoaId: string) => {
    setErro('');
    try {
      const j = await pedir<{ sala: Sala }>('/api/rede/chat/abrir', { method: 'POST', body: JSON.stringify({ tipo: 'pessoa', com: pessoaId }) });
      if (!salas?.some((x) => x.id === j.sala.id)) setExtra(j.sala);
      setAtual(j.sala.id);
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  const lerSalas = useCallback(() => {
    pedir<{ salas: Sala[]; verComo?: boolean }>(`/api/rede/chat/salas${q}`)
      .then((j) => {
        setSalas(j.salas);
        setVerComo(Boolean(j.verComo));
      })
      .catch(() => setSalas((s) => s || []));
  }, [q]);
  useEffect(() => {
    lerSalas();
    const t = setInterval(lerSalas, 8000);
    return () => clearInterval(t);
  }, [lerSalas]);

  // Sem sala escolhida (ou a guardada sumiu): abre a primeira.
  useEffect(() => {
    if (!salas?.length) return;
    if (!atual || (!salas.some((s) => s.id === atual) && extra?.id !== atual)) setAtual(salas[0].id);
  }, [salas, atual, extra]);

  const sala = salas?.find((s) => s.id === atual) || (extra?.id === atual ? extra : null);

  // Abriu a sala: carrega tudo; depois, a cada 3 s, só o que chegou.
  useEffect(() => {
    if (!atual) return;
    let vivo = true;
    let ultimo = '';
    setCarregando(true);
    setMsgs([]);
    colado.current = true;
    const url = `/api/rede/chat/salas/${encodeURIComponent(atual)}/mensagens`;
    pedir<{ mensagens: Mensagem[] }>(url)
      .then((j) => {
        if (!vivo) return;
        setMsgs(j.mensagens);
        ultimo = j.mensagens.at(-1)?.em || '';
        setSalas((ss) => ss?.map((s) => (s.id === atual ? { ...s, naoLidas: 0 } : s)) || ss);
        window.dispatchEvent(new Event('zf-chat-lido'));
      })
      .catch((e) => vivo && setErro((e as Error).message))
      .finally(() => vivo && setCarregando(false));
    const t = setInterval(() => {
      pedir<{ mensagens: Mensagem[] }>(`${url}${ultimo ? `?depois=${encodeURIComponent(ultimo)}` : ''}`)
        .then((j) => {
          if (!vivo || !j.mensagens.length) return;
          ultimo = j.mensagens.at(-1)!.em;
          setMsgs((m) => {
            // A própria mensagem já entrou ao enviar: não repete.
            const ids = new Set(m.map((x) => x.id));
            const novas = j.mensagens.filter((x) => !ids.has(x.id));
            return novas.length ? [...m, ...novas] : m;
          });
          window.dispatchEvent(new Event('zf-chat-lido'));
        })
        .catch(() => {});
    }, 3000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [atual]);

  // Desce para a última mensagem quando chega coisa nova (se a pessoa já estava lá embaixo).
  useLayoutEffect(() => {
    if (colado.current) fimRef.current?.scrollIntoView({ block: 'end' });
  }, [msgs]);

  const enviar = async () => {
    const t = texto.trim();
    if (!t || !sala || enviando) return;
    setEnviando(true);
    setErro('');
    try {
      const j = await pedir<{ mensagem: Mensagem }>(`/api/rede/chat/salas/${encodeURIComponent(sala.id)}/mensagens`, { method: 'POST', body: JSON.stringify({ texto: t }) });
      colado.current = true;
      setMsgs((m) => [...m, j.mensagem]);
      setTexto('');
      if (extra?.id === sala.id) setExtra(null);
      lerSalas();
      requestAnimationFrame(() => caixaRef.current?.focus());
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const apagar = async (m: Mensagem) => {
    if (!sala) return;
    setErro('');
    try {
      const j = await pedir<{ mensagem: Mensagem }>(`/api/rede/chat/salas/${encodeURIComponent(sala.id)}/mensagens/${m.id}/apagar`, { method: 'POST' });
      setMsgs((lista) => lista.map((x) => (x.id === m.id ? j.mensagem : x)));
      lerSalas();
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  // Caixa de texto cresce até 6 linhas.
  useLayoutEffect(() => {
    const el = caixaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [texto]);

  const lista = useMemo(() => {
    const todas = [...(salas || []), ...(extra && !salas?.some((s) => s.id === extra.id) ? [extra] : [])];
    return todas.filter(
      (s) =>
        (filtro === 'todas' || (filtro === 'naolidas' ? s.naoLidas > 0 : s.tipo === 'dm')) &&
        (!busca || semAcento(`${s.titulo} ${s.sub}`).includes(semAcento(busca)))
    );
  }, [salas, extra, filtro, busca]);
  const totalNaoLidas = (salas || []).reduce((n, s) => n + s.naoLidas, 0);
  const grupos = lista.filter((s) => s.tipo !== 'dm');
  const diretas = lista.filter((s) => s.tipo === 'dm');
  // Colegas sem conversa direta ainda (o id da conversa direta leva os dois ids).
  const semConversa = equipe.filter((p) => !(salas || []).some((s) => s.tipo === 'dm' && s.id.includes(p.id)) && (!busca || semAcento(p.nome).includes(semAcento(busca)))).slice(0, 6);
  const itemSala = (s: Sala) => (
    <li key={s.id}>
      <button type="button" className={`chat-sala ${s.id === atual ? 'is-on' : ''}`} aria-current={s.id === atual ? 'true' : undefined} onClick={() => setAtual(s.id)}>
        <Avatar sala={s} />
        <span className="chat-sala-meio">
          <span className="chat-sala-linha">
            <strong>{s.titulo}</strong>
            {s.ultima && <time className={s.naoLidas ? 'is-nova' : ''}>{quando(s.ultima.em)}</time>}
          </span>
          <span className="chat-sala-linha">
            <small>{s.ultima ? `${s.ultima.autor}: ${s.ultima.texto}` : s.sub}</small>
            {s.naoLidas > 0 && <em className="chat-bolinha num">{s.naoLidas > 99 ? '99+' : s.naoLidas}</em>}
          </span>
        </span>
      </button>
    </li>
  );

  return (
    <div className={`chat ${sala ? 'tem-sala' : ''} ${className}`}>
      <aside className="chat-lado" aria-label="Conversas internas">
        {nova ? (
          <NovaConversa
            escopo={q}
            onFechar={() => setNova(false)}
            onAbrir={(s) => {
              setNova(false);
              if (!salas?.some((x) => x.id === s.id)) setExtra(s);
              setAtual(s.id);
            }}
          />
        ) : (
          <>
            <header className="chat-lado-topo">
              <h2>Conversas</h2>
              <button type="button" className="chat-redondo is-escuro" onClick={() => setNova(true)} aria-label="Nova conversa" title="Nova conversa">
                <Plus size={17} />
              </button>
            </header>
            <label className="chat-busca">
              <Search size={15} aria-hidden />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar conversa" aria-label="Buscar conversa" />
            </label>
            <div className="chat-filtros" role="radiogroup" aria-label="Mostrar">
              {(
                [
                  ['todas', 'Todas'],
                  ['naolidas', totalNaoLidas ? `Não lidas · ${totalNaoLidas}` : 'Não lidas'],
                  ['pessoas', 'Pessoas'],
                ] as const
              ).map(([id, rot]) => (
                <button key={id} type="button" role="radio" aria-checked={filtro === id} className={filtro === id ? 'is-on' : ''} onClick={() => setFiltro(id)}>
                  {rot}
                </button>
              ))}
            </div>
            <ul className="chat-salas">
              {salas === null && <li className="chat-dica">Carregando…</li>}
              {salas !== null && lista.length === 0 && filtro === 'naolidas' && <li className="chat-dica">Tudo lido por aqui.</li>}
              {filtro !== 'pessoas' && grupos.length > 0 && (
                <li className="chat-grupo-titulo" aria-hidden>
                  Grupos da equipe
                </li>
              )}
              {filtro !== 'pessoas' && grupos.map(itemSala)}
              {salas !== null && filtro !== 'naolidas' && (
                <li className="chat-grupo-titulo" aria-hidden>
                  Suas conversas diretas
                </li>
              )}
              {diretas.map(itemSala)}
              {verComo && filtro !== 'naolidas' && (
                <li className="chat-dica">
                  <Lock size={13} aria-hidden /> As conversas diretas são particulares: no "ver como" elas não aparecem.
                </li>
              )}
              {!verComo && salas !== null && filtro !== 'naolidas' && diretas.length === 0 && semConversa.length === 0 && <li className="chat-dica">Nenhuma conversa direta ainda.</li>}
              {!verComo &&
                filtro !== 'naolidas' &&
                semConversa.map((p) => (
                  <li key={`p-${p.id}`}>
                    <button type="button" className="chat-sala is-comecar" onClick={() => conversarCom(p.id)} title={`Começar uma conversa com ${p.nome}`}>
                      <Avatar sala={{ tipo: 'dm', titulo: p.nome, cor: '' }} />
                      <span className="chat-sala-meio">
                        <span className="chat-sala-linha">
                          <strong>{p.nome}</strong>
                        </span>
                        <span className="chat-sala-linha">
                          <small>{p.onde} · começar conversa</small>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        )}
      </aside>

      <section className="chat-conversa" aria-label={sala ? `Conversa: ${sala.titulo}` : 'Conversa'}>
        {sala ? (
          <>
            <header className="chat-conversa-topo">
              <button type="button" className="chat-redondo chat-voltar" onClick={() => setAtualCru('')} aria-label="Voltar para as conversas">
                <ArrowLeft size={17} />
              </button>
              <Avatar sala={sala} tam={40} />
              <span>
                <strong>{sala.titulo}</strong>
                <small>{sala.sub}</small>
              </span>
              <span className="chat-cadeado" title="As mensagens ficam guardadas cifradas no servidor do ZapFlow e só quem participa da conversa lê. Nada passa pelo WhatsApp.">
                <Lock size={13} aria-hidden /> Só no ZapFlow
              </span>
            </header>

            <div
              className="chat-mensagens"
              ref={rolagemRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                colado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
            >
              {carregando && <p className="chat-aviso">Carregando…</p>}
              {!carregando && msgs.length === 0 && (
                <div className="chat-vazio">
                  <Avatar sala={sala} tam={64} />
                  <strong>{sala.titulo}</strong>
                  <p>{sala.tipo === 'rede' ? (sala.podeEscrever ? 'Escreva aqui e todo mundo da rede recebe.' : 'Quando o dono mandar um recado, ele aparece aqui.') : 'Ninguém escreveu ainda. Comece a conversa.'}</p>
                </div>
              )}
              {msgs.map((m, i) => {
                const ant = msgs[i - 1];
                const novoDia = !ant || new Date(ant.em).toDateString() !== new Date(m.em).toDateString();
                const junto = !novoDia && ant && ant.autorId === m.autorId && Date.parse(m.em) - Date.parse(ant.em) < 5 * 60000;
                return (
                  <React.Fragment key={m.id}>
                    {novoDia && (
                      <div className="chat-dia">
                        <span>{dia(m.em)}</span>
                      </div>
                    )}
                    <div className={`chat-msg ${m.meu ? 'is-minha' : ''} ${junto ? 'is-junto' : ''}${m.apagada ? ' is-apagada' : ''}`}>
                      <div className="chat-balao">
                        {!m.meu && !junto && sala.tipo !== 'dm' && (
                          <span className="chat-autor" style={{ color: corDe(m.autorId) }}>
                            {m.autor}
                            {m.local && <small> · {m.local}</small>}
                          </span>
                        )}
                        {m.apagada ? <p className="chat-apagada">mensagem apagada</p> : <p>{m.texto}</p>}
                        <time dateTime={m.em}>{hora(m.em)}</time>
                        {m.podeApagar && !m.apagada && (
                          <button type="button" className="chat-apagar" onClick={() => apagar(m)} title="Apagar para todos (até 15 min depois de enviar)" aria-label="Apagar mensagem">
                            apagar
                          </button>
                        )}
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
              <div ref={fimRef} />
            </div>

            {sala.podeEscrever ? (
              <form
                className="chat-escrever"
                onSubmit={(e) => {
                  e.preventDefault();
                  enviar();
                }}
              >
                {erro && (
                  <p className="chat-erro" role="alert">
                    {erro}
                  </p>
                )}
                <textarea
                  ref={caixaRef}
                  rows={1}
                  value={texto}
                  maxLength={4000}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      enviar();
                    }
                  }}
                  placeholder={sala.tipo === 'rede' ? 'Recado para toda a rede' : 'Mensagem'}
                  aria-label="Mensagem"
                />
                <button type="submit" className="chat-redondo is-enviar" disabled={!texto.trim() || enviando} aria-label="Enviar">
                  <SendHorizontal size={18} />
                </button>
              </form>
            ) : (
              <p className="chat-so-leitura">Só o dono escreve nos recados da rede.</p>
            )}
          </>
        ) : (
          <div className="chat-vazio is-geral">
            <span className="chat-avatar is-rede" style={{ width: 64, height: 64 }} aria-hidden>
              <Lock size={26} />
            </span>
            <strong>Chat da equipe</strong>
            <p>Converse com a sua unidade, com a empresa, com outras unidades e com o dono. Fica tudo no ZapFlow, cifrado, sem passar pelo WhatsApp.</p>
          </div>
        )}
      </section>
    </div>
  );
}

// ─── Nova conversa: com uma unidade, uma empresa ou uma pessoa ──────────────
function NovaConversa({ escopo, onFechar, onAbrir }: { escopo: string; onFechar: () => void; onAbrir: (s: Sala) => void }) {
  const [c, setC] = useState<Contatos | null>(null);
  const [tipo, setTipo] = useState<'pessoa' | 'unidade' | 'empresa'>('pessoa');
  const [de, setDe] = useState('');
  const [q, setQ] = useState('');
  const [erro, setErro] = useState('');
  useEffect(() => {
    pedir<Contatos>(`/api/rede/chat/contatos${escopo}`)
      .then((j) => {
        setC(j);
        setDe(j.minhasUnidades[0]?.id || '');
      })
      .catch((e) => setErro((e as Error).message));
  }, [escopo]);
  useEffect(() => {
    if (!c) return;
    setDe(tipo === 'empresa' ? c.minhasEmpresas[0]?.id || '' : c.minhasUnidades[0]?.id || '');
    setQ('');
  }, [tipo, c]);

  const abrir = async (com: string) => {
    setErro('');
    try {
      const j = await pedir<{ sala: Sala }>('/api/rede/chat/abrir', { method: 'POST', body: JSON.stringify({ tipo, de, com }) });
      onAbrir(j.sala);
    } catch (e) {
      setErro((e as Error).message);
    }
  };

  const filtra = <T extends { nome: string }>(xs: T[], extra: (x: T) => string = () => '') => xs.filter((x) => !q || semAcento(`${x.nome} ${extra(x)}`).includes(semAcento(q)));
  const itens: { id: string; nome: string; sub: string; cor?: string }[] = !c
    ? []
    : tipo === 'pessoa'
      ? filtra(c.pessoas, (p) => p.onde).map((p) => ({ id: p.id, nome: p.nome, sub: p.onde }))
      : tipo === 'unidade'
        ? filtra(
            c.unidades.filter((u) => u.id !== de),
            (u) => `${u.empresa} ${u.cidade}`
          ).map((u) => ({ id: u.id, nome: u.nome, sub: [u.empresa, [u.cidade, u.uf].filter(Boolean).join('/')].filter(Boolean).join(' · '), cor: u.cor }))
        : filtra(c.empresas.filter((e) => e.id !== de)).map((e) => ({ id: e.id, nome: e.nome, sub: 'Empresa', cor: e.cor }));
  const falaPor = tipo === 'empresa' ? c?.minhasEmpresas || [] : c?.minhasUnidades || [];

  return (
    <div className="chat-nova">
      <header className="chat-lado-topo">
        <h2>Nova conversa</h2>
        <button type="button" className="chat-redondo" onClick={onFechar} aria-label="Fechar">
          <X size={17} />
        </button>
      </header>
      <div className="chat-filtros" role="radiogroup" aria-label="Conversar com">
        {(
          [
            ['pessoa', 'Pessoa'],
            ['unidade', 'Unidade'],
            ['empresa', 'Empresa'],
          ] as const
        ).map(([id, rot]) => (
          <button key={id} type="button" role="radio" aria-checked={tipo === id} className={tipo === id ? 'is-on' : ''} onClick={() => setTipo(id)}>
            {rot}
          </button>
        ))}
      </div>
      {tipo !== 'pessoa' && falaPor.length > 1 && (
        <label className="chat-falapor">
          <span>Falando por</span>
          <select value={de} onChange={(e) => setDe(e.target.value)}>
            {falaPor.map((x) => (
              <option key={x.id} value={x.id}>
                {x.nome}
              </option>
            ))}
          </select>
        </label>
      )}
      {tipo !== 'pessoa' && falaPor.length === 0 && c && <p className="chat-dica">Você não está em nenhuma {tipo} para falar em nome dela.</p>}
      <label className="chat-busca">
        <Search size={15} aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tipo === 'pessoa' ? 'Buscar pessoa' : tipo === 'unidade' ? 'Buscar unidade' : 'Buscar empresa'} aria-label="Buscar" autoFocus />
      </label>
      {erro && (
        <p className="chat-erro" role="alert">
          {erro}
        </p>
      )}
      <ul className="chat-salas">
        {!c && !erro && <li className="chat-dica">Carregando…</li>}
        {c && itens.length === 0 && <li className="chat-dica">{tipo === 'pessoa' ? 'Ninguém das suas unidades com esse nome.' : 'Nada com esse nome.'}</li>}
        {(tipo === 'pessoa' || falaPor.length > 0) &&
          itens.map((x) => (
            <li key={x.id}>
              <button type="button" className="chat-sala" onClick={() => abrir(x.id)}>
                <Avatar sala={{ tipo: tipo === 'pessoa' ? 'dm' : tipo === 'unidade' ? 'uni' : 'emp', titulo: x.nome, cor: x.cor || '#475569' }} />
                <span className="chat-sala-meio">
                  <strong>{x.nome}</strong>
                  <small>{x.sub}</small>
                </span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}
