import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, BriefcaseBusiness, Eye, Building2, Download, LogIn, Pencil, Plus, Search, UserCheck, UserPlus, UserX, UsersRound, X } from 'lucide-react';
import { Avatar, Distribuicao, Kpi, KpiGrade, Painel } from './ui/Kit';
import { Desligamento } from './Desligamento';
import { abrirUnidade, carregarEu, carregarRede, chamarRede, iniciarVerComo, useEu, useRede, type Empresa, type Unidade } from '../lib/rede';
import { EquipeCargos, useCargos, type Cargo } from './EquipeCargos';
import { IconeCargo } from './IconeCargo';
import { buscarCep, digitosDoCep, mascaraCep, podeTrocar, type EnderecoDoCep } from '../lib/cep';
import { AuditoriaRede } from './AuditoriaRede';
import { AssistentePadroes } from './ConexoesDaEmpresa';

type Props = { onToast: (msg: string) => void; secao: 'empresas' | 'pessoas' | 'cargos' | 'auditoria'; /** Dentro da unidade: só a equipe e a auditoria dela. */ soDaUnidade?: boolean };

type Pessoa = {
  id: string;
  nome: string;
  email: string;
  dono: boolean;
  ativo: boolean;
  editavel: boolean;
  acessos: Acesso[];
};
type Acesso = { tipo: 'empresa' | 'unidade'; alvoId: string; cargoId: string | null };

const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
// Cores das empresas são dado (identificam cada empresa no mapa e na troca de unidade).
const CORES = ['#16a34a', '#2563eb', '#9333ea', '#ea580c', '#db2777', '#0891b2', '#ca8a04', '#475569'];

type FormUnidade = { nome: string; cep: string; endereco: string; cidade: string; uf: string; raioKm: string; copiarDe: string };
const unidadeVazia: FormUnidade = { nome: '', cep: '', endereco: '', cidade: '', uf: '', raioKm: '10', copiarDe: '' };

function CamposUnidade({ v, set, unidades, comCopia }: { v: FormUnidade; set: (v: FormUnidade) => void; unidades?: Unidade[]; comCopia?: boolean }) {
  // CEP com 8 dígitos: preenche endereço, cidade e UF (só o que está vazio ou veio do CEP anterior).
  const atual = useRef({ v, set });
  atual.current = { v, set };
  const doCep = useRef<(EnderecoDoCep & { cep: string }) | null>(null);
  const [cepAviso, setCepAviso] = useState<{ tipo: 'buscando' | 'ok' | 'erro'; texto: string } | null>(null);
  async function mudarCep(valor: string) {
    const cep = mascaraCep(valor);
    set({ ...v, cep });
    const d = digitosDoCep(cep);
    if (d.length !== 8) return setCepAviso(null);
    if (doCep.current?.cep === d) return;
    setCepAviso({ tipo: 'buscando', texto: 'Buscando o endereço…' });
    try {
      const e = await buscarCep(d);
      const antes = doCep.current;
      doCep.current = { ...e, cep: d };
      const { v: agora, set: gravar } = atual.current;
      if (digitosDoCep(agora.cep) !== d) return;
      gravar({
        ...agora,
        endereco: e.endereco && podeTrocar(agora.endereco, antes?.endereco) ? e.endereco : agora.endereco,
        cidade: e.cidade && podeTrocar(agora.cidade, antes?.cidade) ? e.cidade : agora.cidade,
        uf: e.uf && UFS.includes(e.uf) && podeTrocar(agora.uf, antes?.uf) ? e.uf : agora.uf,
      });
      setCepAviso({ tipo: 'ok', texto: [e.cidade, e.uf].filter(Boolean).join(' / ') || 'CEP encontrado' });
    } catch (err) {
      setCepAviso({ tipo: 'erro', texto: err instanceof Error ? err.message : 'Não achei esse CEP.' });
    }
  }
  return (
    <div className="rede-form-grade">
      <label className="rede-campo rede-campo-3">
        <span>Nome da unidade</span>
        <input className="input" value={v.nome} placeholder="Ex.: Savassi" onChange={(e) => set({ ...v, nome: e.target.value })} />
      </label>
      <label className="rede-campo">
        <span>CEP</span>
        <input className="input mono" inputMode="numeric" autoComplete="postal-code" value={v.cep} placeholder="00000-000" onChange={(e) => mudarCep(e.target.value)} />
        {cepAviso && <small className={`cli360-cep-status ${cepAviso.tipo}`} aria-live="polite">{cepAviso.texto}</small>}
      </label>
      <label className="rede-campo rede-campo-largo">
        <span>Endereço</span>
        <input className="input" value={v.endereco} placeholder="Rua, número, bairro" onChange={(e) => set({ ...v, endereco: e.target.value })} />
      </label>
      <label className="rede-campo rede-campo-2">
        <span>Cidade</span>
        <input className="input" value={v.cidade} onChange={(e) => set({ ...v, cidade: e.target.value })} />
      </label>
      <label className="rede-campo">
        <span>UF</span>
        <select className="input" value={v.uf} onChange={(e) => set({ ...v, uf: e.target.value })}>
          <option value="">—</option>
          {UFS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </label>
      <label className="rede-campo">
        <span>Raio (km)</span>
        <input className="input mono" inputMode="decimal" value={v.raioKm} onChange={(e) => set({ ...v, raioKm: e.target.value })} />
      </label>
      {comCopia && unidades && (
        <label className="rede-campo rede-campo-largo">
          <span>Começar com a configuração de</span>
          <select className="input" value={v.copiarDe} onChange={(e) => set({ ...v, copiarDe: e.target.value })}>
            <option value="">Nada (unidade em branco)</option>
            {unidades.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome}
              </option>
            ))}
          </select>
          <small>Copia perfil da empresa, etapas do funil, agentes, fluxos e modelos de documento. Senhas, tokens e conexões não são copiados.</small>
        </label>
      )}
    </div>
  );
}

function corpoUnidade(v: FormUnidade) {
  return { nome: v.nome, cep: v.cep, endereco: v.endereco, cidade: v.cidade, uf: v.uf, raioKm: Number(v.raioKm.replace(',', '.')) || 10 };
}

export function RedeModule({ onToast, secao, soDaUnidade = false }: Props) {
  const rede = useRede();
  const eu = useEu();
  const { cargos, recarregar: recarregarCargos } = useCargos(soDaUnidade);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [assistente, setAssistente] = useState<{ empresaId: string; empresaNome: string; origemId: string } | null>(null);
  const [erro, setErro] = useState('');
  const [novaEmpresa, setNovaEmpresa] = useState<null | { nome: string; segmento: string; cor: string; unidade: FormUnidade }>(null);
  const [novaUnidadeEm, setNovaUnidadeEm] = useState<string>('');
  const [formUnidade, setFormUnidade] = useState<FormUnidade>(unidadeVazia);
  const [editando, setEditando] = useState<null | { id: string; v: FormUnidade }>(null);
  const [editandoEmpresa, setEditandoEmpresa] = useState<null | { id: string; nome: string; segmento: string; cor: string }>(null);
  const [novaPessoa, setNovaPessoa] = useState<null | { nome: string; email: string; senha: string; acessos: Pessoa['acessos'] }>(null);
  const [acessosDe, setAcessosDe] = useState<null | { id: string; acessos: Pessoa['acessos'] }>(null);
  const [desligarDe, setDesligarDe] = useState<string | null>(null);
  const [busca, setBusca] = useState('');

  const todasUnidades = useMemo(() => rede.empresas.flatMap((e) => e.unidades), [rede.empresas]);
  const nomeDoAlvo = (a: Pessoa['acessos'][number]) =>
    a.tipo === 'empresa' ? `${rede.empresas.find((e) => e.id === a.alvoId)?.nome || '?'} · todas as unidades` : todasUnidades.find((u) => u.id === a.alvoId)?.nome || '?';

  async function recarregarPessoas() {
    const r = await fetch(`/api/rede/pessoas${soDaUnidade ? '?escopo=unidade' : ''}`);
    if (r.ok) setPessoas((await r.json()).pessoas || []);
  }

  useEffect(() => {
    carregarRede().catch(() => {});
    carregarEu().catch(() => {});
    recarregarPessoas().catch(() => {});
  }, []);

  async function agir(fn: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    setErro('');
    try {
      await fn();
      await carregarRede();
      onToast(ok);
      return true;
    } catch (e) {
      setErro((e as Error).message);
      return false;
    } finally {
      setOcupado(false);
    }
  }

  if (!rede.carregado || !eu.carregado) return <div className="pg-vazio">Carregando…</div>;
  // Gestor só oferece as unidades que gerencia; o dono oferece todas.
  // Dentro da unidade, a pessoa nova entra nesta unidade; o resto é na Central.
  const empresasParaAcesso = (
    rede.dono ? rede.empresas : rede.empresas.map((e) => ({ ...e, unidades: e.unidades.filter((u) => eu.unidadesGeridas.includes(u.id)) }))
  )
    .map((e) => (soDaUnidade ? { ...e, unidades: e.unidades.filter((u) => u.id === rede.unidadeAtual?.id) } : e))
    .filter((e) => e.unidades.length);
  const cargoPorId = (id: string | null) => cargos.find((c) => c.id === id);
  const avisoErro = erro && (
    <div className="pg-erro" role="alert">
      <span>{erro}</span>
      <button type="button" onClick={() => setErro('')} aria-label="Fechar aviso">
        <X size={14} />
      </button>
    </div>
  );

  if (secao === 'cargos') return <EquipeCargos cargos={cargos} recarregar={recarregarCargos} onToast={onToast} soDaUnidade={soDaUnidade} />;
  if (secao === 'auditoria') return <AuditoriaRede pessoas={pessoas} unidades={todasUnidades} unidadeFixa={soDaUnidade ? rede.unidadeAtual?.id : undefined} />;

  if (secao === 'pessoas') {
    const t = busca.trim().toLowerCase();
    const lista = pessoas.filter((p) => !t || p.nome.toLowerCase().includes(t) || p.email.toLowerCase().includes(t));
    const ativas = pessoas.filter((p) => p.ativo).length;
    const porCargo = new Map<string, number>();
    const cobertas = new Set<string>();
    for (const p of pessoas.filter((x) => x.ativo && !x.dono))
      for (const a of p.acessos) {
        const nomeC = cargoPorId(a.cargoId)?.nome || 'Sem cargo';
        porCargo.set(nomeC, (porCargo.get(nomeC) || 0) + 1);
        if (a.tipo === 'empresa') rede.empresas.find((e) => e.id === a.alvoId)?.unidades.forEach((u) => cobertas.add(u.id));
        else cobertas.add(a.alvoId);
      }
    const semAcesso = pessoas.filter((p) => p.ativo && !p.dono && !p.acessos.length).length;
    const donos = pessoas.filter((p) => p.dono).length;
    return (
      <div className="pg-corpo">
        <KpiGrade min={190}>
          <Kpi icon={UsersRound} destaque rotulo="Pessoas ativas" valor={ativas} sub={`${pessoas.length - ativas} desativada(s) · ${donos} dono(s)`} />
          <Kpi icon={Building2} rotulo="Unidades com equipe" valor={`${cobertas.size}/${todasUnidades.filter((u) => u.status === 'ativa').length}`} meta={todasUnidades.length ? cobertas.size / Math.max(1, todasUnidades.filter((u) => u.status === 'ativa').length) : null} sub="têm pelo menos uma pessoa" />
          <Kpi icon={BriefcaseBusiness} rotulo="Cargos em uso" valor={porCargo.size} sub={`${cargos.length} cargo(s) criados`} />
          <Kpi icon={UserX} tom={semAcesso ? 'alerta' : 'ok'} rotulo="Sem acesso" valor={semAcesso} sub={semAcesso ? 'ativas, mas sem unidade' : 'todo mundo tem onde entrar'} />
        </KpiGrade>
        {porCargo.size > 0 && (
          <Painel icon={BriefcaseBusiness} titulo="Equipe por cargo" sub="Quantos acessos cada cargo tem na rede">
            <Distribuicao partes={[...porCargo.entries()].sort((a, b) => b[1] - a[1]).map(([rotulo, valor], i) => ({ rotulo, valor, tom: (['escuro', 'info', 'roxo', 'ok', 'sol', 'rosa', 'alerta'] as const)[i % 7] }))} />
          </Painel>
        )}
        <div className="pg-barra">
          <label className="pg-busca">
            <Search size={14} aria-hidden />
            <input type="search" placeholder={`Buscar entre ${pessoas.length} ${pessoas.length === 1 ? 'pessoa' : 'pessoas'}`} value={busca} onChange={(e) => setBusca(e.target.value)} />
          </label>
          <span className="pg-conta">{ativas} {ativas === 1 ? 'ativa' : 'ativas'}</span>
          {!novaPessoa && (
            <button className="pg-btn is-primario" type="button" onClick={() => setNovaPessoa({ nome: '', email: '', senha: '', acessos: [] })}>
              <UserPlus size={15} /> Nova pessoa
            </button>
          )}
        </div>
        {avisoErro}

        {novaPessoa && (
          <form
            className="pg-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await agir(() => chamarRede('/api/rede/pessoas', 'POST', novaPessoa), 'Pessoa criada. Passe o e-mail e a senha provisória para ela.');
              if (ok) {
                setNovaPessoa(null);
                recarregarPessoas();
              }
            }}
          >
            <h3>Nova pessoa</h3>
            <div className="rede-form-grade">
              <label className="rede-campo">
                <span>Nome</span>
                <input className="input" autoFocus value={novaPessoa.nome} onChange={(e) => setNovaPessoa({ ...novaPessoa, nome: e.target.value })} />
              </label>
              <label className="rede-campo rede-campo-2">
                <span>E-mail de login</span>
                <input className="input" type="email" value={novaPessoa.email} onChange={(e) => setNovaPessoa({ ...novaPessoa, email: e.target.value })} />
              </label>
              <label className="rede-campo">
                <span>Senha provisória</span>
                <input className="input mono" value={novaPessoa.senha} placeholder="8+ caracteres, letra e número" onChange={(e) => setNovaPessoa({ ...novaPessoa, senha: e.target.value })} />
              </label>
            </div>
            <EscolhaDeAcessos empresas={empresasParaAcesso} cargos={cargos} podeEmpresa={rede.dono} valor={novaPessoa.acessos} mudar={(acessos) => setNovaPessoa({ ...novaPessoa, acessos })} />
            <div className="pg-form-acoes">
              <button className="pg-btn" type="button" onClick={() => setNovaPessoa(null)}>
                Cancelar
              </button>
              <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
                Criar pessoa
              </button>
            </div>
          </form>
        )}

        <div className="pg-tabela" role="table" aria-label="Pessoas">
          <div className="pg-linha is-cabeca" role="row">
            <span role="columnheader">Pessoa</span>
            <span role="columnheader">Onde trabalha</span>
            <span role="columnheader">Situação</span>
            <span role="columnheader" className="pg-sr">Ações</span>
          </div>
          {lista.map((p) =>
            desligarDe === p.id ? (
              <Desligamento
                key={p.id}
                pessoaId={p.id}
                onCancelar={() => setDesligarDe(null)}
                onFeito={(msg) => {
                  setDesligarDe(null);
                  onToast(msg);
                  recarregarPessoas();
                }}
              />
            ) : acessosDe?.id === p.id ? (
              <form
                key={p.id}
                className="pg-linha-edicao"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await agir(() => chamarRede(`/api/rede/pessoas/${p.id}/acessos`, 'PUT', { acessos: acessosDe.acessos }), `Acessos de ${p.nome} salvos.`);
                  if (ok) {
                    setAcessosDe(null);
                    recarregarPessoas();
                  }
                }}
              >
                <strong>Acessos de {p.nome}</strong>
                <EscolhaDeAcessos empresas={empresasParaAcesso} cargos={cargos} podeEmpresa={rede.dono} valor={acessosDe.acessos} mudar={(acessos) => setAcessosDe({ id: p.id, acessos })} />
                <div className="pg-form-acoes">
                  <button className="pg-btn" type="button" onClick={() => setAcessosDe(null)}>
                    Cancelar
                  </button>
                  <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
                    Salvar acessos
                  </button>
                </div>
              </form>
            ) : (
              <div key={p.id} className={`pg-linha ${p.ativo ? '' : 'is-apagada'}`} role="row">
                <span role="cell" className="pg-pessoa">
                  <Avatar nome={p.nome} tamanho={38} />
                  <span>
                    <strong>{p.nome}</strong>
                    <small>{p.email}</small>
                  </span>
                </span>
                <span role="cell" className="pg-acessos">
                  {p.dono ? (
                    <span className="pg-mudo">Toda a rede</span>
                  ) : p.acessos.length ? (
                    p.acessos.map((a) => {
                      const c = cargoPorId(a.cargoId);
                      return (
                        <span key={`${a.tipo}:${a.alvoId}`} className="pg-acesso">
                          {c && <IconeCargo icone={c.icone} cor={c.cor} tamanho={18} />}
                          <b>{c?.nome || 'Sem cargo'}</b> <span>{nomeDoAlvo(a)}</span>
                        </span>
                      );
                    })
                  ) : (
                    <span className="pg-mudo">Sem acesso a nenhuma unidade</span>
                  )}
                </span>
                <span role="cell">
                  <span className={`pg-status ${p.dono ? 'is-dono' : p.ativo ? 'is-ok' : ''}`}>{p.dono ? 'Dono' : p.ativo ? 'Ativa' : 'Desativada'}</span>
                </span>
                <span role="cell" className="pg-acoes">
                  {!p.dono && p.editavel && (
                    <>
                      {p.ativo && p.acessos.length > 0 && (
                        <button className="pg-icone" type="button" title="Ver como esta pessoa (só leitura)" aria-label={`Ver como ${p.nome}`} disabled={ocupado} onClick={() => iniciarVerComo(p.id).catch((e) => setErro((e as Error).message))}>
                          <Eye size={15} />
                        </button>
                      )}
                      <button className="pg-btn is-quieto" type="button" onClick={() => setAcessosDe({ id: p.id, acessos: p.acessos })}>
                        Acessos
                      </button>
                      {p.ativo ? (
                        <button className="pg-icone" type="button" title="Desligar (passa o que está com ela e tira o acesso)" aria-label={`Desligar ${p.nome}`} disabled={ocupado} onClick={() => setDesligarDe(p.id)}>
                          <UserX size={15} />
                        </button>
                      ) : (
                        <button className="pg-icone" type="button" title="Reativar" aria-label={`Reativar ${p.nome}`} disabled={ocupado} onClick={async () => (await agir(() => chamarRede(`/api/rede/pessoas/${p.id}/reativar`, 'POST'), `${p.nome} foi reativada.`)) && recarregarPessoas()}>
                          <UserCheck size={15} />
                        </button>
                      )}
                    </>
                  )}
                </span>
              </div>
            )
          )}
          {!lista.length && <div className="pg-vazio">Ninguém com esse nome.</div>}
        </div>
      </div>
    );
  }

  // Empresas e unidades
  const unidadesAtivas = rede.empresas.reduce((n, e) => n + e.unidades.filter((u) => u.status === 'ativa').length, 0);
  return (
    <div className="pg-corpo">
      <div className="pg-barra">
        <span className="pg-conta">
          {rede.empresas.length} {rede.empresas.length === 1 ? 'empresa' : 'empresas'} · {unidadesAtivas} {unidadesAtivas === 1 ? 'unidade ativa' : 'unidades ativas'}
        </span>
        {!novaEmpresa && (
          <button className="pg-btn is-primario" type="button" data-guia="nova-empresa" onClick={() => setNovaEmpresa({ nome: '', segmento: '', cor: CORES[0], unidade: { ...unidadeVazia, nome: 'Matriz' } })}>
            <Plus size={15} /> Nova empresa
          </button>
        )}
      </div>
      {avisoErro}

      {novaEmpresa && (
        <form
          className="pg-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await agir(
              () => chamarRede('/api/rede/empresas', 'POST', { nome: novaEmpresa.nome, segmento: novaEmpresa.segmento, cor: novaEmpresa.cor, unidade: corpoUnidade(novaEmpresa.unidade) }),
              'Empresa criada.'
            );
            if (ok) setNovaEmpresa(null);
          }}
        >
          <h3>Nova empresa</h3>
          <div className="rede-form-grade">
            <label className="rede-campo">
              <span>Nome da empresa</span>
              <input className="input" autoFocus value={novaEmpresa.nome} onChange={(e) => setNovaEmpresa({ ...novaEmpresa, nome: e.target.value })} />
            </label>
            <label className="rede-campo">
              <span>Segmento</span>
              <input className="input" value={novaEmpresa.segmento} placeholder="Ex.: Odontologia" onChange={(e) => setNovaEmpresa({ ...novaEmpresa, segmento: e.target.value })} />
            </label>
            <div className="rede-campo rede-campo-largo">
              <span>Cor no mapa</span>
              <Cores valor={novaEmpresa.cor} mudar={(cor) => setNovaEmpresa({ ...novaEmpresa, cor })} />
            </div>
          </div>
          <h4>Primeira unidade</h4>
          <CamposUnidade v={novaEmpresa.unidade} set={(u) => setNovaEmpresa({ ...novaEmpresa, unidade: u })} />
          <div className="pg-form-acoes">
            <button className="pg-btn" type="button" onClick={() => setNovaEmpresa(null)}>
              Cancelar
            </button>
            <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
              Criar empresa
            </button>
          </div>
        </form>
      )}

      {rede.empresas.map((emp: Empresa) => (
        <section key={emp.id} className="pg-grupo" aria-label={emp.nome}>
          {editandoEmpresa?.id === emp.id ? (
            <form
              className="pg-form is-embutido"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await agir(() => chamarRede(`/api/rede/empresas/${emp.id}`, 'PATCH', editandoEmpresa), 'Empresa atualizada.');
                if (ok) setEditandoEmpresa(null);
              }}
            >
              <div className="rede-form-grade">
                <label className="rede-campo">
                  <span>Nome</span>
                  <input className="input" value={editandoEmpresa.nome} onChange={(e) => setEditandoEmpresa({ ...editandoEmpresa, nome: e.target.value })} />
                </label>
                <label className="rede-campo">
                  <span>Segmento</span>
                  <input className="input" value={editandoEmpresa.segmento} onChange={(e) => setEditandoEmpresa({ ...editandoEmpresa, segmento: e.target.value })} />
                </label>
                <div className="rede-campo rede-campo-largo">
                  <span>Cor no mapa</span>
                  <Cores valor={editandoEmpresa.cor} mudar={(cor) => setEditandoEmpresa({ ...editandoEmpresa, cor })} />
                </div>
              </div>
              <div className="pg-form-acoes">
                <button className="pg-btn" type="button" onClick={() => setEditandoEmpresa(null)}>
                  Cancelar
                </button>
                <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
                  Salvar
                </button>
              </div>
            </form>
          ) : (
            <header className="pg-grupo-topo">
              <i className="pg-cor" style={{ background: emp.cor }} aria-hidden />
              <div>
                <h2>{emp.nome}</h2>
                <small>
                  {emp.segmento ? `${emp.segmento} · ` : ''}
                  {emp.unidades.length} {emp.unidades.length === 1 ? 'unidade' : 'unidades'}
                </small>
              </div>
              <button className="pg-btn is-quieto" type="button" onClick={() => setEditandoEmpresa({ id: emp.id, nome: emp.nome, segmento: emp.segmento, cor: emp.cor })}>
                <Pencil size={14} /> Editar
              </button>
              <button
                className="pg-btn"
                type="button"
                data-guia="nova-unidade"
                onClick={() => {
                  setNovaUnidadeEm(emp.id);
                  setFormUnidade({ ...unidadeVazia, copiarDe: rede.unidadeAtual?.id || '' });
                }}
              >
                <Plus size={14} /> Unidade
              </button>
            </header>
          )}

          <div className="pg-tabela is-unidades" role="table" aria-label={`Unidades de ${emp.nome}`}>
            <div className="pg-linha is-cabeca" role="row">
              <span role="columnheader">Unidade</span>
              <span role="columnheader">Endereço</span>
              <span role="columnheader">Raio</span>
              <span role="columnheader" className="pg-sr">Ações</span>
            </div>
            {emp.unidades.map((u) =>
              editando?.id === u.id ? (
                <form
                  key={u.id}
                  className="pg-linha-edicao"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const ok = await agir(() => chamarRede(`/api/rede/unidades/${u.id}`, 'PATCH', corpoUnidade(editando.v)), 'Unidade atualizada.');
                    if (ok) setEditando(null);
                  }}
                >
                  <CamposUnidade v={editando.v} set={(v) => setEditando({ id: u.id, v })} />
                  <div className="pg-form-acoes">
                    <button className="pg-btn" type="button" onClick={() => setEditando(null)}>
                      Cancelar
                    </button>
                    <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
                      Salvar
                    </button>
                  </div>
                </form>
              ) : (
                <div key={u.id} className={`pg-linha ${u.status === 'arquivada' ? 'is-apagada' : ''}`} role="row">
                  <span role="cell" className="pg-unidade">
                    <strong>{u.nome}</strong>
                    {u.principal && <span className="pg-etiqueta" title="O banco de sempre do ZapFlow. O WhatsApp por QR fica nesta unidade.">principal</span>}
                    {u.id === rede.unidadeAtual?.id && <span className="pg-etiqueta is-verde">aberta agora</span>}
                    {u.status === 'arquivada' && <span className="pg-etiqueta">arquivada</span>}
                  </span>
                  <span role="cell" className="pg-mudo">
                    {[u.endereco, [u.cidade, u.uf].filter(Boolean).join('/')].filter(Boolean).join(' · ') || 'Sem endereço'}
                    {u.cep && <span className="mono"> · {u.cep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}</span>}
                  </span>
                  <span role="cell" className="pg-mudo num">{u.raioKm ? `${u.raioKm.toLocaleString('pt-BR')} km` : '—'}</span>
                  <span role="cell" className="pg-acoes">
                    {u.status === 'ativa' && u.id !== rede.unidadeAtual?.id && (
                      <button className="pg-btn is-quieto" type="button" disabled={ocupado} onClick={() => abrirUnidade(u.id).catch((e) => setErro(e.message))}>
                        <LogIn size={14} /> Entrar
                      </button>
                    )}
                    <button
                      className="pg-icone"
                      type="button"
                      aria-label={`Editar ${u.nome}`}
                      title="Editar"
                      onClick={() => setEditando({ id: u.id, v: { nome: u.nome, cep: u.cep, endereco: u.endereco, cidade: u.cidade, uf: u.uf, raioKm: String(u.raioKm), copiarDe: '' } })}
                    >
                      <Pencil size={15} />
                    </button>
                    <a className="pg-icone" href={`/api/rede/unidades/${u.id}/exportar`} aria-label={`Baixar os dados de ${u.nome}`} title="Baixar o banco desta unidade (backup / LGPD)">
                      <Download size={15} />
                    </a>
                    {!u.principal &&
                      (u.status === 'ativa' ? (
                        <button className="pg-icone" type="button" aria-label={`Arquivar ${u.nome}`} title="Arquivar: ninguém entra mais, e nada é apagado" disabled={ocupado} onClick={() => agir(() => chamarRede(`/api/rede/unidades/${u.id}/arquivar`, 'POST'), `${u.nome} arquivada.`)}>
                          <Archive size={15} />
                        </button>
                      ) : (
                        <button className="pg-icone" type="button" aria-label={`Reativar ${u.nome}`} title="Reativar" disabled={ocupado} onClick={() => agir(() => chamarRede(`/api/rede/unidades/${u.id}/reativar`, 'POST'), `${u.nome} reativada.`)}>
                          <ArchiveRestore size={15} />
                        </button>
                      ))}
                  </span>
                </div>
              )
            )}
          </div>

          {novaUnidadeEm === emp.id && (
            <form
              className="pg-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const ativasAntes = emp.unidades.filter((u) => u.status === 'ativa');
                const ok = await agir(() => chamarRede('/api/rede/unidades', 'POST', { empresaId: emp.id, ...corpoUnidade(formUnidade), copiarDe: formUnidade.copiarDe || undefined }), 'Unidade criada.');
                if (ok) setNovaUnidadeEm('');
                // 2ª unidade: o assistente mostra o que vira padrão da empresa (R2).
                if (ok && ativasAntes.length === 1) setAssistente({ empresaId: emp.id, empresaNome: emp.nome, origemId: formUnidade.copiarDe || ativasAntes[0].id });
              }}
            >
              <h3>Nova unidade em {emp.nome}</h3>
              <CamposUnidade v={formUnidade} set={setFormUnidade} unidades={todasUnidades.filter((u) => u.status === 'ativa')} comCopia />
              <div className="pg-form-acoes">
                <button className="pg-btn" type="button" onClick={() => setNovaUnidadeEm('')}>
                  Cancelar
                </button>
                <button className="pg-btn is-primario" type="submit" disabled={ocupado}>
                  Criar unidade
                </button>
              </div>
            </form>
          )}
        </section>
      ))}
      {assistente && (
        <AssistentePadroes
          empresaId={assistente.empresaId}
          empresaNome={assistente.empresaNome}
          origemId={assistente.origemId}
          fechar={() => setAssistente(null)}
          onToast={onToast}
        />
      )}
    </div>
  );
}

function Cores({ valor, mudar }: { valor: string; mudar: (c: string) => void }) {
  return (
    <div className="rede-cores" role="radiogroup" aria-label="Cor">
      {CORES.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={valor === c} aria-label={c} className={`rede-cor ${valor === c ? 'on' : ''}`} style={{ background: c }} onClick={() => mudar(c)} />
      ))}
    </div>
  );
}

function EscolhaDeAcessos({
  empresas,
  cargos,
  podeEmpresa,
  valor,
  mudar,
}: {
  empresas: Empresa[];
  cargos: Cargo[];
  podeEmpresa: boolean;
  valor: Acesso[];
  mudar: (v: Acesso[]) => void;
}) {
  const achar = (tipo: Acesso['tipo'], id: string) => valor.find((a) => a.tipo === tipo && a.alvoId === id);
  // Cada empresa só oferece os cargos da rede e os dela.
  const empresaDe = (tipo: Acesso['tipo'], id: string) => (tipo === 'empresa' ? id : empresas.find((e) => e.unidades.some((u) => u.id === id))?.id);
  const cargosDe = (tipo: Acesso['tipo'], id: string) => cargos.filter((c) => !c.empresaId || c.empresaId === empresaDe(tipo, id));
  const alternar = (tipo: Acesso['tipo'], id: string) =>
    mudar(achar(tipo, id) ? valor.filter((a) => !(a.tipo === tipo && a.alvoId === id)) : [...valor, { tipo, alvoId: id, cargoId: cargosDe(tipo, id)[0]?.id || null }]);
  const trocarCargo = (tipo: Acesso['tipo'], id: string, cargoId: string) => mudar(valor.map((a) => (a.tipo === tipo && a.alvoId === id ? { ...a, cargoId } : a)));
  const escolhaDeCargo = (tipo: Acesso['tipo'], id: string, nome: string) => {
    const a = achar(tipo, id);
    if (!a) return null;
    return (
      <select className="input rede-cargo-select" aria-label={`Cargo em ${nome}`} value={a.cargoId || ''} onChange={(e) => trocarCargo(tipo, id, e.target.value)}>
        {!a.cargoId && <option value="">Escolha o cargo</option>}
        {cargosDe(tipo, id).map((c) => (
          <option key={c.id} value={c.id}>
            {c.nome}
            {c.empresaId ? ' · desta empresa' : ''}
          </option>
        ))}
      </select>
    );
  };
  return (
    <fieldset className="rede-acessos">
      <legend>Onde trabalha e com qual cargo</legend>
      {empresas.map((e) => (
        <div key={e.id} className="rede-acessos-empresa">
          {podeEmpresa ? (
            <div className="rede-acesso-linha">
              <label className="rede-check">
                <input type="checkbox" checked={Boolean(achar('empresa', e.id))} onChange={() => alternar('empresa', e.id)} />
                <span>
                  <strong>{e.nome}</strong> · todas as unidades, inclusive as que forem criadas depois
                </span>
              </label>
              {escolhaDeCargo('empresa', e.id, e.nome)}
            </div>
          ) : (
            <strong className="rede-acessos-titulo">{e.nome}</strong>
          )}
          {!achar('empresa', e.id) && (
            <div className="rede-acessos-unidades">
              {e.unidades
                .filter((u) => u.status === 'ativa')
                .map((u) => (
                  <div key={u.id} className="rede-acesso-linha">
                    <label className="rede-check">
                      <input type="checkbox" checked={Boolean(achar('unidade', u.id))} onChange={() => alternar('unidade', u.id)} />
                      <span>{u.nome}</span>
                    </label>
                    {escolhaDeCargo('unidade', u.id, u.nome)}
                  </div>
                ))}
            </div>
          )}
        </div>
      ))}
    </fieldset>
  );
}
