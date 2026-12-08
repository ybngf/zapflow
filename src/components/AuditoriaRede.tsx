import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEu, type Unidade } from '../lib/rede';

type Registro = {
  seq: number;
  em: string;
  tipo: 'escrita' | 'leitura' | 'acesso_negado' | 'login';
  user_id: string | null;
  user_nome: string | null;
  unidade_id: string | null;
  modulo: string | null;
  acao: string | null;
  metodo: string | null;
  caminho: string | null;
  status: number | null;
  entidade: string | null;
  entidade_id: string | null;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  detalhe: Record<string, unknown> | null;
  ip: string | null;
};

const POR_PAGINA = 25;
const TIPOS: Record<Registro['tipo'], string> = { escrita: 'Alteração', leitura: 'Leitura sensível', acesso_negado: 'Acesso negado', login: 'Login' };
const VERBO: Record<string, string> = { POST: 'criou', PATCH: 'alterou', PUT: 'alterou', DELETE: 'apagou', GET: 'abriu' };
const EVENTO_LOGIN: Record<string, string> = {
  login_ok: 'entrou no sistema',
  login_fail: 'errou a senha',
  logout: 'saiu do sistema',
  setup_ok: 'criou a conta do dono',
  password_change_ok: 'trocou a senha',
};

const ACAO: Record<string, string> = { ver: 'ver', criar: 'criar', editar: 'editar', apagar: 'apagar', exportar: 'exportar', conectar_whatsapp: 'conectar o WhatsApp' };

/** Nome legível do que foi mexido: "o cliente Ana", "um pedido". Nunca o caminho da API. */
function oQue(r: Registro) {
  const d = r.depois || r.antes;
  const nome = d && (d.name || d.nome || d.title || d.titulo);
  if (r.entidade) return nome ? `${r.entidade} "${String(nome)}"` : `um(a) ${r.entidade}`;
  return null;
}

function frase(r: Registro, nomeModulo: (id: string | null) => string) {
  const c = r.caminho || '';
  if (r.tipo === 'login') return EVENTO_LOGIN[r.acao || ''] || 'mexeu no login';
  if (r.tipo === 'acesso_negado') return `tentou ${ACAO[r.acao || ''] || 'abrir'} em ${nomeModulo(r.modulo)} e foi barrado(a)`;
  if (r.tipo === 'leitura') {
    if (/\/360$/.test(c)) return 'abriu a ficha completa de um cliente';
    if (/\/messages$/.test(c)) return 'abriu uma conversa';
    if (/auditoria\.csv$/.test(c)) return 'baixou a auditoria em CSV';
    if (/\.csv$/.test(c)) return `exportou dados de ${nomeModulo(r.modulo)}`;
    if (/\/exportar$/.test(c)) return 'baixou a cópia completa de uma unidade';
    if (/auditoria\/verificar$/.test(c)) return 'verificou a integridade da auditoria';
    return `consultou ${nomeModulo(r.modulo)}`;
  }
  const verbo = VERBO[r.metodo || ''] || 'mexeu em';
  return `${verbo} ${oQue(r) || `algo em ${nomeModulo(r.modulo)}`}`;
}

/** Só os campos que mudaram entre o antes e o depois. */
function diferencas(antes: Record<string, unknown> | null, depois: Record<string, unknown> | null) {
  const chaves = new Set([...Object.keys(antes || {}), ...Object.keys(depois || {})]);
  return [...chaves]
    .filter((k) => !/updated_at|atualizado_em/.test(k) && JSON.stringify(antes?.[k]) !== JSON.stringify(depois?.[k]))
    .map((k) => ({ campo: k, de: antes?.[k], para: depois?.[k] }));
}
const mostrar = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function AuditoriaRede({ pessoas, unidades, unidadeFixa }: { pessoas: { id: string; nome: string }[]; unidades: Unidade[]; unidadeFixa?: string }) {
  const eu = useEu();
  const [filtro, setFiltro] = useState({ userId: '', unidadeId: unidadeFixa || '', tipo: '', de: '', ate: '', busca: '' });
  const [itens, setItens] = useState<Registro[]>([]);
  const [proximo, setProximo] = useState<number | null>(null);
  // Paginação por cursor: cada página guarda o "antes de" que a abriu.
  const [cursores, setCursores] = useState<(number | null)[]>([null]);
  const pagina = cursores.length;
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState<number | null>(null);
  const [corrente, setCorrente] = useState<null | { integra: boolean; total: number; quebradoEm?: number }>(null);

  const consulta = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filtro, ...extra })) if (v) q.set(k, v);
    return q.toString();
  };

  async function buscar(antesDe: number | null) {
    setCarregando(true);
    setErro('');
    setAberto(null);
    try {
      const r = await fetch(`/api/rede/auditoria?${consulta({ limite: String(POR_PAGINA), ...(antesDe ? { antesDe: String(antesDe) } : {}) })}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Não foi possível carregar a auditoria.');
      setItens(j.itens);
      setProximo(j.proximo);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }
  const irPara = (lista: (number | null)[]) => {
    setCursores(lista);
    buscar(lista[lista.length - 1]);
  };

  useEffect(() => {
    irPara([null]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtro]);

  async function verificar() {
    const r = await fetch('/api/rede/auditoria/verificar');
    if (r.ok) setCorrente(await r.json());
  }

  const nomeModulo = (id: string | null) => {
    if (id === 'rede') return 'Rede';
    return eu.catalogo?.modulos.find((m) => m.id === id)?.nome || 'o sistema';
  };
  const nomeUnidade = (id: string | null) => (id ? unidades.find((u) => u.id === id)?.nome || id : '—');
  const campo = (k: keyof typeof filtro) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setFiltro({ ...filtro, [k]: e.target.value });

  return (
    <div className="pg-corpo">
      <div className="pg-barra">
        <label className="pg-busca">
          <Search size={14} aria-hidden />
          <input type="search" value={filtro.busca} placeholder="Buscar por nome, id ou caminho" onChange={campo('busca')} />
        </label>
        <select className="pg-select" value={filtro.userId} onChange={campo('userId')} aria-label="Pessoa">
          <option value="">Todas as pessoas</option>
          {pessoas.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nome}
            </option>
          ))}
        </select>
        <select hidden={Boolean(unidadeFixa)} className="pg-select" value={filtro.unidadeId} onChange={campo('unidadeId')} aria-label="Unidade">
          <option value="">Todas as unidades</option>
          {unidades.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nome}
            </option>
          ))}
        </select>
        <select className="pg-select" value={filtro.tipo} onChange={campo('tipo')} aria-label="Tipo">
          <option value="">Todos os tipos</option>
          {Object.entries(TIPOS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="pg-data">
          <span>De</span>
          <input type="date" value={filtro.de} onChange={campo('de')} />
        </label>
        <label className="pg-data">
          <span>até</span>
          <input type="date" value={filtro.ate} onChange={campo('ate')} />
        </label>
        <span className="pg-barra-fim">
          {eu.dono && (
            <button className="pg-btn is-quieto" type="button" onClick={verificar} title="Confere se algum registro foi mexido fora do sistema">
              <ShieldCheck size={15} /> Verificar
            </button>
          )}
          <a className="pg-btn is-quieto" href={`/api/rede/auditoria.csv?${consulta()}`}>
            <Download size={15} /> CSV
          </a>
        </span>
      </div>

      {corrente && (
        <div className={`aud-corrente ${corrente.integra ? 'ok' : 'quebrada'}`} role="status">
          {corrente.integra ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}
          {corrente.integra
            ? `Corrente íntegra: ${corrente.total.toLocaleString('pt-BR')} registros conferidos, nenhum alterado.`
            : `A corrente quebra no registro nº ${corrente.quebradoEm}: algo foi mexido fora do sistema a partir dali.`}
        </div>
      )}

      {erro && (
        <div className="rede-erro" role="alert">
          {erro}
        </div>
      )}

      {!itens.length && !carregando ? (
        <div className="pg-vazio">Nenhum registro com esses filtros.</div>
      ) : (
        <div className={`pg-tabela is-auditoria ${carregando ? 'is-carregando' : ''}`} role="table" aria-label="Registros da auditoria">
          <div className="pg-linha is-cabeca" role="row">
            <span role="columnheader">Quando</span>
            <span role="columnheader">Tipo</span>
            <span role="columnheader">O que aconteceu</span>
            <span role="columnheader">Unidade</span>
            <span role="columnheader" className="pg-sr">Detalhes</span>
          </div>
          {itens.map((r) => {
            const mudancas = r.antes || r.depois ? diferencas(r.antes, r.depois) : [];
            const temDetalhe = mudancas.length > 0 || r.detalhe;
            return (
              <React.Fragment key={r.seq}>
                <div className={`pg-linha aud-${r.tipo}`} role="row">
                  <span role="cell" className="pg-mudo num">
                    <time dateTime={r.em}>{new Date(r.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
                  </span>
                  <span role="cell">
                    <span className={`pg-tipo is-${r.tipo}`}>{TIPOS[r.tipo] || r.tipo}</span>
                  </span>
                  <span role="cell" className="pg-frase">
                    <strong>{r.user_nome || 'Alguém sem login'}</strong> {frase(r, nomeModulo)}
                  </span>
                  <span role="cell" className="pg-mudo">{nomeUnidade(r.unidade_id)}</span>
                  <span role="cell" className="pg-acoes">
                    {temDetalhe && (
                      <button className="pg-btn is-quieto" type="button" aria-expanded={aberto === r.seq} onClick={() => setAberto(aberto === r.seq ? null : r.seq)}>
                        {aberto === r.seq ? 'Fechar' : 'Ver'}
                      </button>
                    )}
                  </span>
                </div>
                {aberto === r.seq && (
                  <div className="aud-detalhe">
                    {mudancas.length > 0 && (
                      <table className="aud-diff">
                        <thead>
                          <tr>
                            <th scope="col">Campo</th>
                            <th scope="col">Antes</th>
                            <th scope="col">Depois</th>
                          </tr>
                        </thead>
                        <tbody>
                          {mudancas.map((m) => (
                            <tr key={m.campo}>
                              <th scope="row" className="mono">
                                {m.campo}
                              </th>
                              <td>{mostrar(m.de)}</td>
                              <td>{mostrar(m.para)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {r.detalhe && <pre className="aud-json mono">{JSON.stringify(r.detalhe, null, 2)}</pre>}
                    <div className="aud-meta mono">
                      nº {r.seq} · {r.metodo} {r.caminho} · {r.status ?? '—'} · IP {r.ip || '—'}
                    </div>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      <nav className="pg-paginas" aria-label="Páginas da auditoria">
        <span className="pg-mudo">
          Página {pagina} · {itens.length ? `${(pagina - 1) * POR_PAGINA + 1}–${(pagina - 1) * POR_PAGINA + itens.length}` : '0'} registros
        </span>
        <button className="pg-btn" type="button" disabled={pagina === 1 || carregando} onClick={() => irPara([null])}>
          Primeira
        </button>
        <button className="pg-btn" type="button" disabled={pagina === 1 || carregando} onClick={() => irPara(cursores.slice(0, -1))}>
          <ChevronLeft size={15} /> Anterior
        </button>
        <button className="pg-btn" type="button" disabled={!proximo || carregando} onClick={() => proximo && irPara([...cursores, proximo])}>
          Próxima <ChevronRight size={15} />
        </button>
      </nav>
    </div>
  );
}
