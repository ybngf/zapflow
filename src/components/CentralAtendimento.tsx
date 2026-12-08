import React, { useCallback, useEffect, useState } from 'react';
import {
  BadgeDollarSign,
  CalendarClock,
  ConciergeBell,
  Headset,
  HeartHandshake,
  Inbox,
  LayoutGrid,
  MessageSquareText,
  Settings2,
  Shuffle,
  ShoppingBag,
  Stethoscope,
  Trash2,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';

// Central de atendimento das Conversas (inspirada no Pulso): setores, fila de cada
// um, quem espera há mais tempo e quem da equipe está online.

export type Pessoa = { id: string; nome: string; online: boolean };
export type CartaoSetor = {
  id: string | null;
  nome: string;
  cor: string;
  todos: boolean;
  membros: Pessoa[];
  esperando: number;
  emAtendimento: number;
  naFila: number;
  maiorEspera: string | null;
  lista: { id: string; nome: string; trecho: string; desde: string; atendente: string | null }[];
};
export type Central = {
  esperando: number;
  emAtendimento: number;
  naFila: number;
  maiorEspera: string | null;
  finalizadasHoje: number;
  equipe: Pessoa[];
  eu: { id: string; disponivel: boolean; setores: string[]; minhas: { id: string; nome: string }[] };
  distribuicao: Distribuicao;
  setores: CartaoSetor[];
  cores: string[];
  podeOrganizar: boolean;
};
export type Distribuicao = { ligada: boolean; limite: number; voltaParaQuem: boolean };
/** 'all' = todos os setores; 'none' = sem setor; senão, o id do setor. */
export type SetorFiltro = 'all' | 'none' | string;

const ESPERA_AVISO = 10;
const ESPERA_ATRASO = 30;

const ICONES: [RegExp, React.ComponentType<{ size?: number; strokeWidth?: number }>][] = [
  [/p[oó]s[- ]|relacionament|fideli|retorno/i, HeartHandshake],
  [/financ|caixa|cobran|pagament|boleto/i, Wallet],
  [/comerc|venda|or[cç]ament|proposta/i, BadgeDollarSign],
  [/agend|marca[cç]|hor[aá]rio/i, CalendarClock],
  [/recep|atendiment|balc/i, ConciergeBell],
  [/entrega|log[ií]stic|frete/i, Truck],
  [/pedido|loja|compra/i, ShoppingBag],
  [/m[eé]dic|cl[ií]nic|consult|triag|dentist/i, Stethoscope],
  [/suporte|sac|ouvid/i, Headset],
];
export const iconeDoSetor = (nome: string, semSetor = false) => (semSetor ? Inbox : ICONES.find(([re]) => re.test(nome))?.[1] || Users);

export function minutosDesde(iso: string | null | undefined) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 60_000)) : null;
}
export function tempoDeEspera(min: number | null) {
  if (min === null) return '';
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
  return `${Math.floor(h / 24)}d`;
}
const tomDaEspera = (min: number | null) => (min === null ? '' : min >= ESPERA_ATRASO ? 'is-atraso' : min >= ESPERA_AVISO ? 'is-aviso' : '');
const iniciais = (nome: string) =>
  nome
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

/** Busca a Central a cada 15 s enquanto as Conversas estão abertas (e marca a pessoa como online). */
export function useCentralAtendimento(ativo: boolean) {
  const [central, setCentral] = useState<Central | null>(null);
  const recarregar = useCallback(async () => {
    const r = await fetch('/api/conversas/central').catch(() => null);
    if (r?.ok) setCentral(await r.json());
  }, []);
  useEffect(() => {
    if (!ativo) return;
    void recarregar();
    const iv = setInterval(() => document.visibilityState === 'visible' && void recarregar(), 15_000);
    return () => clearInterval(iv);
  }, [ativo, recarregar]);
  return { central, recarregar };
}

function Rostos({ pessoas, max = 4 }: { pessoas: Pessoa[]; max?: number }) {
  const online = pessoas.filter((p) => p.online).length;
  const ordem = [...pessoas].sort((a, b) => Number(b.online) - Number(a.online));
  return (
    <div className="ca-rostos">
      <span className="ca-rostos-pilha">
        {ordem.slice(0, max).map((p) => (
          <span key={p.id} className={`ca-rosto ${p.online ? 'is-online' : ''}`} title={`${p.nome}${p.online ? ' · online' : ''}`}>
            {iniciais(p.nome)}
          </span>
        ))}
        {ordem.length > max && <span className="ca-rosto is-mais">+{ordem.length - max}</span>}
      </span>
      <span>
        {online} de {pessoas.length} online
      </span>
    </div>
  );
}

/** Coluna de setores, à esquerda da lista de conversas. */
export function TrilhoDeSetores({
  central,
  filtro,
  mudar,
  centralAberta,
  abrirCentral,
  abrirSetores,
}: {
  central: Central | null;
  filtro: SetorFiltro;
  mudar: (f: SetorFiltro) => void;
  centralAberta: boolean;
  abrirCentral: () => void;
  abrirSetores: () => void;
}) {
  const setores = central?.setores || [];
  return (
    <nav className="ca-trilho" aria-label="Setores">
      <button type="button" className={`ca-trilho-item ${filtro === 'all' ? 'on' : ''}`} onClick={() => (mudar('all'), abrirCentral())} aria-pressed={filtro === 'all' && centralAberta}>
        <span className={`ca-trilho-icone ${centralAberta ? 'is-central' : ''}`}>
          <LayoutGrid size={17} />
          {central && central.esperando > 0 && <b className="ca-badge">{central.esperando}</b>}
        </span>
        <small>Central</small>
      </button>
      {setores.map((s) => {
        const I = iconeDoSetor(s.nome, s.id === null);
        const chave = s.id ?? 'none';
        return (
          <button key={chave} type="button" className={`ca-trilho-item ${filtro === chave ? 'on' : ''}`} onClick={() => mudar(chave)} aria-pressed={filtro === chave} title={s.nome}>
            <span className="ca-trilho-icone" style={{ '--cor': s.cor } as React.CSSProperties}>
              <I size={17} />
              {s.esperando > 0 && <b className="ca-badge">{s.esperando}</b>}
            </span>
            <small>{s.nome}</small>
          </button>
        );
      })}
      {central?.podeOrganizar && (
        <button type="button" className="ca-trilho-item ca-trilho-fim" onClick={abrirSetores}>
          <span className="ca-trilho-icone">
            <Settings2 size={16} />
          </span>
          <small>Setores</small>
        </button>
      )}
    </nav>
  );
}

/** Os cartões dos setores, no lugar da conversa. */
export function PainelCentral({
  central,
  abrirConversa,
  mudarDisponivel,
  abrirSetores,
}: {
  central: Central | null;
  abrirConversa: (id: string) => void;
  mudarDisponivel: (v: boolean) => void;
  abrirSetores: () => void;
}) {
  if (!central) return <div className="ca-painel ca-carregando">Carregando a central…</div>;
  const maior = minutosDesde(central.maiorEspera);
  const souOnline = central.eu.disponivel;
  return (
    <div className="ca-painel">
      <header className="ca-topo">
        <div>
          <span className="ca-olho">Central de atendimento</span>
          <h2>{central.esperando ? `${central.esperando} ${central.esperando === 1 ? 'cliente esperando' : 'clientes esperando'} resposta` : 'Ninguém esperando resposta 👌'}</h2>
          <p>
            {central.emAtendimento} em atendimento · {central.naFila} na fila · {central.finalizadasHoje} finalizadas hoje
            {maior !== null && central.esperando > 0 && <span className={tomDaEspera(maior)}> · maior espera {tempoDeEspera(maior)}</span>}
          </p>
          {central.distribuicao.ligada && (
            <button type="button" className="ca-selo-auto" onClick={central.podeOrganizar ? abrirSetores : undefined} disabled={!central.podeOrganizar} title="As conversas novas vão sozinhas para quem está online e com menos conversas.">
              <Shuffle size={13} /> Distribuição automática
              {central.distribuicao.limite ? ` · até ${central.distribuicao.limite} por pessoa` : ''}
            </button>
          )}
        </div>
        <div className="ca-topo-acoes">
          <button type="button" className={`ca-disponivel ${souOnline ? 'on' : ''}`} onClick={() => mudarDisponivel(!souOnline)} aria-pressed={souOnline}>
            <i aria-hidden="true" />
            {souOnline ? 'Disponível' : 'Ausente'}
          </button>
          <Rostos pessoas={central.equipe} max={6} />
        </div>
      </header>
      {central.setores.length <= 1 && central.podeOrganizar && (
        <div className="ca-dica">
          <span>Separe as conversas por setor (Vendas, Financeiro, Pós-venda…). Cada setor tem a própria fila e só quem atende nele pega dela.</span>
          <button type="button" className="btn btn-acao" onClick={abrirSetores}>
            Criar setores
          </button>
        </div>
      )}
      <div className="ca-grade">
        {central.setores.map((s) => {
          const I = iconeDoSetor(s.nome, s.id === null);
          return (
            <section key={s.id ?? 'none'} className={`ca-cartao ${s.esperando ? 'tem-espera' : ''}`} style={{ '--cor': s.cor } as React.CSSProperties}>
              <header>
                <span className="ca-cartao-icone">
                  <I size={17} />
                </span>
                <strong>{s.nome}</strong>
              </header>
              <div className="ca-numeros">
                <div className={s.esperando ? 'is-quente' : ''}>
                  <b>{s.esperando}</b>
                  <small>esperando</small>
                </div>
                <div>
                  <b>{s.emAtendimento}</b>
                  <small>em atendimento</small>
                </div>
                <div>
                  <b>{s.naFila}</b>
                  <small>na fila</small>
                </div>
              </div>
              <ul className="ca-lista">
                {s.lista.length ? (
                  s.lista.map((c) => {
                    const m = minutosDesde(c.desde);
                    return (
                      <li key={c.id}>
                        <button type="button" onClick={() => abrirConversa(c.id)}>
                          <strong>{c.nome}</strong>
                          <span>{c.trecho}</span>
                          <em className={tomDaEspera(m)}>{tempoDeEspera(m)}</em>
                        </button>
                      </li>
                    );
                  })
                ) : (
                  <li className="ca-vazio">Ninguém esperando. 👌</li>
                )}
              </ul>
              <footer>
                <Rostos pessoas={s.membros} />
                {s.todos && s.id !== null && <small className="ca-todos">qualquer pessoa</small>}
              </footer>
            </section>
          );
        })}
      </div>
    </div>
  );
}

type SetorCru = { id: string; nome: string; cor: string; membros: string[] };

/** Criar, editar e apagar setores, e escolher quem atende em cada um. */
export function GerenciarSetores({
  atendentes,
  cores,
  fechar,
  mudou,
  onToast,
}: {
  atendentes: { id: string; nome: string }[];
  cores: string[];
  fechar: () => void;
  mudou: () => void;
  onToast: (m: string) => void;
}) {
  const [setores, setSetores] = useState<SetorCru[]>([]);
  const [rasc, setRasc] = useState<{ id?: string; nome: string; cor: string; membros: string[] } | null>(null);
  const [dist, setDist] = useState<Distribuicao | null>(null);
  const [enc, setEnc] = useState<{ ligada: boolean; texto: string } | null>(null);
  const [encTexto, setEncTexto] = useState('');
  useEffect(() => {
    fetch('/api/conversas/encerramento')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setEnc(j.encerramento);
        setEncTexto(j.encerramento.texto);
      })
      .catch(() => {});
  }, []);
  async function mudarEnc(parte: Partial<{ ligada: boolean; texto: string }>, aviso: string) {
    const r = await fetch('/api/conversas/encerramento', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parte) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return onToast(j.error || 'Não foi possível salvar a mensagem de encerramento.');
    setEnc(j.encerramento);
    setEncTexto(j.encerramento.texto);
    onToast(aviso);
  }
  useEffect(() => {
    fetch('/api/conversas/distribuicao')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setDist(j.distribuicao))
      .catch(() => {});
  }, []);
  async function mudarDist(parte: Partial<Distribuicao>) {
    const r = await fetch('/api/conversas/distribuicao', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parte) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return onToast(j.error || 'Não foi possível mudar a distribuição.');
    setDist(j.distribuicao);
    if (parte.ligada !== undefined)
      onToast(parte.ligada ? `Distribuição automática ligada${j.entregues ? `: ${j.entregues} conversa(s) da fila já entregues` : ''}.` : 'Distribuição automática desligada. As conversas novas ficam na fila.');
    mudou();
  }
  const carregar = useCallback(async () => {
    const r = await fetch('/api/conversas/setores');
    if (r.ok) setSetores((await r.json()).setores);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && fechar();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [fechar]);

  async function salvar() {
    if (!rasc) return;
    const r = await fetch(rasc.id ? `/api/conversas/setores/${rasc.id}` : '/api/conversas/setores', {
      method: rasc.id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome: rasc.nome, cor: rasc.cor, membros: rasc.membros }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return onToast(j.error || 'Não foi possível salvar o setor.');
    onToast(rasc.id ? 'Setor salvo.' : `Setor ${rasc.nome} criado.`);
    setRasc(null);
    await carregar();
    mudou();
  }
  async function apagar(s: SetorCru) {
    const r = await fetch(`/api/conversas/setores/${s.id}`, { method: 'DELETE' });
    if (!r.ok) return onToast('Não foi possível apagar o setor.');
    onToast(`Setor ${s.nome} apagado. As conversas dele foram para "Sem setor".`);
    await carregar();
    mudou();
  }
  const sugestoes = ['Vendas', 'Financeiro', 'Pós-venda', 'Agendamento', 'Suporte'].filter((n) => !setores.some((s) => s.nome.toLowerCase() === n.toLowerCase()));

  return (
    <div className="ca-modal-fundo" onClick={fechar}>
      <div className="ca-modal" role="dialog" aria-modal="true" aria-label="Setores do atendimento" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <h3>Setores e distribuição</h3>
            <p>Cada setor tem a própria fila. Sem ninguém marcado, qualquer pessoa da unidade atende.</p>
          </div>
          <button type="button" className="bento-arrow" onClick={fechar} aria-label="Fechar">
            <X size={16} />
          </button>
        </header>
        {!rasc && dist && (
          <section className={`ca-dist ${dist.ligada ? 'on' : ''}`}>
            <label className="ca-dist-topo">
              <span className="ca-cartao-icone">
                <Shuffle size={16} />
              </span>
              <div>
                <strong>Distribuição automática</strong>
                <small>Cada conversa nova vai sozinha para quem do setor está disponível e com menos conversas abertas. Ninguém online: fica na fila até alguém entrar.</small>
              </div>
              <input type="checkbox" role="switch" className="ca-chave" checked={dist.ligada} onChange={(e) => mudarDist({ ligada: e.target.checked })} aria-label="Distribuição automática" />
            </label>
            {dist.ligada && (
              <div className="ca-dist-opcoes">
                <label>
                  <span>Máximo de conversas abertas por pessoa</span>
                  <select className="input" value={dist.limite} onChange={(e) => mudarDist({ limite: Number(e.target.value) })}>
                    <option value={0}>Sem limite</option>
                    {[3, 5, 8, 10, 15, 20].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ca-dist-check">
                  <input type="checkbox" checked={dist.voltaParaQuem} onChange={(e) => mudarDist({ voltaParaQuem: e.target.checked })} />
                  <span>Cliente que volta a escrever cai com quem já atendia ele (se estiver online)</span>
                </label>
              </div>
            )}
          </section>
        )}
        {!rasc && enc && (
          <section className={`ca-dist ca-enc ${enc.ligada ? 'on' : ''}`}>
            <label className="ca-dist-topo">
              <span className="ca-cartao-icone">
                <MessageSquareText size={16} />
              </span>
              <div>
                <strong>Mensagem de encerramento</strong>
                <small>Ao clicar em Finalizar, o cliente recebe este recado pelo WhatsApp da conversa. Só na primeira vez que a conversa é finalizada.</small>
              </div>
              <input
                type="checkbox"
                role="switch"
                className="ca-chave"
                checked={enc.ligada}
                onChange={(e) => mudarEnc({ ligada: e.target.checked }, e.target.checked ? 'Mensagem de encerramento ligada.' : 'Mensagem de encerramento desligada.')}
                aria-label="Mensagem de encerramento"
              />
            </label>
            {enc.ligada && (
              <div className="ca-dist-opcoes">
                <textarea className="input ca-enc-texto" rows={3} maxLength={1000} value={encTexto} onChange={(e) => setEncTexto(e.target.value)} aria-label="Texto da mensagem de encerramento" />
                <div className="ca-enc-rodape">
                  <small>
                    <code>{'{nome}'}</code> vira o primeiro nome do cliente e <code>{'{atendente}'}</code> o de quem atendeu.
                  </small>
                  <button type="button" className="btn" disabled={encTexto.trim() === enc.texto} onClick={() => mudarEnc({ texto: encTexto }, 'Mensagem de encerramento salva.')}>
                    Salvar texto
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
        {rasc ? (
          <div className="ca-form">
            <label className="rede-campo">
              <span>Nome</span>
              <input className="input" autoFocus value={rasc.nome} maxLength={40} placeholder="Ex.: Financeiro" onChange={(e) => setRasc({ ...rasc, nome: e.target.value })} />
            </label>
            <div className="rede-campo">
              <span>Cor</span>
              <div className="ca-cores">
                {cores.map((c) => (
                  <button key={c} type="button" className={rasc.cor === c ? 'on' : ''} style={{ background: c }} onClick={() => setRasc({ ...rasc, cor: c })} aria-label={`Cor ${c}`} aria-pressed={rasc.cor === c} />
                ))}
              </div>
            </div>
            <div className="rede-campo">
              <span>Quem atende neste setor</span>
              <div className="ca-membros">
                {atendentes.map((a) => {
                  const on = rasc.membros.includes(a.id);
                  return (
                    <label key={a.id} className={on ? 'on' : ''}>
                      <input type="checkbox" checked={on} onChange={() => setRasc({ ...rasc, membros: on ? rasc.membros.filter((m) => m !== a.id) : [...rasc.membros, a.id] })} />
                      <span className="ca-rosto">{iniciais(a.nome)}</span>
                      {a.nome}
                    </label>
                  );
                })}
              </div>
              <small className="ca-ajuda">{rasc.membros.length ? `${rasc.membros.length} pessoa(s). Só elas pegam a fila deste setor.` : 'Ninguém marcado: qualquer pessoa da unidade pega a fila.'}</small>
            </div>
            <div className="ca-form-acoes">
              <button type="button" className="btn btn-quieto" onClick={() => setRasc(null)}>
                Cancelar
              </button>
              <button type="button" className="btn btn-acao" disabled={!rasc.nome.trim()} onClick={salvar}>
                {rasc.id ? 'Salvar' : 'Criar setor'}
              </button>
            </div>
          </div>
        ) : (
          <>
            <ul className="ca-setores">
              {setores.map((s) => {
                const I = iconeDoSetor(s.nome);
                const nomes = s.membros.map((m) => atendentes.find((a) => a.id === m)?.nome).filter(Boolean);
                return (
                  <li key={s.id} style={{ '--cor': s.cor } as React.CSSProperties}>
                    <span className="ca-cartao-icone">
                      <I size={16} />
                    </span>
                    <div>
                      <strong>{s.nome}</strong>
                      <small>{nomes.length ? nomes.join(', ') : 'Qualquer pessoa da unidade'}</small>
                    </div>
                    <button type="button" className="btn btn-quieto" onClick={() => setRasc({ id: s.id, nome: s.nome, cor: s.cor, membros: s.membros })}>
                      Editar
                    </button>
                    <button type="button" className="bento-arrow" aria-label={`Apagar ${s.nome}`} onClick={() => apagar(s)}>
                      <Trash2 size={14} />
                    </button>
                  </li>
                );
              })}
              {!setores.length && <li className="ca-vazio">Nenhum setor ainda. Todas as conversas ficam numa fila só.</li>}
            </ul>
            <div className="ca-form-acoes">
              {sugestoes.slice(0, 3).map((n) => (
                <button key={n} type="button" className="btn btn-quieto" onClick={() => setRasc({ nome: n, cor: cores[(setores.length + 1) % cores.length], membros: [] })}>
                  + {n}
                </button>
              ))}
              <button type="button" className="btn btn-acao" onClick={() => setRasc({ nome: '', cor: cores[(setores.length + 1) % cores.length], membros: [] })}>
                Novo setor
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
