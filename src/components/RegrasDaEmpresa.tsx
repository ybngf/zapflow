// Central › Regras: o padrão de cada empresa. O que está travado vale igual em todas as unidades
// dela; o resto cada unidade ajusta. Aqui também aparece quais unidades mudaram o quê.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Lock, LockOpen, RotateCcw, Search, Store } from 'lucide-react';
import { chamar } from '../lib/processos';

type AjusteEmpresa = {
  chave: string;
  nome: string;
  grupo: string;
  tipo: 'numero' | 'sim_nao';
  unidadeMedida: string | null;
  min: number | null;
  max: number | null;
  padrao: number | boolean;
  empresa: number | boolean | null;
  travado: boolean;
  unidades: { id: string; nome: string; valor: number | boolean; valendo: boolean }[];
};
type Empresa = { id: string; nome: string; cor: string; unidades: number };

const mostra = (a: { tipo: string; unidadeMedida: string | null }, v: number | boolean | null) =>
  v === null ? '—' : a.tipo === 'sim_nao' ? (v ? 'Sim' : 'Não') : `${v}${a.unidadeMedida ? ` ${a.unidadeMedida}` : ''}`;

export function RegrasDaEmpresa({ onToast }: { onToast?: (m: string) => void }) {
  const [empresas, setEmpresas] = useState<Empresa[] | null>(null);
  const [empresa, setEmpresa] = useState('');
  const [ajustes, setAjustes] = useState<AjusteEmpresa[] | null>(null);
  const [busca, setBusca] = useState('');
  const [so, setSo] = useState<'todas' | 'travadas' | 'mudadas'>('todas');
  const [area, setArea] = useState('');
  const [erro, setErro] = useState('');

  useEffect(() => {
    chamar<{ empresas: Empresa[] }>('/api/rede/regras').then(
      (r) => {
        setEmpresas(r.empresas);
        setEmpresa((e) => e || r.empresas[0]?.id || '');
      },
      (e) => setErro(e instanceof Error ? e.message : 'Falha ao carregar.')
    );
  }, []);
  const carregar = useCallback(async () => {
    if (!empresa) return;
    try {
      setAjustes((await chamar<{ ajustes: AjusteEmpresa[] }>(`/api/rede/regras/${empresa}`)).ajustes);
      setErro('');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    }
  }, [empresa]);
  useEffect(() => {
    setAjustes(null);
    void carregar();
  }, [carregar]);

  const salvar = async (a: AjusteEmpresa, valor: number | boolean | null, travado: boolean, ok: string) => {
    setErro('');
    try {
      setAjustes((await chamar<{ ajustes: AjusteEmpresa[] }>(`/api/rede/regras/${empresa}`, { method: 'PATCH', body: { [a.chave]: { valor, travado } } })).ajustes);
      onToast?.(ok);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };

  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (ajustes || []).filter(
      (a) => (!q || `${a.nome} ${a.grupo}`.toLowerCase().includes(q)) && (so === 'todas' || (so === 'travadas' ? a.travado : a.unidades.length > 0))
    );
  }, [ajustes, busca, so]);
  const grupos = [...new Set(visiveis.map((a) => a.grupo))];
  // Uma área por vez (índice à esquerda); procurando ou filtrando, mostra o que achou em todas.
  const todasAreas = [...new Set((ajustes || []).map((a) => a.grupo))];
  const areaAtual = todasAreas.includes(area) ? area : todasAreas[0] || '';
  const filtrando = Boolean(busca.trim()) || so !== 'todas';
  const mostrados = filtrando ? grupos : grupos.filter((g) => g === areaAtual);
  const emp = empresas?.find((e) => e.id === empresa);
  const nTravadas = (ajustes || []).filter((a) => a.travado).length;
  const nMudadas = (ajustes || []).filter((a) => a.unidades.length).length;

  if (!empresas) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;
  if (!empresas.length) return <p className="cab-vazio">Você não define regras de nenhuma empresa. Quem define é o dono ou o gestor da empresa.</p>;

  return (
    <div className="rge">
      <div className="rge-topo">
        {empresas.length > 1 && (
          <div className="rge-empresas" role="tablist" aria-label="Empresa">
            {empresas.map((e) => (
              <button key={e.id} type="button" role="tab" aria-selected={e.id === empresa} className={e.id === empresa ? 'active' : ''} onClick={() => setEmpresa(e.id)}>
                <i style={{ background: e.cor }} aria-hidden /> {e.nome} <small>{e.unidades} {e.unidades === 1 ? 'unidade' : 'unidades'}</small>
              </button>
            ))}
          </div>
        )}
        <div className="rge-resumo">
          <div><strong className="num">{nTravadas}</strong><span>travadas: valem igual em todas as unidades</span></div>
          <div><strong className="num">{nMudadas}</strong><span>com unidade que ajustou diferente</span></div>
          <div><strong className="num">{emp?.unidades ?? 0}</strong><span>{emp?.unidades === 1 ? 'unidade (as regras também podem ser mudadas lá dentro)' : 'unidades seguindo este padrão'}</span></div>
        </div>
        <div className="rge-filtros">
          <label className="rge-busca"><Search size={14} aria-hidden /><input className="input" placeholder="Procurar regra…" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>
          <div className="segmentado" role="tablist" aria-label="Mostrar">
            {(['todas', 'travadas', 'mudadas'] as const).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={so === k} className={so === k ? 'active' : ''} onClick={() => setSo(k)}>
                {{ todas: 'Todas', travadas: 'Travadas', mudadas: 'Mudadas nas unidades' }[k]}
              </button>
            ))}
          </div>
        </div>
      </div>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {!ajustes ? (
        <p className="cab-vazio">Carregando…</p>
      ) : (
        <div className="rge-corpo">
          <nav className="rge-indice" aria-label="Áreas das regras">
            {todasAreas.map((g) => {
              const da = ajustes.filter((a) => a.grupo === g);
              const trav = da.filter((a) => a.travado).length;
              const sel = !filtrando && g === areaAtual;
              return (
                <button
                  key={g}
                  type="button"
                  className={sel ? 'is-on' : ''}
                  aria-current={sel ? 'true' : undefined}
                  onClick={() => {
                    setArea(g);
                    setBusca('');
                    setSo('todas');
                  }}
                >
                  <span>{g}</span>
                  <small className="num">
                    {da.length}
                    {trav ? ` · ${trav} travada${trav > 1 ? 's' : ''}` : ''}
                  </small>
                </button>
              );
            })}
          </nav>
          <div className="rge-lista">
        {mostrados.map((g) => (
          <section key={g} className="rge-grupo">
            <h3>{g}</h3>
            <ul>
              {visiveis.filter((a) => a.grupo === g).map((a) => {
                const atual = a.empresa ?? a.padrao;
                return (
                  <li key={a.chave} className={a.travado ? 'travada' : ''}>
                    <div className="rge-texto">
                      <strong>{a.nome}</strong>
                      <small>
                        ZapFlow: {mostra(a, a.padrao)}
                        {a.empresa !== null && <> · empresa: <b>{mostra(a, a.empresa)}</b></>}
                      </small>
                      {a.unidades.length > 0 && (
                        <span className="rge-unidades">
                          <Store size={12} aria-hidden />
                          {a.unidades.map((u) => (
                            <em key={u.id} className={u.valendo ? '' : 'ignorada'} title={u.valendo ? 'A unidade ajustou e está valendo' : 'A unidade tinha ajustado, mas a trava da empresa vale por cima'}>
                              {u.nome}: {mostra(a, u.valor)}
                            </em>
                          ))}
                        </span>
                      )}
                    </div>
                    <div className="rge-controle">
                      {a.tipo === 'sim_nao' ? (
                        <button type="button" className={`rge-chave${atual ? ' ligada' : ''}`} role="switch" aria-checked={Boolean(atual)} aria-label={a.nome} onClick={() => salvar(a, !atual, a.travado, 'Padrão da empresa salvo.')}>
                          <i aria-hidden /> {atual ? 'Sim' : 'Não'}
                        </button>
                      ) : (
                        <input
                          key={`${empresa}-${String(atual)}`}
                          className="input rdt-num"
                          type="number"
                          min={a.min ?? undefined}
                          max={a.max ?? undefined}
                          defaultValue={Number(atual)}
                          aria-label={a.nome}
                          onBlur={(e) => Number(e.target.value) !== Number(atual) && salvar(a, Number(e.target.value), a.travado, 'Padrão da empresa salvo.')}
                        />
                      )}
                      <button
                        type="button"
                        className={`rge-trava${a.travado ? ' ativa' : ''}`}
                        aria-pressed={a.travado}
                        onClick={() => salvar(a, a.empresa ?? a.padrao, !a.travado, a.travado ? 'Destravada: as unidades podem ajustar.' : 'Travada: vale igual em todas as unidades.')}
                        title={a.travado ? 'Destravar: as unidades voltam a poder ajustar' : 'Travar: vale igual em todas as unidades'}
                      >
                        {a.travado ? <><Lock size={13} /> Travada</> : <><LockOpen size={13} /> Travar</>}
                      </button>
                      {a.empresa !== null && !a.travado && (
                        <button type="button" className="btn btn-quieto rdt-mini" onClick={() => salvar(a, null, false, 'Voltou ao padrão do ZapFlow.')} title="Tirar o padrão da empresa"><RotateCcw size={13} /></button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
          </div>
        </div>
      )}
      {ajustes && !visiveis.length && <p className="cab-vazio"><Building2 size={14} /> Nenhuma regra com esse filtro.</p>}
    </div>
  );
}
