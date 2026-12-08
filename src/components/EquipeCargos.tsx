import React, { useEffect, useState } from 'react';
import { BriefcaseBusiness, Eye, KeyRound, Pencil, Plus, ShieldCheck, Trash2, UserX, Users } from 'lucide-react';
import { Kpi, KpiGrade } from './ui/Kit';
import { chamarRede, iniciarVerComo, useEu, useRede, type Acao, type Alcance, type Permissoes } from '../lib/rede';
import { ICONES_DE_CARGO, IconeCargo } from './IconeCargo';

export type Cargo = {
  id: string;
  nome: string;
  icone: string;
  cor: string;
  descricao: string;
  criadoPor: string | null;
  /** Vazio: cargo da rede, vale em todas as empresas. */
  empresaId: string | null;
  empresa?: string | null;
  permissoes: Permissoes;
  pessoas: number;
};

const CORES = ['#16a34a', '#2563eb', '#9333ea', '#ea580c', '#db2777', '#0891b2', '#ca8a04', '#475569', '#dc2626', '#0f766e'];
const NOME_ACAO: Record<Acao, string> = { ver: 'Ver', criar: 'Criar', editar: 'Editar', apagar: 'Apagar' };

type Rascunho = Omit<Cargo, 'id' | 'criadoPor' | 'pessoas' | 'empresa'> & { id?: string };
// Os blocos da Minha mesa (mesmos ids de server/mesa.mjs).
const BLOCOS_MESA: { id: string; nome: string; exige?: string }[] = [
  { id: 'recepcao', nome: 'Recepção: quem vem hoje', exige: 'agenda' },
  { id: 'agenda', nome: 'Minha agenda de hoje' },
  { id: 'conversas', nome: 'Conversas esperando', exige: 'conversas' },
  { id: 'etapas', nome: 'Minhas etapas e prazos', exige: 'processos' },
  { id: 'propostas', nome: 'Propostas esperando o cliente', exige: 'propostas' },
  { id: 'comissoes', nome: 'Minhas comissões' },
  { id: 'caixa', nome: 'Caixa do dia', exige: 'financeiro' },
  { id: 'equipe', nome: 'Equipe hoje (precisa gerenciar equipe)' },
  { id: 'gargalos', nome: 'O que está travando a unidade', exige: 'processos' },
  { id: 'mural', nome: 'Mural de avisos' },
  { id: 'horas', nome: 'Minhas horas', exige: 'processos' },
  { id: 'vendas', nome: 'Vendas do mês e funil', exige: 'funil' },
  { id: 'cobranca', nome: 'Cobrança: quem deve e o que entra', exige: 'financeiro' },
  { id: 'atendimento', nome: 'Meu atendimento hoje', exige: 'conversas' },
];

const vazio = (empresaId: string | null, nivel = 5): Rascunho => ({ nome: '', icone: 'briefcase', cor: CORES[1], descricao: '', empresaId, permissoes: { modulos: { painel: ['ver'] }, especiais: [], cards: [], alcance: {}, nivel, verValores: true } });

const ALCANCES: { id: Alcance; nome: string; ajuda: string }[] = [
  { id: 'meus', nome: 'Só os meus', ajuda: 'Só o que é da pessoa: clientes da carteira dela, conversas que ela atende, processos que ela toca.' },
  { id: 'equipe', nome: 'Minha equipe', ajuda: 'O dela e o de quem está abaixo dela na hierarquia, nesta unidade.' },
  { id: 'unidade', nome: 'Unidade toda', ajuda: 'Tudo da unidade.' },
];
const NOME_ALCANCE: Record<Alcance, string> = { meus: 'Só os meus', equipe: 'Equipe', unidade: 'Unidade' };
/** Alcance que vale de fato (as ações especiais antigas ainda abrem a unidade). */
function alcanceEfetivo(p: Permissoes, mod: string): Alcance {
  if (mod === 'conversas') return p.especiais.includes('ver_todas_conversas') ? 'unidade' : p.alcance?.conversas === 'equipe' ? 'equipe' : 'meus';
  if (mod === 'clientes' && p.especiais.includes('ver_toda_carteira')) return 'unidade';
  return p.alcance?.[mod] || 'unidade';
}

export function useCargos(soDaUnidade = false) {
  const [cargos, setCargos] = useState<Cargo[]>([]);
  const recarregar = async () => {
    const r = await fetch(`/api/rede/cargos${soDaUnidade ? '?escopo=unidade' : ''}`);
    if (r.ok) setCargos((await r.json()).cargos || []);
  };
  useEffect(() => {
    recarregar().catch(() => {});
  }, []);
  return { cargos, recarregar };
}

export function EquipeCargos({ cargos, recarregar, onToast, soDaUnidade = false }: { cargos: Cargo[]; recarregar: () => Promise<void>; onToast: (m: string) => void; soDaUnidade?: boolean }) {
  const eu = useEu();
  const rede = useRede();
  // Para quais empresas esta pessoa pode criar cargo (dentro da unidade, só a empresa dela).
  const empresaAtual = rede.empresaAtual?.id || null;
  const empresasDoCargo = rede.empresas.filter((e) =>
    soDaUnidade ? e.id === empresaAtual : eu.dono || e.unidades.some((u) => eu.unidadesGeridas.includes(u.id))
  );
  const padraoEmpresa = soDaUnidade || !eu.dono ? empresasDoCargo[0]?.id || null : null;
  // Grupos: os da rede primeiro, depois cada empresa.
  const grupos = [
    { id: '', titulo: 'Da rede', sub: 'Valem em todas as empresas. Só o dono cria e muda.', itens: cargos.filter((c) => !c.empresaId) },
    ...rede.empresas
      .map((e) => ({ id: e.id, titulo: e.nome, sub: 'Valem só nas unidades desta empresa.', itens: cargos.filter((c) => c.empresaId === e.id) }))
      .filter((g) => g.itens.length),
  ];
  const cat = eu.catalogo;
  const [editando, setEditando] = useState<Rascunho | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  if (!cat) return null;

  const podeMexer = (c: Cargo) => eu.dono || (Boolean(c.empresaId) && c.criadoPor === eu.pessoa?.id);
  const comAlcance = new Set(cat.modulosComAlcance || []);
  const nivelMax = cat.nivelMax || 9;
  // Quem não é dono só cria cargo abaixo do próprio nível.
  const meuNivel = eu.dono ? 0 : eu.permissoes.nivel ?? 1;

  function mudarAlcance(mod: string, a: Alcance) {
    if (!editando) return;
    const alcance = { ...(editando.permissoes.alcance || {}) };
    if (a === 'unidade') delete alcance[mod];
    else alcance[mod] = a;
    let especiais = editando.permissoes.especiais;
    // Escolher um alcance menor em Conversas/Clientes desliga a ação sensível que abria tudo.
    if (mod === 'conversas' && a !== 'unidade') especiais = especiais.filter((x) => x !== 'ver_todas_conversas');
    if (mod === 'conversas' && a === 'unidade' && !especiais.includes('ver_todas_conversas')) especiais = [...especiais, 'ver_todas_conversas'];
    if (mod === 'clientes' && a !== 'unidade') especiais = especiais.filter((x) => x !== 'ver_toda_carteira');
    setEditando({ ...editando, permissoes: { ...editando.permissoes, alcance, especiais } });
  }

  function alternarAcao(mod: string, acao: Acao) {
    if (!editando) return;
    const atuais = editando.permissoes.modulos[mod] || [];
    let novas: Acao[];
    if (atuais.includes(acao)) {
      // Tirar "ver" tira tudo do módulo: sem ver, não dá para criar nem editar.
      novas = acao === 'ver' ? [] : atuais.filter((a) => a !== acao);
    } else {
      novas = cat!.acoes.filter((a) => atuais.includes(a) || a === acao || a === 'ver');
    }
    const modulos = { ...editando.permissoes.modulos };
    if (novas.length) modulos[mod] = novas;
    else delete modulos[mod];
    setEditando({ ...editando, permissoes: { ...editando.permissoes, modulos } });
  }

  function alternarMesa(id: string) {
    if (!editando) return;
    const lista = editando.permissoes.mesa || [];
    setEditando({ ...editando, permissoes: { ...editando.permissoes, mesa: lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id] } });
  }

  function alternarLista(campo: 'especiais' | 'cards', id: string) {
    if (!editando) return;
    const lista = editando.permissoes[campo];
    setEditando({ ...editando, permissoes: { ...editando.permissoes, [campo]: lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id] } });
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!editando) return;
    setOcupado(true);
    setErro('');
    try {
      const corpo = { nome: editando.nome, icone: editando.icone, cor: editando.cor, descricao: editando.descricao, permissoes: editando.permissoes, ...(editando.id ? {} : { empresaId: editando.empresaId }) };
      if (editando.id) await chamarRede(`/api/rede/cargos/${editando.id}`, 'PATCH', corpo);
      else await chamarRede('/api/rede/cargos', 'POST', corpo);
      await recarregar();
      onToast(editando.id ? 'Cargo atualizado.' : 'Cargo criado.');
      setEditando(null);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  // "Ver como" o cargo: abre a tela de uma pessoa que tem este cargo (e que eu posso ver).
  async function verComoCargo(c: Cargo) {
    setErro('');
    try {
      const r = await fetch('/api/rede/pessoas');
      const pessoas: { id: string; ativo: boolean; dono: boolean; editavel: boolean; acessos: { cargoId: string }[] }[] = (await r.json()).pessoas || [];
      const p = pessoas.find((x) => x.ativo && !x.dono && x.editavel && x.acessos.some((a) => a.cargoId === c.id));
      if (!p) throw new Error(`Ninguém com o cargo "${c.nome}" que você possa ver.`);
      await iniciarVerComo(p.id);
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  async function apagar(c: Cargo) {
    setErro('');
    try {
      await chamarRede(`/api/rede/cargos/${c.id}`, 'DELETE');
      await recarregar();
      onToast(`Cargo "${c.nome}" apagado.`);
    } catch (err) {
      setErro((err as Error).message);
    }
  }

  return (
    <div className="pg-corpo">
      <div className="pg-barra">
        <span className="cg-legenda" aria-label="Legenda">
          <span className="cg-perm n-1"><i aria-hidden><b /><b /><b /></i>só vê</span>
          <span className="cg-perm n-2"><i aria-hidden><b /><b /><b /></i>cria e edita</span>
          <span className="cg-perm n-3"><i aria-hidden><b /><b /><b /></i>também apaga</span>
        </span>
        {!editando && (
          <button className="pg-btn is-primario" type="button" onClick={() => setEditando(vazio(padraoEmpresa, Math.min(nivelMax, Math.max(5, meuNivel + 1))))}>
            <Plus size={15} /> Novo cargo
          </button>
        )}
      </div>
      {erro && (
        <div className="pg-erro" role="alert">
          <span>{erro}</span>
        </div>
      )}

      {editando && (
        <form className="pg-form" onSubmit={salvar}>
          <div className="cargo-cabeca">
            <IconeCargo icone={editando.icone} cor={editando.cor} tamanho={48} />
            <div className="rede-form-grade" style={{ flex: 1 }}>
              <label className="rede-campo rede-campo-2">
                <span>Nome do cargo</span>
                <input className="input" autoFocus value={editando.nome} placeholder="Ex.: Recepção" onChange={(e) => setEditando({ ...editando, nome: e.target.value })} />
              </label>
              <label className="rede-campo rede-campo-2">
                <span>Vale para</span>
                {editando.id ? (
                  <input className="input" disabled value={editando.empresaId ? rede.empresas.find((e) => e.id === editando.empresaId)?.nome || 'Empresa' : 'Toda a rede'} />
                ) : (
                  <select className="input" value={editando.empresaId || ''} onChange={(e) => setEditando({ ...editando, empresaId: e.target.value || null })}>
                    {eu.dono && <option value="">Toda a rede (todas as empresas)</option>}
                    {empresasDoCargo.map((e) => (
                      <option key={e.id} value={e.id}>
                        Só {e.nome}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <label className="rede-campo rede-campo-2">
                <span>Descrição</span>
                <input className="input" value={editando.descricao} placeholder="O que essa pessoa faz" onChange={(e) => setEditando({ ...editando, descricao: e.target.value })} />
              </label>
            </div>
          </div>

          <div className="rede-campo rede-campo-largo">
            <span>Ícone</span>
            <div className="cargo-icones" role="radiogroup" aria-label="Ícone do cargo">
              {cat.icones.map((nome) => {
                const Icone = ICONES_DE_CARGO[nome];
                if (!Icone) return null;
                return (
                  <button
                    key={nome}
                    type="button"
                    role="radio"
                    aria-checked={editando.icone === nome}
                    aria-label={nome}
                    className={`cargo-icone-op ${editando.icone === nome ? 'on' : ''}`}
                    onClick={() => setEditando({ ...editando, icone: nome })}
                  >
                    <Icone size={18} />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="rede-campo rede-campo-largo">
            <span>Cor</span>
            <div className="rede-cores" role="radiogroup" aria-label="Cor do cargo">
              {CORES.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={editando.cor === c} aria-label={c} className={`rede-cor ${editando.cor === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setEditando({ ...editando, cor: c })} />
              ))}
            </div>
          </div>

          <h4>Hierarquia e valores</h4>
          <div className="cg-hier">
            <label className="cg-hier-nivel">
              <span>Nível</span>
              <select className="input" value={editando.permissoes.nivel ?? 5} onChange={(e) => setEditando({ ...editando, permissoes: { ...editando.permissoes, nivel: Number(e.target.value) } })}>
                {Array.from({ length: nivelMax }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n} disabled={n <= meuNivel}>
                    {n}
                    {n === 1 ? ' · topo' : n === nivelMax ? ' · base' : ''}
                    {n <= meuNivel ? ' (acima de você)' : ''}
                  </option>
                ))}
              </select>
              <small>1 é o topo. Quem tem este cargo só gerencia pessoas e cargos de nível abaixo, e "Minha equipe" é quem está abaixo dele.</small>
            </label>
            <label className="cg-hier-valor">
              <input type="checkbox" checked={editando.permissoes.verValores !== false} onChange={(e) => setEditando({ ...editando, permissoes: { ...editando.permissoes, verValores: e.target.checked } })} />
              <span>
                <b>Vê valores em R$</b>
                <small>Desligado: vê pedidos, propostas e contratos, mas os valores saem em branco (também na API).</small>
              </span>
            </label>
          </div>

          <h4>O que este cargo pode fazer, e de quem</h4>
          <div className="cargo-matriz-rolagem">
            <table className="cargo-matriz">
              <thead>
                <tr>
                  <th scope="col">Módulo</th>
                  {cat.acoes.map((a) => (
                    <th key={a} scope="col">
                      {NOME_ACAO[a]}
                    </th>
                  ))}
                  <th scope="col" className="cg-th-alc" title={ALCANCES.map((a) => `${a.nome}: ${a.ajuda}`).join('\n')}>
                    Vê de quem
                  </th>
                </tr>
              </thead>
              <tbody>
                {cat.modulos.map((m) => (
                  <tr key={m.id}>
                    <th scope="row">{m.nome}</th>
                    {cat.acoes.map((a) => (
                      <td key={a}>
                        <input
                          type="checkbox"
                          aria-label={`${NOME_ACAO[a]} em ${m.nome}`}
                          checked={Boolean(editando.permissoes.modulos[m.id]?.includes(a))}
                          onChange={() => alternarAcao(m.id, a)}
                        />
                      </td>
                    ))}
                    <td className="cg-td-alc">
                      {comAlcance.has(m.id) && editando.permissoes.modulos[m.id]?.includes('ver') ? (
                        <span className="cg-seg" role="radiogroup" aria-label={`De quem vê em ${m.nome}`}>
                          {ALCANCES.map((a) => (
                            <button
                              key={a.id}
                              type="button"
                              role="radio"
                              title={a.ajuda}
                              aria-checked={alcanceEfetivo(editando.permissoes, m.id) === a.id}
                              className={alcanceEfetivo(editando.permissoes, m.id) === a.id ? 'on' : ''}
                              onClick={() => mudarAlcance(m.id, a.id)}
                            >
                              {NOME_ALCANCE[a.id]}
                            </button>
                          ))}
                        </span>
                      ) : (
                        <span className="cg-alc-fixo">{editando.permissoes.modulos[m.id]?.includes('ver') ? 'Unidade' : ''}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h4>Ações sensíveis</h4>
          <div className="cargo-checks">
            {cat.especiais.map((e) => (
              <label key={e.id} className="rede-check">
                <input type="checkbox" checked={editando.permissoes.especiais.includes(e.id)} onChange={() => alternarLista('especiais', e.id)} />
                <span>{e.nome}</span>
              </label>
            ))}
          </div>

          <h4>Cards do painel</h4>
          <div className="cargo-checks">
            {cat.cards.map((c) => {
              const semModulo = c.exige && !editando.permissoes.modulos[c.exige]?.includes('ver');
              return (
                <label key={c.id} className="rede-check" title={semModulo ? 'Este card só aparece se o cargo também puder ver o módulo dele.' : undefined}>
                  <input type="checkbox" checked={editando.permissoes.cards.includes(c.id)} onChange={() => alternarLista('cards', c.id)} />
                  <span>
                    {c.nome}
                    {semModulo && <small className="cargo-aviso"> (precisa ver {cat.modulos.find((m) => m.id === c.exige)?.nome})</small>}
                  </span>
                </label>
              );
            })}
          </div>

          <h4>Minha mesa (tela inicial)</h4>
          <p className="cargo-ajuda">O que aparece primeiro para quem tem este cargo, nesta ordem. Nada marcado: o ZapFlow escolhe pelo que o cargo faz (recepção, vendas, financeiro, gestão…).</p>
          <div className="cargo-checks cargo-mesa">
            {BLOCOS_MESA.map((b) => {
              const lista = editando.permissoes.mesa || [];
              const pos = lista.indexOf(b.id);
              const semModulo = b.exige && !editando.permissoes.modulos[b.exige]?.includes('ver');
              return (
                <label key={b.id} className="rede-check" title={semModulo ? 'Só aparece se o cargo também puder ver o módulo.' : undefined}>
                  <input type="checkbox" checked={pos >= 0} onChange={() => alternarMesa(b.id)} />
                  <span>
                    {pos >= 0 && <b className="cargo-ordem">{pos + 1}</b>}
                    {b.nome}
                    {semModulo && <small className="cargo-aviso"> (precisa ver {cat.modulos.find((m) => m.id === b.exige)?.nome})</small>}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="pg-form-acoes">
            <button className="pg-btn" type="button" onClick={() => setEditando(null)}>
              Cancelar
            </button>
            <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
              {editando.id ? 'Salvar cargo' : 'Criar cargo'}
            </button>
          </div>
        </form>
      )}

      {!editando && (
        <KpiGrade>
          <Kpi destaque icon={BriefcaseBusiness} rotulo="Cargos" valor={cargos.length} sub={`${cargos.filter((c) => !c.empresaId).length} da rede · ${cargos.filter((c) => c.empresaId).length} de empresa`} />
          <Kpi icon={Users} rotulo="Pessoas com cargo" valor={cargos.reduce((t, c) => t + c.pessoas, 0)} />
          <Kpi icon={ShieldCheck} rotulo="Podem apagar algo" valor={cargos.filter((c) => Object.values(c.permissoes.modulos).some((a) => a.includes('apagar'))).length} sub="cargo(s) com permissão de apagar" />
          <Kpi icon={UserX} rotulo="Sem ninguém" valor={cargos.filter((c) => !c.pessoas).length} sub="cargo(s) sem pessoa" />
        </KpiGrade>
      )}

      {grupos.map((g) => (
        <section key={g.id || 'rede'} className="cg-grupo" aria-label={g.titulo}>
          <header className="cg-grupo-cab">
            <h3>{g.titulo}</h3>
            <span>{g.sub}</span>
          </header>
          <div className="cg-grade">
            {[...g.itens].sort((a, b) => (a.permissoes.nivel ?? 5) - (b.permissoes.nivel ?? 5) || a.nome.localeCompare(b.nome)).map((c) => {
              const mods = Object.entries(c.permissoes.modulos);
              const nivel = (a: string[]) => (a.includes('apagar') ? 3 : a.includes('editar') || a.includes('criar') ? 2 : 1);
              return (
                <article key={c.id} className="cg-card" style={{ ['--cg' as string]: c.cor }}>
                  <header className="cg-card-cab">
                    <IconeCargo icone={c.icone} cor={c.cor} tamanho={40} />
                    <span className="cg-card-tit">
                      <strong>{c.nome}</strong>
                      <small>{c.descricao || 'Sem descrição'}</small>
                    </span>
                    <span className="cg-nivel" title="Nível na hierarquia (1 é o topo)">N{c.permissoes.nivel ?? 5}</span>
                  </header>
                  <div className="cg-como">
                    {(() => {
                      const restritos = mods.filter(([m]) => comAlcance.has(m) && alcanceEfetivo(c.permissoes, m) !== 'unidade');
                      return restritos.length ? (
                        <span>
                          Vê só {restritos.every(([m]) => alcanceEfetivo(c.permissoes, m) === 'meus') ? 'o seu' : 'o seu e da equipe'} em{' '}
                          {restritos.map(([m]) => cat.modulos.find((x) => x.id === m)?.nome || m).join(', ')}
                        </span>
                      ) : (
                        <span>Vê a unidade toda</span>
                      );
                    })()}
                    {c.permissoes.verValores === false && <span className="cg-sem-rs">sem R$</span>}
                  </div>
                  <div className="cg-perms" title={mods.map(([m, a]) => `${cat.modulos.find((x) => x.id === m)?.nome || m}: ${a.map((x) => NOME_ACAO[x]).join(', ')}`).join('\n')}>
                    {mods.slice(0, 8).map(([m, a]) => (
                      <span key={m} className={`cg-perm n-${nivel(a)}`}>
                        <i aria-hidden><b /><b /><b /></i>
                        {cat.modulos.find((x) => x.id === m)?.nome || m}
                      </span>
                    ))}
                    {mods.length > 8 && <span className="cg-perm is-mais">+{mods.length - 8}</span>}
                    {!mods.length && <span className="cg-vazio">Nenhum módulo liberado</span>}
                  </div>
                  <footer className="cg-card-pe">
                    <span className="cg-meta">
                      <Users size={13} aria-hidden /> <b className="num">{c.pessoas}</b> {c.pessoas === 1 ? 'pessoa' : 'pessoas'}
                      {c.permissoes.especiais.length > 0 && (
                        <>
                          <KeyRound size={13} aria-hidden /> <b className="num">{c.permissoes.especiais.length}</b> especiais
                        </>
                      )}
                    </span>
                    {(podeMexer(c) || c.pessoas > 0) && (
                      <span className="cg-acoes">
                        {c.pessoas > 0 && (eu.dono || eu.gerenciaEquipe) && (
                          <button className="pg-icone" type="button" aria-label={`Ver como ${c.nome}`} title="Ver como alguém deste cargo (só leitura)" onClick={() => verComoCargo(c)}>
                            <Eye size={15} />
                          </button>
                        )}
                        {podeMexer(c) && (
                          <>
                        <button className="pg-icone" type="button" aria-label={`Editar ${c.nome}`} title="Editar cargo" onClick={() => setEditando({ id: c.id, nome: c.nome, icone: c.icone, cor: c.cor, descricao: c.descricao, empresaId: c.empresaId, permissoes: { alcance: {}, nivel: 5, verValores: true, ...c.permissoes } })}>
                          <Pencil size={15} />
                        </button>
                        <button className="pg-icone" type="button" aria-label={`Apagar ${c.nome}`} disabled={c.pessoas > 0} title={c.pessoas > 0 ? 'Em uso: troque o cargo dessas pessoas antes.' : 'Apagar cargo'} onClick={() => apagar(c)}>
                          <Trash2 size={15} />
                        </button>
                          </>
                        )}
                      </span>
                    )}
                  </footer>
                </article>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
