import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Check, ChevronsUpDown, Network, Search } from 'lucide-react';
import { abrirUnidade, carregarRede, useRede } from '../lib/rede';

type Props = {
  mini: boolean;
  onGerenciar: () => void;
};

/** Empresa e unidade abertas agora, com a troca entre as unidades que a pessoa pode abrir. */
export function RedeSwitcher({ mini, onGerenciar }: Props) {
  const rede = useRede();
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const [trocando, setTrocando] = useState('');
  const [erro, setErro] = useState('');
  const caixa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    carregarRede().catch(() => {});
  }, []);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAberto(false);
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [aberto]);

  const total = rede.empresas.reduce((n, e) => n + e.unidades.filter((u) => u.status === 'ativa').length, 0);
  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return rede.empresas
      .map((e) => ({
        ...e,
        unidades: e.unidades.filter(
          (u) => u.status === 'ativa' && (!q || `${e.nome} ${u.nome} ${u.cidade} ${u.uf}`.toLowerCase().includes(q))
        ),
      }))
      .filter((e) => e.unidades.length);
  }, [rede.empresas, busca]);

  // Uma unidade só e sem poder criar outras: não há o que trocar.
  if (!rede.carregado || (!rede.dono && total <= 1)) return null;

  const atual = rede.unidadeAtual;
  const empresa = rede.empresaAtual;

  async function escolher(id: string) {
    if (id === atual?.id) return setAberto(false);
    setTrocando(id);
    setErro('');
    try {
      await abrirUnidade(id);
    } catch (e) {
      setErro((e as Error).message);
      setTrocando('');
    }
  }

  return (
    <div className={`rede-switch ${mini ? 'mini' : ''}`} ref={caixa}>
      <button
        type="button"
        className="rede-switch-btn"
        aria-haspopup="true"
        aria-expanded={aberto}
        title={`${empresa?.nome || ''} · ${atual?.nome || ''}`}
        onClick={() => setAberto((v) => !v)}
      >
        <span className="rede-switch-cor" style={{ background: empresa?.cor }} aria-hidden="true">
          <Building2 size={14} strokeWidth={2} />
        </span>
        {!mini && (
          <span className="rede-switch-txt">
            <span className="rede-switch-empresa">{empresa?.nome}</span>
            <span className="rede-switch-unidade">
              {atual?.nome}
              {atual?.uf ? ` · ${atual.uf}` : ''}
            </span>
          </span>
        )}
        {!mini && <ChevronsUpDown size={14} className="rede-switch-seta" aria-hidden="true" />}
      </button>

      {aberto && (
        <div className="rede-switch-pop" role="dialog" aria-label="Trocar de unidade">
          {total > 6 && (
            <label className="rede-switch-busca">
              <Search size={14} aria-hidden="true" />
              <input autoFocus placeholder="Buscar empresa, unidade ou cidade" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </label>
          )}
          <div className="rede-switch-lista">
            {filtradas.map((e) => (
              <div key={e.id} className="rede-switch-grupo">
                <div className="rede-switch-grupo-nome">
                  <span className="rede-switch-ponto" style={{ background: e.cor }} aria-hidden="true" />
                  {e.nome}
                </div>
                {e.unidades.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    className={`rede-switch-item ${u.id === atual?.id ? 'atual' : ''}`}
                    disabled={Boolean(trocando)}
                    onClick={() => escolher(u.id)}
                  >
                    <span>
                      {u.nome}
                      <span className="rede-switch-local">{[u.cidade, u.uf].filter(Boolean).join(' · ')}</span>
                    </span>
                    {u.id === atual?.id && <Check size={15} aria-label="aberta agora" />}
                    {trocando === u.id && <span className="rede-switch-local">abrindo…</span>}
                  </button>
                ))}
              </div>
            ))}
            {!filtradas.length && <div className="rede-switch-vazio">Nada encontrado.</div>}
          </div>
          {erro && <div className="rede-switch-erro">{erro}</div>}
          {rede.dono && (
            <button
              type="button"
              className="rede-switch-gerenciar"
              onClick={() => {
                setAberto(false);
                onGerenciar();
              }}
            >
              <Network size={15} aria-hidden="true" /> Gerenciar empresas e unidades
            </button>
          )}
        </div>
      )}
    </div>
  );
}
