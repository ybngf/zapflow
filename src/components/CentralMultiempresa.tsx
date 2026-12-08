// Entrada depois do login, para quem tem mais de uma unidade:
// - EscolhaEntrada: "Central" (só o dono) ou direto numa unidade.
// - CentralMultiempresa: o dono vê todas as unidades, um cartão por unidade,
//   agrupadas pela empresa. Clicou, entra no ambiente daquela unidade.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, LayoutGrid, LogOut, MessageCircle, Plus, Search } from 'lucide-react';
import { ZapFlowLogo } from './ZapFlowLogo';
import { useEntradaDaTela } from '../lib/animacoes';
import { abrirConversaNaUnidade, abrirUnidade, lembrarEntrada, useEu, useRede, type Unidade } from '../lib/rede';
import { Avatar } from './ui/Kit';
import { ChatInterno, useChatNaoLidas } from './ChatInterno';
import { FinanceiroRede } from './FinanceiroRede';
import { RelatoriosRede } from './RelatoriosRede';
import { WhatsAppRede } from './WhatsAppRede';
import { espera, FilaRede, PlacarRede, urgencia, type ItemFila, type LinhaPlacar } from './OperacaoRede';
import { MapaDaUnidade } from './MapaModule';
import { RedeModule } from './RedeModule';
import { GestaoModule } from './GestaoModule';
import { RegrasDaEmpresa } from './RegrasDaEmpresa';
import { ConexoesDaEmpresa } from './ConexoesDaEmpresa';
import { CatalogoEmpresa } from './CatalogoEmpresa';
import { InicioCentral } from './InicioCentral';
import { EquipeOperacao } from './EquipeOperacao';

const brl = (v: number) =>
  v >= 1_000_000
    ? `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
    : v >= 10_000
      ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil`
      : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
const ondeFica = (u: { cidade?: string; uf?: string }) => [u.cidade, u.uf].filter(Boolean).join('/');

function Marca() {
  return (
    <span className="ct-marca">
      <ZapFlowLogo size={32} />
      <b>ZapFlow</b>
    </span>
  );
}

// ─── Escolha ─────────────────────────────────────────────────────────────────
export function EscolhaEntrada({ nome, onCentral, onSair }: { nome: string; onCentral: () => void; onSair: () => void }) {
  const rede = useRede();
  const entra = useEntradaDaTela();
  const [lembrar, setLembrar] = useState(false);
  const [indo, setIndo] = useState('');
  const [erro, setErro] = useState('');
  const [q, setQ] = useState('');
  const unidades = rede.empresas.flatMap((e) => e.unidades.filter((u) => u.status === 'ativa').map((u) => ({ ...u, empresa: e.nome, cor: e.cor })));
  const ultima = rede.unidadeAtual?.id;
  const lista = unidades
    .filter((u) => !q || semAcento(`${u.nome} ${u.empresa} ${u.cidade}`).includes(semAcento(q)))
    .sort((a, b) => Number(b.id === ultima) - Number(a.id === ultima) || a.empresa.localeCompare(b.empresa) || a.nome.localeCompare(b.nome));

  const entrar = async (id: string) => {
    if (lembrar) lembrarEntrada('empresa');
    setIndo(id);
    setErro('');
    try {
      await abrirUnidade(id);
    } catch (e) {
      setErro((e as Error).message);
      setIndo('');
    }
  };

  return (
    <div className={`ct-escolha ${entra ? 'entra' : ''}`}>
      <header className="ct-escolha-topo">
        <Marca />
        <button type="button" className="ct-sair" onClick={onSair}>
          <LogOut size={14} aria-hidden /> Sair
        </button>
      </header>
      <main className="ct-escolha-corpo">
        <h1>Olá, {nome.split(' ')[0]}. Onde você quer entrar?</h1>

        {rede.dono && (
          <button
            type="button"
            className="ct-opcao is-central"
            onClick={() => {
              if (lembrar) lembrarEntrada('central');
              onCentral();
            }}
          >
            <span className="ct-opcao-ico" aria-hidden>
              <LayoutGrid size={20} />
            </span>
            <span className="ct-opcao-txt">
              <strong>Central multiempresa</strong>
              <small>
                Todas as {unidades.length} unidades de {rede.empresas.length} {rede.empresas.length === 1 ? 'empresa' : 'empresas'}, lado a lado. Daqui você entra em qualquer uma.
              </small>
            </span>
            <ArrowRight size={18} aria-hidden />
          </button>
        )}

        <section className="ct-escolha-lista" aria-label="Entrar direto numa unidade">
          <div className="ct-escolha-cab">
            <h2>{rede.dono ? 'Ou direto numa unidade' : 'Suas unidades'}</h2>
            {unidades.length > 6 && (
              <label className="pg-busca">
                <Search size={15} aria-hidden />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar unidade" aria-label="Buscar unidade" />
              </label>
            )}
          </div>
          <ul>
            {lista.map((u) => (
              <li key={u.id}>
                <button type="button" onClick={() => entrar(u.id)} disabled={!!indo}>
                  <i style={{ background: u.cor }} aria-hidden />
                  <span>
                    <strong>{u.nome}</strong>
                    <small>{[u.empresa, ondeFica(u)].filter(Boolean).join(' · ')}</small>
                  </span>
                  {u.id === ultima && <em>última aberta</em>}
                  <span className="ct-ir">{indo === u.id ? 'Abrindo…' : <ArrowRight size={15} aria-hidden />}</span>
                </button>
              </li>
            ))}
          </ul>
          {erro && <p className="pg-erro">{erro}</p>}
        </section>

        <label className="pg-check ct-lembrar">
          <input type="checkbox" checked={lembrar} onChange={(e) => setLembrar(e.target.checked)} /> Lembrar minha escolha neste computador
        </label>
      </main>
    </div>
  );
}

// ─── Central ─────────────────────────────────────────────────────────────────
export type AbaCentral = 'inicio' | 'agenda' | 'unidades' | 'gestao' | 'placar' | 'filas' | 'whatsapp' | 'financeiro' | 'relatorios' | 'territorio' | 'chat' | 'pessoas' | 'cargos' | 'regras' | 'conexoes' | 'catalogo' | 'empresas' | 'auditoria';
type GrupoCentral = { id: 'inicio' | 'unidades' | 'resultados' | 'equipe' | 'empresa'; rotulo: string; abas: { id: AbaCentral; rotulo: string }[] };
/** Cinco portas, cada uma com as suas sub-abas. "Placar" virou a visão em tabela de Unidades. */
const GRUPOS: GrupoCentral[] = [
  { id: 'inicio', rotulo: 'Início', abas: [{ id: 'inicio', rotulo: 'Início' }] },
  {
    id: 'unidades',
    rotulo: 'Unidades',
    abas: [
      { id: 'unidades', rotulo: 'Visão geral' },
      { id: 'filas', rotulo: 'Fila de espera' },
      { id: 'whatsapp', rotulo: 'WhatsApp' },
      { id: 'territorio', rotulo: 'Mapa' },
    ],
  },
  {
    id: 'resultados',
    rotulo: 'Resultados',
    abas: [
      { id: 'gestao', rotulo: 'Gestão' },
      { id: 'financeiro', rotulo: 'Financeiro' },
      { id: 'relatorios', rotulo: 'Relatórios' },
    ],
  },
  {
    id: 'equipe',
    rotulo: 'Equipe',
    abas: [
      { id: 'agenda', rotulo: 'Agenda e mural' },
      { id: 'chat', rotulo: 'Chat' },
      { id: 'pessoas', rotulo: 'Pessoas' },
      { id: 'cargos', rotulo: 'Cargos' },
    ],
  },
  {
    id: 'empresa',
    rotulo: 'Empresa',
    abas: [
      { id: 'empresas', rotulo: 'Empresas e unidades' },
      { id: 'regras', rotulo: 'Regras' },
      { id: 'conexoes', rotulo: 'Conexões' },
      { id: 'catalogo', rotulo: 'Catálogo' },
      { id: 'auditoria', rotulo: 'Auditoria' },
    ],
  },
];
const ABAS = GRUPOS.flatMap((g) => g.abas);
const grupoDa = (a: AbaCentral) => GRUPOS.find((g) => g.abas.some((x) => x.id === a)) || GRUPOS[0];
const normalAba = (a: AbaCentral | null): AbaCentral => (a === 'placar' ? 'unidades' : a && ABAS.some((x) => x.id === a) ? a : 'inicio');

const TITULO: Record<AbaCentral, [string, string]> = {
  inicio: ['Início', ''],
  unidades: ['Unidades', 'Cada unidade numa linha: quem espera, quanto fechou e como vai a meta. As que pedem atenção ficam em cima.'],
  placar: ['Unidades', ''],
  filas: ['Fila de espera', 'Quem está esperando resposta agora, unidade por unidade.'],
  whatsapp: ['WhatsApp', 'Os números de cada unidade, quem espera e quem da equipe está online.'],
  territorio: ['Mapa', 'Onde estão os clientes e a área que cada unidade atende.'],
  gestao: ['Gestão', 'Processos, contratos, dinheiro, equipe, qualidade e carteira de todas as unidades. Clique num número para ver de onde vem.'],
  financeiro: ['Financeiro', 'O caixa das unidades lado a lado: o que entrou, saiu, sobrou e está em aberto.'],
  relatorios: ['Relatórios', 'Mês a mês: quem cresceu, quem caiu e quem está na frente.'],
  agenda: ['Agenda e mural', 'Reuniões, treinamentos, escala e avisos da empresa ou da rede inteira.'],
  chat: ['Chat', 'A equipe conversando entre unidades, sem passar pelo WhatsApp.'],
  pessoas: ['Pessoas', 'Quem entra no sistema, em quais unidades e com qual cargo.'],
  cargos: ['Cargos', 'O que cada cargo pode ver e fazer.'],
  empresas: ['Empresas e unidades', 'Abra empresas e unidades. Cada unidade tem banco, WhatsApp e equipe próprios.'],
  regras: ['Regras da empresa', 'Travado vale igual em todas as unidades; o resto cada unidade ajusta.'],
  conexoes: ['Conexões da empresa', 'IA, voz, Pix, e-mail e mídia configurados uma vez para todas as unidades.'],
  catalogo: ['Catálogo da empresa', 'Os itens que todas as unidades vendem, e o preço em cada uma.'],
  auditoria: ['Auditoria', 'Tudo que a equipe fez, em ordem. Nada aqui pode ser alterado nem apagado.'],
};

/** Placar e fila da rede, lidos juntos e renovados a cada 30 s. */
function useRedeAoVivo() {
  const [placar, setPlacar] = useState<LinhaPlacar[] | null>(null);
  const [fila, setFila] = useState<ItemFila[] | null>(null);
  const [agora, setAgora] = useState(Date.now());
  const carregar = useCallback(() => {
    Promise.all([
      fetch('/api/rede/operacao/placar?periodo=hoje').then((r) => (r.ok ? r.json() : { unidades: [] })),
      fetch('/api/rede/operacao/fila').then((r) => (r.ok ? r.json() : { itens: [] })),
    ])
      .then(([p, f]) => {
        setPlacar(p.unidades);
        setFila(f.itens);
        setAgora(Date.now());
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 30000);
    return () => clearInterval(t);
  }, [carregar]);
  return { placar, fila, agora, carregar };
}

export function CentralMultiempresa({
  nome,
  onSair,
  onToast,
  onAbrirConversaAqui,
  onEntrarAqui,
  onPerfil,
}: {
  nome: string;
  onPerfil?: () => void;
  onSair: () => void;
  onToast: (m: string) => void;
  onAbrirConversaAqui: (contatoId: string) => void;
  onEntrarAqui: () => void;
}) {
  const rede = useRede();
  const eu = useEu();
  const entra = useEntradaDaTela();
  const [aba, setAbaCru] = useState<AbaCentral>(() => normalAba(sessionStorage.getItem('zf-central-aba') as AbaCentral));
  const [visaoUn, setVisaoUn] = useState<'tabela' | 'cartoes'>(() => (localStorage.getItem('zf-central-visao-unidades') === 'cartoes' ? 'cartoes' : 'tabela'));
  const [empresaAberta, setEmpresaAberta] = useState<string | null>(() => sessionStorage.getItem('zf-central-empresa'));
  const [filaUnidade, setFilaUnidade] = useState<string | undefined>();
  const vivo = useRedeAoVivo();
  const chatNaoLidas = useChatNaoLidas();
  const ir = (destino: AbaCentral, unidade?: string) => {
    if (destino === 'placar') {
      localStorage.setItem('zf-central-visao-unidades', 'tabela');
      setVisaoUn('tabela');
    }
    const a = normalAba(destino);
    sessionStorage.setItem('zf-central-aba', a);
    sessionStorage.setItem(`zf-central-sub-${grupoDa(a).id}`, a);
    setFilaUnidade(unidade);
    setAbaCru(a);
    if (a !== 'unidades') abrirEmpresa(null);
  };
  const abrirEmpresa = (id: string | null) => {
    if (id) sessionStorage.setItem('zf-central-empresa', id);
    else sessionStorage.removeItem('zf-central-empresa');
    setEmpresaAberta(id);
    window.scrollTo({ top: 0 });
  };
  const entrar = async (id: string) => {
    if (id === rede.unidadeAtual?.id) return onEntrarAqui();
    try {
      await abrirUnidade(id);
    } catch (e) {
      onToast((e as Error).message);
    }
  };
  const iniciais =
    nome
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase() || '?';

  const empresa = empresaAberta ? rede.empresas.find((e) => e.id === empresaAberta) : null;
  const grupo = grupoDa(aba);
  const abrirGrupo = (g: GrupoCentral) => {
    const ultima = sessionStorage.getItem(`zf-central-sub-${g.id}`) as AbaCentral | null;
    ir(ultima && g.abas.some((x) => x.id === ultima) ? ultima : g.abas[0].id);
  };
  const trocarVisao = (v: 'tabela' | 'cartoes') => {
    localStorage.setItem('zf-central-visao-unidades', v);
    setVisaoUn(v);
  };
  const seletorVisao = (
    <div className="pg-seg" role="radiogroup" aria-label="Como ver as unidades">
      {(['tabela', 'cartoes'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={visaoUn === v} className={visaoUn === v ? 'is-on' : ''} onClick={() => trocarVisao(v)}>
          {v === 'tabela' ? 'Tabela' : 'Cartões'}
        </button>
      ))}
    </div>
  );
  const novaUnidade = (
    <button type="button" className="pg-btn" onClick={() => ir('empresas')}>
      <Plus size={14} aria-hidden /> Nova unidade
    </button>
  );

  return (
    <div className={`ct ${entra ? 'entra' : ''}`}>
      <header className="ct-topo">
        <Marca />
        <nav className="ct-pilulas" aria-label="Central">
          {GRUPOS.map((g) => (
            <button key={g.id} type="button" className={grupo.id === g.id ? 'is-on' : ''} aria-current={grupo.id === g.id ? 'page' : undefined} onClick={() => abrirGrupo(g)}>
              {g.rotulo}
              {g.id === 'equipe' && chatNaoLidas > 0 && <em className="ct-pilula-num num" title="Mensagens não lidas no chat">{chatNaoLidas > 99 ? '99+' : chatNaoLidas}</em>}
            </button>
          ))}
        </nav>
        <span className="ct-topo-fim">
          {onPerfil ? (
            <button type="button" className="ct-perfil" onClick={onPerfil} aria-label="Abrir meu perfil" title="Meu perfil: foto, nome, e-mail e senha">
              <Avatar nome={eu.pessoa?.nome || nome} foto={eu.pessoa?.foto ?? null} id={eu.pessoa?.id} tamanho={34} />
              <span>{(eu.pessoa?.nome || nome).split(' ')[0]}</span>
            </button>
          ) : (
            <span className="ct-avatar" title={nome}>
              {iniciais}
            </span>
          )}
          <button type="button" className="ct-redondo" onClick={onSair} aria-label="Sair" title="Sair">
            <LogOut size={16} aria-hidden />
          </button>
        </span>
      </header>

      <main className={`ct-corpo ${aba === 'territorio' ? 'is-cheio' : ''} ${aba === 'chat' ? 'is-chat' : ''}`}>
        {aba === 'inicio' ? (
          <InicioCentral
            nome={nome}
            placar={vivo.placar}
            fila={vivo.fila}
            agora={vivo.agora}
            empresas={rede.empresas.map((e) => ({ id: e.id, nome: e.nome, cor: e.cor }))}
            onEntrar={entrar}
            ir={(a, u) => ir(a, u)}
          />
        ) : (
          <section className={`cp ${aba === 'territorio' || aba === 'chat' ? 'is-alto' : ''}`} aria-labelledby="cp-titulo">
            <header className="cp-cab">
              <div className="cp-tit">
                <h1 id="cp-titulo">{empresa && aba === 'unidades' ? empresa.nome : TITULO[aba][0]}</h1>
                {!(empresa && aba === 'unidades') && <p>{TITULO[aba][1]}</p>}
              </div>
              {grupo.abas.length > 1 && (
                <nav className="cp-sub" aria-label={grupo.rotulo}>
                  {grupo.abas.map((x) => (
                    <button key={x.id} type="button" className={`ci-chip ${x.id === aba ? 'is-on' : ''}`} aria-current={x.id === aba ? 'page' : undefined} onClick={() => ir(x.id)}>
                      {x.rotulo}
                      {x.id === 'chat' && chatNaoLidas > 0 && <em className="cp-sub-num num">{chatNaoLidas > 99 ? '99+' : chatNaoLidas}</em>}
                    </button>
                  ))}
                </nav>
              )}
            </header>

            <div className="cp-corpo">
              {aba === 'unidades' &&
                (empresa ? (
                  <VisaoEmpresa
                    empresaId={empresa.id}
                    nome={empresa.nome}
                    segmento={empresa.segmento}
                    cor={empresa.cor}
                    unidades={empresa.unidades.filter((u) => u.status === 'ativa')}
                    vivo={vivo}
                    onVoltar={() => abrirEmpresa(null)}
                    onEntrar={entrar}
                    onVerFila={(u) => ir('filas', u)}
                    onAbrirConversaAqui={onAbrirConversaAqui}
                  />
                ) : visaoUn === 'tabela' ? (
                  <PlacarRede onVerFila={(u) => ir('filas', u)} onAbrirAqui={onEntrarAqui} extra={<>{seletorVisao}{novaUnidade}</>} />
                ) : (
                  <Unidades vivo={vivo} onAbrirEmpresa={abrirEmpresa} onEntrar={entrar} onVerFila={(u) => ir('filas', u)} extra={<>{seletorVisao}{novaUnidade}</>} />
                ))}
              {aba === 'filas' && <Filas vivo={vivo} unidadeInicial={filaUnidade} onAbrirConversaAqui={onAbrirConversaAqui} />}
              {aba === 'whatsapp' && <WhatsAppRede onToast={onToast} />}
              {aba === 'territorio' && (
                <div className="rede-territorio">
                  <MapaDaUnidade soRede onEntrar={onEntrarAqui} onEntrarOutra={(id) => entrar(id)} />
                </div>
              )}
              {aba === 'gestao' && <GestaoModule unidadeAtualId={null} multi abrir={() => {}} naCentral={{ empresas: rede.empresas.map((e) => ({ id: e.id, nome: e.nome })) }} />}
              {aba === 'financeiro' && <FinanceiroRede onEntrar={(id) => abrirUnidade(id, 'cash').catch((e) => onToast((e as Error).message))} />}
              {aba === 'relatorios' && <RelatoriosRede />}
              {aba === 'agenda' && <EquipeOperacao onToast={onToast} />}
              {aba === 'chat' && <ChatInterno className="is-central" />}
              {aba === 'regras' && <RegrasDaEmpresa onToast={onToast} />}
              {aba === 'conexoes' && <ConexoesDaEmpresa onToast={onToast} />}
              {aba === 'catalogo' && <CatalogoEmpresa onToast={onToast} />}
              {(['empresas', 'pessoas', 'cargos', 'auditoria'] as AbaCentral[]).includes(aba) && (
                <div className="ct-gestao">
                  <RedeModule key={aba} secao={aba as 'empresas' | 'pessoas' | 'cargos' | 'auditoria'} onToast={onToast} />
                </div>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

type Vivo = ReturnType<typeof useRedeAoVivo>;

// ─── Unidades: um cartão por unidade, agrupadas pela empresa ─────────────────
function Unidades({
  vivo,
  onAbrirEmpresa,
  onEntrar,
  onVerFila,
  extra,
}: {
  vivo: Vivo;
  onAbrirEmpresa: (id: string) => void;
  onEntrar: (id: string) => Promise<void> | void;
  onVerFila: (unidade: string) => void;
  extra?: React.ReactNode;
}) {
  const rede = useRede();
  const [q, setQ] = useState('');
  const [indo, setIndo] = useState('');
  const porId = useMemo(() => new Map((vivo.placar || []).map((l) => [l.id, l])), [vivo.placar]);
  const grupos = useMemo(
    () =>
      rede.empresas
        .map((e) => ({ ...e, unidades: e.unidades.filter((u) => u.status === 'ativa' && (!q || semAcento(`${e.nome} ${u.nome} ${u.cidade} ${u.uf}`).includes(semAcento(q)))) }))
        .filter((e) => e.unidades.length),
    [rede.empresas, q]
  );
  const total = rede.empresas.reduce((n, e) => n + e.unidades.filter((u) => u.status === 'ativa').length, 0);

  return (
    <>
      <div className="ct-barra">
        <label className="ct-busca">
          <Search size={16} aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Buscar entre ${total} unidades`} aria-label="Buscar unidade" />
        </label>
        <span className="ct-barra-fim">{extra}</span>
      </div>

      {grupos.map((e) => {
        const ls = e.unidades.map((u) => porId.get(u.id)).filter(Boolean) as LinhaPlacar[];
        const soma = (f: (l: LinhaPlacar) => number) => ls.reduce((s, l) => s + f(l), 0);
        return (
          <section key={e.id} className="ct-linha-empresa" aria-label={e.nome} style={{ ['--n' as string]: Math.min(3, Math.max(1, e.unidades.length)), ['--r' as string]: Math.ceil(Math.max(1, e.unidades.length) / 3) }}>
            <button type="button" className="ct-cartao-empresa" style={{ ['--cor' as string]: e.cor }} onClick={() => onAbrirEmpresa(e.id)}>
              <span className="ct-cartao-empresa-topo">
                <small>{e.segmento || 'Empresa'}</small>
                <span className="ct-seta" aria-hidden>
                  <ArrowUpRight size={16} />
                </span>
              </span>
              <strong>{e.nome}</strong>
              <span className="ct-cartao-empresa-num num">{brl(soma((l) => l.fechadoValor || 0))}</span>
              <span className="ct-cartao-empresa-sub">
                fechado hoje · {soma((l) => l.esperando)} esperando
              </span>
              <span className="ct-cartao-empresa-pe">
                Ver as {e.unidades.length} {e.unidades.length === 1 ? 'unidade' : 'unidades'} juntas
              </span>
            </button>
            {e.unidades.map((u) => (
              <CartaoUnidade
                key={u.id}
                u={u}
                l={porId.get(u.id)}
                agora={vivo.agora}
                aberta={u.id === rede.unidadeAtual?.id}
                indo={indo === u.id}
                onEntrar={async () => {
                  setIndo(u.id);
                  await onEntrar(u.id);
                  setIndo('');
                }}
                onVerFila={() => onVerFila(u.id)}
              />
            ))}
          </section>
        );
      })}
      {grupos.length === 0 && <div className="pg-vazio">Nenhuma unidade com esse nome.</div>}
    </>
  );
}

function CartaoUnidade({ u, l, agora, aberta, indo, onEntrar, onVerFila }: { u: Unidade; l?: LinhaPlacar; agora: number; aberta: boolean; indo: boolean; onEntrar: () => void; onVerFila: () => void }) {
  const minEspera = l?.maisAntigo ? (agora - Date.parse(l.maisAntigo)) / 60000 : 0;
  const pct = l?.meta ? Math.round(((l.fechadoMes || 0) / l.meta) * 100) : null;
  const waOk = l ? l.whatsapp.total > 0 && l.whatsapp.conectados === l.whatsapp.total : false;
  return (
    <article className="ct-cartao">
      <header className="ct-cartao-cab">
        <span>
          <strong>{u.nome}</strong>
          <small>
            {ondeFica(u) || 'sem endereço'}
            {aberta ? ' · última aberta' : ''}
          </small>
        </span>
        <button type="button" className="ct-redondo" onClick={onEntrar} disabled={indo} aria-label={`Entrar em ${u.nome}`} title="Entrar na unidade">
          {indo ? '…' : <ArrowUpRight size={16} />}
        </button>
      </header>
      <div className="ct-cartao-grande num">{l ? (l.fechadoValor !== null ? brl(l.fechadoValor) : `${l.fechados} vendas`) : '–'}</div>
      <small className="ct-cartao-legenda">fechado hoje{l && l.fechadoValor !== null ? ` · ${l.fechados} vendas` : ''}</small>
      {pct !== null && (
        <div className="ct-meta">
          <span className="ct-meta-trilho" aria-hidden>
            <span style={{ width: `${Math.min(100, pct)}%` }} className={pct >= 100 ? 'is-batida' : ''} />
          </span>
          <small className="num">{pct}% da meta</small>
        </div>
      )}
      <div className="ct-cartao-pe">
        <button type="button" className={`ct-tag ${!l?.esperando ? '' : minEspera > 60 ? 'is-grave' : minEspera > 15 ? 'is-alerta' : 'is-leve'}`} onClick={onVerFila} disabled={!l?.esperando}>
          {l ? (l.esperando ? `${l.esperando} esperando · ${espera(l.maisAntigo, agora)}` : 'ninguém esperando') : '…'}
        </button>
        <span className={`ct-wa ${waOk ? 'is-ok' : ''}`} title={waOk ? 'WhatsApp no ar' : 'WhatsApp fora do ar ou sem número'}>
          <MessageCircle size={13} aria-hidden /> {!l ? '' : l.whatsapp.total === 0 ? 'sem número' : waOk ? 'no ar' : 'fora do ar'}
        </span>
      </div>
    </article>
  );
}

// ─── Uma empresa com todas as unidades lado a lado ──────────────────────────
function VisaoEmpresa({
  empresaId,
  nome,
  segmento,
  cor,
  unidades,
  vivo,
  onVoltar,
  onEntrar,
  onVerFila,
  onAbrirConversaAqui,
}: {
  empresaId: string;
  nome: string;
  segmento: string;
  cor: string;
  unidades: Unidade[];
  vivo: Vivo;
  onVoltar: () => void;
  onEntrar: (id: string) => Promise<void> | void;
  onVerFila: (unidade: string) => void;
  onAbrirConversaAqui: (contatoId: string) => void;
}) {
  const porId = useMemo(() => new Map((vivo.placar || []).map((l) => [l.id, l])), [vivo.placar]);
  const ls = unidades.map((u) => porId.get(u.id)).filter(Boolean) as LinhaPlacar[];
  const soma = (f: (l: LinhaPlacar) => number) => ls.reduce((s, l) => s + f(l), 0);
  const meta = soma((l) => l.meta || 0);
  const mes = soma((l) => l.fechadoMes || 0);
  const cidades = [...new Set(unidades.map((u) => u.cidade).filter(Boolean))];
  const maxDia = Math.max(1, ...ls.flatMap((l) => (l.serie14 || []).map((d) => d.valor || 0)));
  const maxEtapa = Math.max(1, ...ls.flatMap((l) => (l.etapas || []).map((e) => e.qtd)));
  const maxFechado = Math.max(1, ...ls.map((l) => l.fechadoValor || 0));
  const filaDe = (id: string) => (vivo.fila || []).filter((i) => i.unidadeId === id);
  void empresaId;

  return (
    <div className="ct-empresa-visao" style={{ ['--cor' as string]: cor }}>
      <div className="ct-heroi">
        <div>
          <button type="button" className="ct-redondo ct-voltar" onClick={onVoltar} aria-label="Voltar para a rede">
            <ArrowLeft size={18} />
          </button>
          <h1>{nome}</h1>
          <div className="ct-chips">
            {segmento && <span>{segmento}</span>}
            <span>
              {unidades.length} {unidades.length === 1 ? 'unidade' : 'unidades'}
            </span>
            {cidades.length > 0 && <span>{cidades.slice(0, 4).join(', ')}{cidades.length > 4 ? '…' : ''}</span>}
          </div>
        </div>
        <dl className="ct-kpis">
          <div>
            <dd className="num">{brl(soma((l) => l.fechadoValor || 0))}</dd>
            <dt>fechado hoje · {soma((l) => l.fechados)} vendas</dt>
          </div>
          <div>
            <dd className="num">{brl(soma((l) => l.mesaValor || 0))}</dd>
            <dt>na mesa agora</dt>
          </div>
          <div>
            <dd className="num">
              {soma((l) => l.esperando)}
              {soma((l) => l.esperando) > 0 && <em className="ct-tag is-alerta">esperando</em>}
            </dd>
            <dt>clientes sem resposta</dt>
          </div>
          {meta > 0 && (
            <div>
              <dd className="num">{Math.round((mes / meta) * 100)}%</dd>
              <dt>da meta do mês ({brl(meta)})</dt>
            </div>
          )}
        </dl>
      </div>

      <section className="ct-colunas" style={{ ['--n' as string]: Math.min(unidades.length, 4) }} aria-label={`Unidades de ${nome}`}>
        {unidades.map((u) => {
          const l = porId.get(u.id);
          const pct = l?.meta ? Math.round(((l.fechadoMes || 0) / l.meta) * 100) : null;
          const waOk = l ? l.whatsapp.total > 0 && l.whatsapp.conectados === l.whatsapp.total : false;
          const fila = filaDe(u.id);
          const etapas = l?.etapas || [];
          return (
            <article key={u.id} className="ct-coluna">
              <header className="ct-cartao-cab">
                <span>
                  <strong>{u.nome}</strong>
                  <small>{ondeFica(u) || 'sem endereço'}</small>
                </span>
                <button type="button" className="ct-redondo is-escuro" onClick={() => onEntrar(u.id)} aria-label={`Entrar em ${u.nome}`} title="Entrar na unidade">
                  <ArrowUpRight size={16} />
                </button>
              </header>

              <div className="ct-coluna-num">
                <div>
                  <b className="num">{l ? brl(l.fechadoValor || 0) : '–'}</b>
                  <small>fechado hoje</small>
                </div>
                {pct !== null && <Anel pct={pct} />}
              </div>

              <div className="ct-bloco">
                <span className="ct-bloco-titulo">Últimos 14 dias</span>
                <div className="ct-barras" aria-label="Fechado por dia">
                  {(l?.serie14 || []).map((d) => (
                    <span key={d.dia} title={`${d.dia.split('-').reverse().slice(0, 2).join('/')}: ${brl(d.valor || 0)}`}>
                      <i style={{ height: `${Math.max(4, ((d.valor || 0) / maxDia) * 100)}%` }} className={d.valor ? 'is-cheia' : ''} />
                    </span>
                  ))}
                </div>
              </div>

              <div className="ct-bloco">
                <span className="ct-bloco-titulo">Funil agora</span>
                <ul className="ct-funil">
                  {etapas.map((e) => (
                    <li key={e.etapa}>
                      <span>{e.nome}</span>
                      <span className="ct-funil-trilho" aria-hidden>
                        <i style={{ width: `${(e.qtd / maxEtapa) * 100}%` }} />
                      </span>
                      <b className="num">{e.qtd}</b>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="ct-bloco">
                <span className="ct-bloco-titulo">
                  Esperando resposta
                  {fila.length > 0 && <em className="ct-tag is-alerta">{fila.length}</em>}
                </span>
                {fila.length === 0 ? (
                  <p className="ct-vazio">Ninguém esperando.</p>
                ) : (
                  <ul className="ct-mini-fila">
                    {fila.slice(0, 4).map((i) => (
                      <li key={i.contatoId}>
                        <button type="button" onClick={() => abrirConversaNaUnidade(i.unidadeId, i.contatoId, onAbrirConversaAqui)}>
                          <span className="ct-iniciais" aria-hidden>
                            {i.nome
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((p) => p[0])
                              .join('')
                              .toUpperCase()}
                          </span>
                          <span>
                            <strong>{i.nome}</strong>
                            <small>{i.trecho}</small>
                          </span>
                          <em className={`num ${urgencia(i.desde, vivo.agora)}`}>{espera(i.desde, vivo.agora)}</em>
                        </button>
                      </li>
                    ))}
                    {fila.length > 4 && (
                      <li>
                        <button type="button" className="ct-mais" onClick={() => onVerFila(u.id)}>
                          Ver as {fila.length} na fila
                        </button>
                      </li>
                    )}
                  </ul>
                )}
              </div>

              <footer className="ct-coluna-pe">
                <span>
                  <small>Resposta</small>
                  <b className="num">{l?.respostaMin == null ? '—' : l.respostaMin < 1 ? '< 1 min' : `${Math.round(l.respostaMin)} min`}</b>
                </span>
                <span>
                  <small>Conversão</small>
                  <b className="num">{l?.conversao == null ? '—' : `${l.conversao}%`}</b>
                </span>
                <span>
                  <small>WhatsApp</small>
                  <b className={waOk ? 'is-ok' : 'is-ruim'}>{!l ? '…' : l.whatsapp.total === 0 ? 'sem número' : waOk ? 'no ar' : 'fora'}</b>
                </span>
              </footer>
            </article>
          );
        })}
      </section>

      {ls.length > 1 && (
        <section className="ct-painel" aria-label="Comparação entre as unidades">
          <header>
            <h2>Quem fechou mais hoje</h2>
          </header>
          <ul className="ct-comparar">
            {[...unidades]
              .sort((a, b) => (porId.get(b.id)?.fechadoValor || 0) - (porId.get(a.id)?.fechadoValor || 0))
              .map((u) => {
                const l = porId.get(u.id);
                return (
                  <li key={u.id}>
                    <span>{u.nome}</span>
                    <span className="ct-comparar-trilho" aria-hidden>
                      <i style={{ width: `${((l?.fechadoValor || 0) / maxFechado) * 100}%` }} />
                    </span>
                    <b className="num">{brl(l?.fechadoValor || 0)}</b>
                  </li>
                );
              })}
          </ul>
        </section>
      )}
    </div>
  );
}

function Anel({ pct }: { pct: number }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <span className="ct-anel" title={`${pct}% da meta do mês`}>
      <svg viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r={r} className="ct-anel-fundo" />
        <circle cx="32" cy="32" r={r} className={`ct-anel-valor ${pct >= 100 ? 'is-batida' : ''}`} strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, pct / 100))} />
      </svg>
      <b className="num">{pct}%</b>
      <small>meta</small>
    </span>
  );
}

// ─── Filas: uma coluna por unidade ───────────────────────────────────────────
function Filas({ vivo, unidadeInicial, onAbrirConversaAqui }: { vivo: Vivo; unidadeInicial?: string; onAbrirConversaAqui: (id: string) => void }) {
  const rede = useRede();
  const [modo, setModo] = useState<'colunas' | 'lista'>(() => (localStorage.getItem('zf-filas-modo') as 'colunas' | 'lista') || 'colunas');
  const [empresa, setEmpresa] = useState<string>(() => (unidadeInicial ? rede.empresas.find((e) => e.unidades.some((u) => u.id === unidadeInicial))?.id || '' : ''));
  const [abrindo, setAbrindo] = useState('');
  const trocarModo = (m: 'colunas' | 'lista') => {
    localStorage.setItem('zf-filas-modo', m);
    setModo(m);
  };
  const unidades = rede.empresas
    .filter((e) => !empresa || e.id === empresa)
    .flatMap((e) => e.unidades.filter((u) => u.status === 'ativa').map((u) => ({ ...u, empresa: e.nome, cor: e.cor })));
  const porUnidade = new Map<string, ItemFila[]>();
  for (const i of vivo.fila || []) porUnidade.set(i.unidadeId, [...(porUnidade.get(i.unidadeId) || []), i]);
  const ordenadas = [...unidades].sort((a, b) => (porUnidade.get(b.id)?.length || 0) - (porUnidade.get(a.id)?.length || 0));

  return (
    <>
      <div className="ct-barra">
        <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Empresa">
          <button type="button" role="radio" aria-checked={!empresa} className={!empresa ? 'is-on' : ''} onClick={() => setEmpresa('')}>
            Todas
          </button>
          {rede.empresas.map((e) => (
            <button key={e.id} type="button" role="radio" aria-checked={empresa === e.id} className={empresa === e.id ? 'is-on' : ''} onClick={() => setEmpresa(e.id)}>
              <i style={{ background: e.cor }} aria-hidden /> {e.nome}
            </button>
          ))}
        </div>
        <div className="ct-pilulas is-filtro" role="radiogroup" aria-label="Como mostrar">
          <button type="button" role="radio" aria-checked={modo === 'colunas'} className={modo === 'colunas' ? 'is-on' : ''} onClick={() => trocarModo('colunas')}>
            Por unidade
          </button>
          <button type="button" role="radio" aria-checked={modo === 'lista'} className={modo === 'lista' ? 'is-on' : ''} onClick={() => trocarModo('lista')}>
            Lista única
          </button>
        </div>
      </div>

      {modo === 'lista' ? (
        <FilaRede unidadeInicial={unidadeInicial} onAbrirAqui={onAbrirConversaAqui} />
      ) : (
        <div className="ct-kanban">
          {ordenadas.map((u) => {
            const itens = porUnidade.get(u.id) || [];
            return (
              <section key={u.id} className={`ct-kanban-col ${u.id === unidadeInicial ? 'is-destaque' : ''}`} aria-label={`Fila de ${u.nome}`}>
                <header>
                  <i style={{ background: u.cor }} aria-hidden />
                  <span>
                    <strong>{u.nome}</strong>
                    <small>{u.empresa}</small>
                  </span>
                  <em className={`ct-tag ${itens.length ? 'is-alerta' : ''}`}>{itens.length}</em>
                </header>
                {itens.length === 0 ? (
                  <p className="ct-vazio">Ninguém esperando.</p>
                ) : (
                  <ul>
                    {itens.map((i) => (
                      <li key={i.contatoId}>
                        <button
                          type="button"
                          disabled={abrindo === i.contatoId}
                          onClick={async () => {
                            setAbrindo(i.contatoId);
                            try {
                              await abrirConversaNaUnidade(i.unidadeId, i.contatoId, onAbrirConversaAqui);
                            } finally {
                              setAbrindo('');
                            }
                          }}
                        >
                          <span className="ct-kanban-topo">
                            <strong>{i.nome}</strong>
                            <em className={`num ${urgencia(i.desde, vivo.agora)}`}>{espera(i.desde, vivo.agora)}</em>
                          </span>
                          <span className="ct-kanban-msg">{i.trecho}</span>
                          <span className="ct-kanban-pe">
                            <small className={i.atendente ? '' : 'is-sem'}>{i.meu ? 'Com você' : i.atendente ? `Com ${i.atendente}` : 'Sem atendente'}</small>
                            <span>{abrindo === i.contatoId ? 'Abrindo…' : 'Responder'}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
