// Campos próprios (V2, Construtor): os campos que a empresa criou, no cliente, no processo ou no contrato.
// Salva campo a campo (ao sair do campo ou ao escolher). Sem campos criados (ou sem permissão), não aparece.
import React, { useCallback, useEffect, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { chamar } from '../lib/processos';

export type Campo = { id: string; entidade: string; nome: string; tipo: 'texto' | 'numero' | 'data' | 'lista' | 'sim_nao'; opcoes: string[]; ajuda: string; obrigatorio: boolean; arquivado: boolean };
type Valores = { campos: Campo[]; valores: Record<string, string | null>; faltam: string[] };

export function CamposProprios({ entidade, id, titulo = 'Campos da empresa', onToast }: { entidade: 'cliente' | 'processo' | 'contrato'; id: string; titulo?: string; onToast?: (m: string) => void }) {
  const [v, setV] = useState<Valores | null>(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      setV(await chamar<Valores>(`/api/campos/${entidade}/${id}`));
    } catch {
      setV(null);
    }
  }, [entidade, id]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  if (!v || !v.campos.length) return null;

  const salvar = async (c: Campo, valor: string | boolean | null) => {
    const atual = v.valores[c.id];
    const novo = valor === '' ? null : valor;
    if ((atual ?? null) === (typeof novo === 'boolean' ? (novo ? 'sim' : 'nao') : novo)) return;
    setErro('');
    setSalvando(c.id);
    try {
      setV(await chamar<Valores>(`/api/campos/${entidade}/${id}`, { method: 'PUT', body: { valores: { [c.id]: novo } } }));
      onToast?.(`${c.nome} salvo.`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setSalvando(null);
    }
  };

  return (
    <section className="cab-bloco cmp">
      <h3><SlidersHorizontal size={15} /> {titulo}</h3>
      {v.faltam.length > 0 && <p className="cmp-falta">Falta preencher: {v.faltam.join(', ')}</p>}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      <div className="cmp-grade">
        {v.campos.map((c) => {
          const valor = v.valores[c.id] ?? '';
          const rotulo = (
            <span>
              {c.nome}
              {c.obrigatorio && <b className="cmp-obr" title="Obrigatório"> *</b>}
              {salvando === c.id && <small> salvando…</small>}
            </span>
          );
          if (c.tipo === 'sim_nao')
            return (
              <div key={c.id} className="pn-campo">
                {rotulo}
                <div className="segmentado cmp-simnao" role="radiogroup" aria-label={c.nome}>
                  {(['sim', 'nao'] as const).map((op) => (
                    <button key={op} type="button" role="radio" aria-checked={valor === op} className={valor === op ? 'active' : ''} onClick={() => salvar(c, valor === op ? null : op === 'sim')}>
                      {op === 'sim' ? 'Sim' : 'Não'}
                    </button>
                  ))}
                </div>
                {c.ajuda && <small>{c.ajuda}</small>}
              </div>
            );
          return (
            <label key={c.id} className="pn-campo">
              {rotulo}
              {c.tipo === 'lista' ? (
                <select className="input" value={valor} onChange={(e) => salvar(c, e.target.value)}>
                  <option value="">—</option>
                  {c.opcoes.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input
                  key={`${c.id}-${valor}`}
                  className="input"
                  type={c.tipo === 'data' ? 'date' : 'text'}
                  inputMode={c.tipo === 'numero' ? 'decimal' : undefined}
                  defaultValue={valor}
                  onBlur={(e) => salvar(c, e.target.value.trim())}
                  onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                />
              )}
              {c.ajuda && <small>{c.ajuda}</small>}
            </label>
          );
        })}
      </div>
    </section>
  );
}
