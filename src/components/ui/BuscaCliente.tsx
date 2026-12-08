// Campo de escolher cliente por busca (no lugar do <select> com todos os clientes).
// Com 10 mil clientes um <select> vira uma lista infinita e trava o celular; aqui a pessoa
// digita parte do nome, telefone, e-mail ou documento e vê no máximo LIMITE resultados.
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

export type ClienteBusca = { id: string; name: string; phone?: string; email?: string; doc?: string; stage?: string };

const LIMITE = 30;
const normal = (s: string) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export function BuscaCliente({
  clientes,
  valor,
  onChange,
  placeholder = 'Buscar cliente por nome, telefone ou e-mail',
  rotuloVazio,
  required,
  disabled,
  detalhe,
  ariaLabel = 'Cliente',
}: {
  clientes: ClienteBusca[];
  valor: string;
  onChange: (id: string, cliente: ClienteBusca | null) => void;
  placeholder?: string;
  /** Quando o cliente é opcional: o texto do "nenhum" (ex.: "Cliente avulso"). */
  rotuloVazio?: string;
  required?: boolean;
  disabled?: boolean;
  /** Texto pequeno ao lado do nome na lista (etapa, telefone, valor…). */
  detalhe?: (c: ClienteBusca) => string;
  ariaLabel?: string;
}) {
  const id = useId();
  const [texto, setTexto] = useState('');
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const caixa = useRef<HTMLDivElement>(null);
  const lista = useRef<HTMLUListElement>(null);

  const escolhido = useMemo(() => clientes.find((c) => c.id === valor) || null, [clientes, valor]);
  // Índice de busca feito uma vez por lista (não a cada tecla).
  const indice = useMemo(
    () => clientes.map((c) => ({ c, chave: `${normal(c.name)} ${String(c.phone || '').replace(/\D/g, '')} ${normal(c.email || '')} ${String(c.doc || '').replace(/\D/g, '')}` })),
    [clientes]
  );
  const { achados, total } = useMemo(() => {
    const q = normal(texto.trim());
    if (!q) return { achados: clientes.slice(0, LIMITE), total: clientes.length };
    const termos = q.split(/\s+/).map((t) => (/^\+?[\d\s().-]+$/.test(t) ? t.replace(/\D/g, '') || t : t));
    const r: ClienteBusca[] = [];
    let n = 0;
    for (const { c, chave } of indice) {
      if (termos.every((t) => chave.includes(t))) {
        n++;
        if (r.length < LIMITE) r.push(c);
      }
    }
    // Quem começa com o que foi digitado vem antes.
    r.sort((a, b) => Number(!normal(a.name).startsWith(q)) - Number(!normal(b.name).startsWith(q)));
    return { achados: r, total: n };
  }, [texto, indice, clientes]);

  useEffect(() => setAtivo(0), [texto]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) {
        setAberto(false);
        setTexto('');
      }
    };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  useEffect(() => {
    lista.current?.querySelector<HTMLElement>(`[data-i="${ativo}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [ativo]);

  const escolher = (c: ClienteBusca | null) => {
    onChange(c?.id || '', c);
    setTexto('');
    setAberto(false);
  };
  const opcoes: (ClienteBusca | null)[] = rotuloVazio && !texto.trim() ? [null, ...achados] : achados;

  const teclas = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAberto(true);
      setAtivo((i) => Math.min(i + 1, opcoes.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAtivo((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      if (aberto && opcoes.length) {
        e.preventDefault();
        escolher(opcoes[ativo] ?? null);
      }
    } else if (e.key === 'Escape') {
      setAberto(false);
      setTexto('');
    }
  };

  const mostrado = aberto ? texto : escolhido ? escolhido.name : '';
  return (
    <div className={`busca-cli ${aberto ? 'is-aberto' : ''} ${disabled ? 'is-off' : ''}`} ref={caixa}>
      <Search size={15} className="busca-cli-lupa" aria-hidden />
      <input
        className="input busca-cli-campo"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={aberto}
        aria-controls={`${id}-lista`}
        aria-autocomplete="list"
        aria-activedescendant={aberto && opcoes.length ? `${id}-${ativo}` : undefined}
        placeholder={escolhido ? escolhido.name : rotuloVazio || placeholder}
        value={mostrado}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => setAberto(true)}
        onChange={(e) => {
          setTexto(e.target.value);
          setAberto(true);
        }}
        onKeyDown={teclas}
      />
      {/* Para o "required" do formulário funcionar com o valor escolhido (não com o texto digitado). */}
      {required && <input className="busca-cli-req" tabIndex={-1} aria-hidden required value={valor} onChange={() => {}} />}
      {escolhido && !disabled && !required && (
        <button type="button" className="busca-cli-limpar" aria-label="Tirar o cliente" onClick={() => escolher(null)}>
          <X size={14} />
        </button>
      )}
      {aberto && !disabled && (
        <ul className="busca-cli-lista" role="listbox" id={`${id}-lista`} ref={lista}>
          {opcoes.map((c, i) => (
            <li
              key={c?.id || 'vazio'}
              id={`${id}-${i}`}
              data-i={i}
              role="option"
              aria-selected={(c?.id || '') === valor}
              className={`${i === ativo ? 'is-ativo' : ''} ${(c?.id || '') === valor ? 'is-escolhido' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                escolher(c);
              }}
              onMouseEnter={() => setAtivo(i)}
            >
              {c ? (
                <>
                  <strong>{c.name}</strong>
                  <small>{detalhe ? detalhe(c) : c.phone || c.email || ''}</small>
                </>
              ) : (
                <em>{rotuloVazio}</em>
              )}
            </li>
          ))}
          {!achados.length && <li className="busca-cli-nada">Nenhum cliente com “{texto.trim()}”.</li>}
          {total > achados.length && (
            <li className="busca-cli-mais" aria-hidden>
              Mostrando {achados.length} de {total.toLocaleString('pt-BR')}. Digite mais para achar.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
