// Minha mesa (V2): a tela inicial de cada pessoa, montada pelo cargo. O servidor decide os blocos
// (e só manda o que o cargo pode ver). Mesmo visual do Início da Central:
//   palco    → saudação, resumo do dia e "Agora" (as 4 coisas mais urgentes, cada uma clicável);
//   medidores → até 4 cartões com gráfico, escolhidos pelo que o cargo faz (vendas, cobrança, atendimento…);
//   listas   → só as que têm o que mostrar, mais agenda e mural compactos.
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlarmClock,
  ArrowUpRight,
  CalendarDays,
  Check,
  CircleDollarSign,
  ClipboardList,
  ConciergeBell,
  FileText,
  HandCoins,
  Hourglass,
  Layers,
  Megaphone,
  MessageCircle,
  Pin,
  ReceiptText,
  RefreshCw,
  Timer,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { chamar, reais } from '../lib/processos';
import { useSegurarBoasVindas } from '../lib/animacoes';
import { Colunas, Pilula, Relogio, Semicirculo } from './ui/Medidores';

type ItemAgenda = { tipo: 'equipe' | 'cliente'; id: string; titulo: string; sub: string; inicio: string; fim: string | null; diaInteiro: boolean; cor: string; pendente?: boolean; clienteId?: string };
type Post = { id: string; titulo: string; texto: string; onde: string; autor: string; criadoEm: string; fixado: boolean; pedeCiencia: boolean; lido: boolean; ciente: boolean };
type Valor = number | null;
type Mesa = {
  hoje: string;
  pessoa: { id: string; nome: string; cargo: string };
  blocos: string[];
  dados: {
    agenda?: { itens: ItemAgenda[] };
    recepcao?: { itens: { id: string; titulo: string; inicio: string; cliente: string; telefone: string; clienteId: string; quem: string; chegou: string | null; feito: boolean }[]; total: number; chegaram: number };
    conversas?: { total: number; minhas: number; itens: { id: string; nome: string; desde: string; previa: string; quem: string | null }[] };
    etapas?: { itens: { id: string; nome: string; processoId: string; processo: string; cliente: string; prevista: string | null; situacao: string }[]; atrasadas: number; hoje: number; total: number };
    propostas?: { total: number; valor: number; itens: { id: string; titulo: string; valor: number; cliente: string; clienteId: string; desde: string }[] };
    comissoes?: { aPagarCents: number; pagasCents: number; quantas: number };
    caixa?: { aReceberCents: number; vencidoCents: number; recebidoMesCents: number; venceHojeCents: number; venceHojeQtd: number };
    equipe?: { pessoas: { id: string; nome: string; estado: 'online' | 'folga' | 'fora'; plantao: boolean; cronometro: { desde: string; descricao: string } | null; compromissos: number }[]; online: number; folga: number; trabalhando: number };
    gargalos?: { numeros: { ativos: number; emDia: number; emRisco: number; atrasados: number; travados: number; esperandoCliente: number }; itens: { ir: { tipo: string; id: string }; titulo: string; cliente?: string; texto: string }[]; gargalos: { nome: string; atrasos: number; travas: number; mediaDias: number }[] };
    mural?: { posts: Post[] };
    horas?: { hoje: { feito: number; esperado: number }; semana: { feito: number; extra: number; esperado: number }; cronometro: { inicio: string; descricao: string } | null };
    vendas?: {
      escopo: 'unidade' | 'minhas';
      mes: { qtd: number; valor: Valor };
      passadoAteHoje: { qtd: number; valor: Valor };
      passadoInteiro: { qtd: number; valor: Valor };
      meta: Valor;
      funil: { etapa: string; nome: string; qtd: number; valor: Valor }[];
      abertos: { qtd: number; valor: Valor };
    };
    cobranca?: {
      vencidoCents: number;
      faixas: { rotulo: string; qtd: number; valorCents: number }[];
      devedores: { clienteId: string | null; nome: string; valorCents: number; qtd: number; dias: number }[];
      proximos7: { dia: string; valorCents: number }[];
      mes: { previstoCents: number; recebidoCents: number };
      pagar: { vencidoCents: number; semanaCents: number; itens: { titulo: string; dia: string; valorCents: number }[] };
    };
    atendimento?: { escopo: 'unidade' | 'minhas'; comigo: number; finalizadasHoje: number; mensagensHoje: number; porHora: number[]; respostaMin: number | null };
  } & Record<string, { erro?: string } | undefined>;
};

export type IrDaMesa = {
  cliente: (id: string) => void;
  processo: (id: string) => void;
  conversa: (id: string) => void;
  aba: (tab: string) => void;
};

const hm = (min: number) => `${Math.floor(min / 60)}h${String(Math.round(min % 60)).padStart(2, '0')}`;
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const desde = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)} ${Math.floor(m / 1440) === 1 ? 'dia' : 'dias'}`;
};
const curto = (v: number | null | undefined) => {
  if (v == null) return '—';
  if (Math.abs(v) >= 1_000_000) return `R$ ${(v / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (Math.abs(v) >= 10_000) return `R$ ${Math.round(v / 1000).toLocaleString('pt-BR')} mil`;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
};
const curtoCents = (c: number) => curto(c / 100);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const diaCurto = (dia: string) => new Date(`${dia}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace(' de ', ' ').replace('.', '');
const semana = (dia: string) => new Date(`${dia}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
function saudacao() {
  const h = new Date().getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

/** Variação contra o mesmo ponto do mês passado. */
function Variacao({ agora, antes }: { agora: number; antes: number }) {
  if (!antes) return agora ? <b className="is-sobe">novo</b> : <b className="is-neutro">±0</b>;
  const p = Math.round(((agora - antes) / antes) * 100);
  return <b className={p > 0 ? 'is-sobe' : p < 0 ? 'is-desce' : 'is-neutro'}>{p > 0 ? `+${p}%` : `${p}%`}</b>;
}

function Cabeca({ icone, titulo, ir, rotuloIr }: { icone: React.ReactNode; titulo: string; ir?: () => void; rotuloIr?: string }) {
  return (
    <header>
      <span className="ci-redondo ci-redondo-claro" aria-hidden>
        {icone}
      </span>
      <h3>{titulo}</h3>
      {ir && (
        <button type="button" className="ci-seta" aria-label={rotuloIr || `Abrir ${titulo}`} onClick={ir}>
          <ArrowUpRight size={15} />
        </button>
      )}
    </header>
  );
}

type Foco = { id: string; icone: React.ReactNode; titulo: string; sub: string; tag?: string; quente?: boolean; onClick: () => void };

export function MesaModule({ ir, onToast }: { ir: IrDaMesa; onToast?: (m: string) => void }) {
  const [m, setM] = useState<Mesa | null>(null);
  const [erro, setErro] = useState('');
  useSegurarBoasVindas(!m && !erro);
  const [carregando, setCarregando] = useState(false);
  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      setM(await chamar<Mesa>('/api/mesa'));
      setErro('');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    } finally {
      setCarregando(false);
    }
  }, []);
  useEffect(() => {
    void carregar();
    const t = window.setInterval(() => void carregar(), 60_000);
    return () => window.clearInterval(t);
  }, [carregar]);

  if (!m) return <p className="cab-vazio">{erro || 'Montando sua mesa…'}</p>;
  const d = m.dados;
  const tem = (b: string) => m.blocos.includes(b) && d[b] && !(d[b] as { erro?: string }).erro;
  const chegou = async (id: string) => {
    try {
      await chamar(`/api/mesa/recepcao/${id}/chegou`, { method: 'POST' });
      onToast?.('Chegada marcada. Quem atende foi avisado.');
      void carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível marcar.');
    }
  };
  const ciente = async (p: Post) => {
    try {
      await chamar(`/api/equipe/mural/${p.id}/${p.pedeCiencia ? 'ciente' : 'lido'}`, { method: 'POST' });
      void carregar();
    } catch {}
  };
  const agoraH = new Date().getHours();

  // ── Agora: o que pede a pessoa primeiro ────────────────────────────────────
  const foco: Foco[] = [];
  if (tem('conversas') && d.conversas!.itens[0]) {
    const c = d.conversas!.itens[0];
    foco.push({ id: 'conv', icone: <MessageCircle size={15} />, titulo: c.nome, sub: d.conversas!.total > 1 ? `esperando resposta · mais ${d.conversas!.total - 1} na fila` : 'esperando resposta', tag: desde(c.desde), quente: true, onClick: () => ir.conversa(c.id) });
  }
  const proxChegada = tem('recepcao') ? d.recepcao!.itens.find((i) => !i.chegou && !i.feito) : undefined;
  if (proxChegada) foco.push({ id: 'rec', icone: <ConciergeBell size={15} />, titulo: proxChegada.cliente, sub: `${proxChegada.titulo}${proxChegada.quem ? ` · com ${proxChegada.quem}` : ''}`, tag: hora(proxChegada.inicio), onClick: () => ir.cliente(proxChegada.clienteId) });
  const atrasada = tem('etapas') ? d.etapas!.itens.find((e) => e.situacao === 'atrasada' || e.situacao === 'travada' || e.situacao === 'hoje') : undefined;
  if (atrasada)
    foco.push({ id: 'eta', icone: <ClipboardList size={15} />, titulo: atrasada.nome, sub: `${atrasada.cliente} · ${atrasada.processo}`, tag: atrasada.situacao === 'hoje' ? 'hoje' : atrasada.situacao, quente: atrasada.situacao !== 'hoje', onClick: () => ir.processo(atrasada.processoId) });
  const devedor = tem('cobranca') ? d.cobranca!.devedores[0] : undefined;
  if (devedor) foco.push({ id: 'dev', icone: <ReceiptText size={15} />, titulo: devedor.clienteId ? `Cobrar ${devedor.nome}` : 'Parcelas vencidas sem cliente', sub: `${curtoCents(devedor.valorCents)} em ${plural(devedor.qtd, 'parcela', 'parcelas')}`, tag: `${devedor.dias} dias`, quente: devedor.dias > 7, onClick: () => (devedor.clienteId ? ir.cliente(devedor.clienteId) : ir.aba('cash')) });
  const proposta = tem('propostas') ? d.propostas!.itens[d.propostas!.itens.length - 1] : undefined;
  if (proposta) foco.push({ id: 'pro', icone: <FileText size={15} />, titulo: `Retomar ${proposta.cliente}`, sub: `${proposta.titulo} · ${curto(proposta.valor)}`, tag: `há ${desde(proposta.desde)}`, onClick: () => ir.cliente(proposta.clienteId) });
  const garg = tem('gargalos') ? d.gargalos!.itens[0] : undefined;
  if (garg) foco.push({ id: 'gar', icone: <AlarmClock size={15} />, titulo: garg.titulo, sub: garg.texto, quente: true, onClick: () => ir.processo(garg.ir.id) });
  const proxEvento = tem('agenda') ? d.agenda!.itens.find((i) => i.pendente || (!i.diaInteiro && Date.parse(i.inicio) > Date.now())) : undefined;
  if (proxEvento) foco.push({ id: 'age', icone: <CalendarDays size={15} />, titulo: proxEvento.titulo, sub: proxEvento.pendente ? 'responda se vai' : proxEvento.sub, tag: proxEvento.diaInteiro ? 'hoje' : hora(proxEvento.inicio), onClick: () => (proxEvento.clienteId ? ir.cliente(proxEvento.clienteId) : ir.aba('equipe')) });

  // ── Resumo numa frase ──────────────────────────────────────────────────────
  const partes: string[] = [];
  if (tem('conversas')) partes.push(d.conversas!.total ? plural(d.conversas!.total, 'cliente esperando resposta', 'clientes esperando resposta') : 'ninguém esperando resposta');
  if (tem('recepcao') && d.recepcao!.total) partes.push(`${d.recepcao!.chegaram} de ${plural(d.recepcao!.total, 'cliente chegou', 'clientes chegaram')}`);
  if (tem('etapas') && d.etapas!.atrasadas) partes.push(plural(d.etapas!.atrasadas, 'etapa atrasada', 'etapas atrasadas'));
  if (tem('cobranca') && d.cobranca!.vencidoCents) partes.push(`${curtoCents(d.cobranca!.vencidoCents)} vencido para cobrar`);
  if (tem('vendas') && d.vendas!.mes.qtd) partes.push(`${plural(d.vendas!.mes.qtd, 'venda', 'vendas')} no mês`);
  const resumo = partes.length ? `${partes[0][0].toUpperCase()}${partes[0].slice(1)}${partes.length > 1 ? `, ${partes.slice(1).join(', ')}` : ''}.` : 'Tudo em dia por aqui.';

  // ── Medidores: até 4, na ordem do que o cargo mais usa ─────────────────────
  const medidores: React.ReactNode[] = [];
  if (tem('vendas')) {
    const v = d.vendas!;
    const minhas = v.escopo === 'minhas';
    const comValor = v.mes.valor !== null;
    const alvo = v.meta ?? (comValor ? v.passadoInteiro.valor : v.passadoInteiro.qtd) ?? 0;
    const feito = comValor ? v.mes.valor || 0 : v.mes.qtd;
    medidores.push(
      <article key="vendas" className="ci-cartao">
        <Cabeca icone={<TrendingUp size={15} />} titulo={minhas ? 'Minhas vendas no mês' : 'Vendas da unidade'} ir={() => ir.aba('kanban')} />
        <p className="ci-numero">
          <strong className="num">{comValor ? curto(v.mes.valor) : plural(v.mes.qtd, 'venda', 'vendas')}</strong>
          <span>
            <Variacao agora={comValor ? v.mes.valor || 0 : v.mes.qtd} antes={comValor ? v.passadoAteHoje.valor || 0 : v.passadoAteHoje.qtd} /> / mesmo dia do mês passado
          </span>
        </p>
        <Semicirculo
          valor={alvo ? pct(feito, alvo) : null}
          rotulo={v.meta ? 'da meta do mês' : 'do mês passado inteiro'}
          centro={alvo ? `${pct(feito, alvo)}%` : '—'}
          sub={alvo ? `${comValor ? curto(feito) : feito} de ${comValor ? curto(alvo) : alvo}` : 'sem base para comparar'}
        />
        <div className="ci-legenda">
          <span>{plural(v.mes.qtd, 'venda fechada', 'vendas fechadas')}</span>
        </div>
      </article>
    );
    if (v.funil.length) {
      const nomes = v.funil.map((f) => { const p = f.nome.split(/\s+/); return (p[0].length <= 3 && p[1] ? p[1] : p[0]).slice(0, 10); });
      const eixo = nomes.length <= 5 ? nomes : [nomes[0], nomes[Math.floor(nomes.length / 2)], nomes[nomes.length - 1]];
      medidores.push(
        <article key="funil" className="ci-cartao">
          <Cabeca icone={<Layers size={15} />} titulo={minhas ? 'Meu funil' : 'Funil da unidade'} ir={() => ir.aba('kanban')} />
          <p className="ci-numero">
            <strong className="num">{v.abertos.qtd}</strong>
            <span>em aberto{v.abertos.valor !== null ? ` · ${curto(v.abertos.valor)} na mesa` : ''}</span>
          </p>
          <Colunas valores={v.funil.map((f) => f.qtd)} eixo={eixo} titulo={(i, n) => `${v.funil[i].nome}: ${n}${v.funil[i].valor !== null ? ` · ${curto(v.funil[i].valor)}` : ''}`} />
        </article>
      );
    }
  }
  if (tem('cobranca')) {
    const c = d.cobranca!;
    medidores.push(
      <article key="recebido" className="ci-cartao">
        <Cabeca icone={<Wallet size={15} />} titulo="Recebido no mês" ir={() => ir.aba('cash')} />
        <p className="ci-numero">
          <strong className="num">{curtoCents(c.mes.recebidoCents)}</strong>
          <span>de {curtoCents(c.mes.previstoCents)} previstos</span>
        </p>
        <Semicirculo valor={pct(c.mes.recebidoCents, c.mes.previstoCents)} rotulo="do previsto no mês" centro={c.mes.previstoCents ? `${pct(c.mes.recebidoCents, c.mes.previstoCents)}%` : '—'} sub={`falta ${curtoCents(Math.max(0, c.mes.previstoCents - c.mes.recebidoCents))}`} />
      </article>,
      <article key="vencido" className="ci-cartao">
        <Cabeca icone={<Hourglass size={15} />} titulo="Vencido por idade" ir={() => ir.aba('cash')} />
        <p className="ci-numero">
          <strong className="num">{curtoCents(c.vencidoCents)}</strong>
          <span>{plural(c.faixas.reduce((s, f) => s + f.qtd, 0), 'parcela', 'parcelas')} em atraso</span>
        </p>
        <Colunas valores={c.faixas.map((f) => f.valorCents)} eixo={c.faixas.map((f) => f.rotulo)} titulo={(i) => `${c.faixas[i].rotulo}: ${curtoCents(c.faixas[i].valorCents)} (${c.faixas[i].qtd})`} />
      </article>,
      <article key="entra" className="ci-cartao">
        <Cabeca icone={<CircleDollarSign size={15} />} titulo="Entra nos próximos 7 dias" ir={() => ir.aba('cash')} />
        <p className="ci-numero">
          <strong className="num">{curtoCents(c.proximos7.reduce((s, x) => s + x.valorCents, 0))}</strong>
          <span>a receber · {curtoCents(c.pagar.semanaCents + c.pagar.vencidoCents)} a pagar</span>
        </p>
        <Colunas valores={c.proximos7.map((x) => x.valorCents)} eixo={c.proximos7.map((x, i) => (i === 0 ? 'hoje' : semana(x.dia)))} agora={0} destaque="nenhum" titulo={(i) => `${diaCurto(c.proximos7[i].dia)}: ${curtoCents(c.proximos7[i].valorCents)}`} />
      </article>
    );
  }
  if (tem('atendimento')) {
    const a = d.atendimento!;
    const horas = Array.from({ length: 17 }, (_, i) => i + 6);
    medidores.push(
      <article key="resposta" className="ci-cartao">
        <Cabeca icone={<Timer size={15} />} titulo="Meu tempo de resposta" ir={() => ir.aba('inbox')} />
        <p className="ci-numero">
          <strong className="num">{a.respostaMin == null ? '—' : `${Math.round(a.respostaMin)} min`}</strong>
          <span>
            <b className={a.respostaMin == null ? 'is-neutro' : a.respostaMin > 10 ? 'is-desce' : 'is-sobe'}>mediana</b> / 7 dias
          </span>
        </p>
        <div className="ci-relogio-caixa">
          <Relogio minutos={a.respostaMin} />
          <div className="ci-relogio-centro">
            <small>Comigo agora</small>
            <strong className="num">{a.comigo}</strong>
          </div>
        </div>
      </article>,
      <article key="hoje" className="ci-cartao">
        <Cabeca icone={<MessageCircle size={15} />} titulo={a.escopo === 'minhas' ? 'Minhas conversas hoje' : 'Conversas hoje'} ir={() => ir.aba('inbox')} />
        <p className="ci-numero">
          <strong className="num">{a.mensagensHoje}</strong>
          <span>
            {a.mensagensHoje === 1 ? 'mensagem' : 'mensagens'} de cliente · <b className="is-neutro">{a.finalizadasHoje}</b> finalizadas
          </span>
        </p>
        <Colunas valores={horas.map((h) => a.porHora[h] || 0)} eixo={['6h', '10h', '14h', '18h', '22h']} agora={agoraH - 6} titulo={(i, n) => `${horas[i]}h: ${n}`} />
      </article>
    );
  }
  if (tem('recepcao') && d.recepcao!.total) {
    const r = d.recepcao!;
    medidores.push(
      <article key="recepcao" className="ci-cartao">
        <Cabeca icone={<ConciergeBell size={15} />} titulo="Quem vem hoje" ir={() => ir.aba('meetings')} />
        <p className="ci-numero">
          <strong className="num">{r.total}</strong>
          <span>{r.total === 1 ? 'horário marcado' : 'horários marcados'}</span>
        </p>
        <Pilula valor={pct(r.chegaram, r.total)} rotulo="Já chegaram" centro={`${r.chegaram} de ${r.total}`} />
      </article>
    );
  }
  if (tem('caixa') && !tem('cobranca')) {
    const c = d.caixa!;
    medidores.push(
      <article key="caixa" className="ci-cartao">
        <Cabeca icone={<CircleDollarSign size={15} />} titulo="Caixa" ir={() => ir.aba('cash')} />
        <p className="ci-numero">
          <strong className="num">{curtoCents(c.recebidoMesCents)}</strong>
          <span>{c.vencidoCents ? <b className="is-desce">{curtoCents(c.vencidoCents)} vencido</b> : 'nada vencido'}</span>
        </p>
        <Pilula valor={pct(c.recebidoMesCents, c.recebidoMesCents + c.aReceberCents)} rotulo="A receber" centro={curtoCents(c.aReceberCents)} />
      </article>
    );
  }
  if (tem('gargalos')) {
    const n = d.gargalos!.numeros;
    const tot = n.emDia + n.emRisco + n.atrasados + n.travados;
    medidores.push(
      <article key="prazo" className="ci-cartao">
        <Cabeca icone={<ClipboardList size={15} />} titulo="Processos no prazo" ir={() => ir.aba('gestao')} />
        <p className="ci-numero">
          <strong className="num">{tot ? `${pct(n.emDia, tot)}%` : '—'}</strong>
          <span>
            <b className={n.atrasados ? 'is-desce' : 'is-sobe'}>{n.atrasados}</b> atrasados de {tot}
          </span>
        </p>
        <Pilula valor={tot ? pct(n.emDia, tot) : null} rotulo="Em risco" centro={String(n.emRisco)} />
        <div className="ci-legenda">
          <span><i className="is-ok" /> {n.emDia} em dia</span>
          <span><i className="is-atencao" /> {n.emRisco} em risco</span>
          <span><i className="is-critica" /> {n.atrasados + n.travados} atrasados</span>
        </div>
      </article>
    );
  }
  if (tem('equipe')) {
    const e = d.equipe!;
    medidores.push(
      <article key="equipe" className="ci-cartao">
        <Cabeca icone={<Users size={15} />} titulo="Equipe agora" ir={() => ir.aba('equipe')} />
        <p className="ci-numero">
          <strong className="num">{e.online}</strong>
          <span>online de {e.pessoas.length}{e.folga ? ` · ${e.folga} de folga` : ''}</span>
        </p>
        <Pilula valor={pct(e.online, e.pessoas.length)} rotulo="Trabalhando agora" centro={String(e.trabalhando)} />
      </article>
    );
  }
  if (tem('horas')) {
    const h = d.horas!;
    medidores.push(
      <article key="horas" className="ci-cartao">
        <Cabeca icone={<Timer size={15} />} titulo="Minhas horas" ir={() => ir.aba('processos')} />
        <p className="ci-numero">
          <strong className="num">{hm(h.hoje.feito)}</strong>
          <span>hoje{h.semana.extra ? <> · <b className="is-desce">{hm(h.semana.extra)} extra</b> na semana</> : ''}</span>
        </p>
        <Semicirculo valor={pct(h.hoje.feito, h.hoje.esperado)} rotulo="do dia" centro={h.hoje.esperado ? `${pct(h.hoje.feito, h.hoje.esperado)}%` : '—'} sub={h.cronometro ? `⏱ desde ${hora(h.cronometro.inicio)}` : `de ${hm(h.hoje.esperado)}`} />
      </article>
    );
  }
  if (tem('comissoes')) {
    const c = d.comissoes!;
    medidores.push(
      <article key="comissoes" className="ci-cartao">
        <Cabeca icone={<HandCoins size={15} />} titulo="Minhas comissões" ir={() => ir.aba('customers')} />
        <p className="ci-numero">
          <strong className="num">{curtoCents(c.aPagarCents)}</strong>
          <span>a receber · {curtoCents(c.pagasCents)} já recebidas</span>
        </p>
        <Pilula valor={pct(c.pagasCents, c.pagasCents + c.aPagarCents)} rotulo="Já recebidas" centro={c.quantas ? `${pct(c.pagasCents, c.pagasCents + c.aPagarCents) ?? 0}%` : '—'} />
      </article>
    );
  }
  const cartoes = medidores.slice(0, 4);
  // Bento: o primeiro gráfico de barras vai largo, em cima das listas; os medidores redondos
  // ficam empilhados na coluna da direita (o tempo de resposta embaixo das horas).
  const chave = (n: React.ReactNode) => String((n as React.ReactElement).key);
  const BARRAS = ['hoje', 'funil', 'vencido', 'entra'];
  const iLargo = cartoes.findIndex((n) => BARRAS.includes(chave(n)));
  const largo = iLargo >= 0 ? React.cloneElement(cartoes[iLargo] as React.ReactElement<{ className?: string }>, { className: 'ci-cartao is-largo' }) : null;
  const resto = cartoes.filter((_, i) => i !== iLargo).sort((a, b) => Number(chave(a) === 'resposta') - Number(chave(b) === 'resposta'));
  const lado = resto;
  const extras: React.ReactNode[] = [];

  // ── Listas: só as que têm o que mostrar ────────────────────────────────────
  const listas: React.ReactNode[] = [];
  if (tem('conversas') && d.conversas!.itens.length)
    listas.push(
      <section key="conversas" className="ci-bloco">
        <Cabeca icone={<MessageCircle size={15} />} titulo="Esperando resposta" ir={() => ir.aba('inbox')} />
        <ul className="ci-alertas mz-lista">
          {d.conversas!.itens.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => ir.conversa(c.id)}>
                <span className="mz-av">{c.nome.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase()}</span>
                <span>
                  <strong>{c.nome}</strong>
                  <small>{c.previa || '…'}</small>
                </span>
                <em className="mz-tag is-quente num">{desde(c.desde)}</em>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('recepcao'))
    listas.push(
      <section key="recepcao" className="ci-bloco">
        <Cabeca icone={<ConciergeBell size={15} />} titulo="Recepção" ir={() => ir.aba('meetings')} />
        {!d.recepcao!.itens.length && <p className="ci-vazio">Ninguém marcado para hoje na unidade.</p>}
        <ul className="ci-agenda">
          {d.recepcao!.itens.map((i) => (
            <li key={i.id} className="mz-rec">
              <span className="ci-agenda-hora num">{hora(i.inicio)}</span>
              <i style={{ background: i.chegou ? 'var(--ok)' : 'var(--tinta-3)' }} />
              <span>
                <strong>{i.cliente}</strong>
                <small>
                  {i.titulo}
                  {i.quem ? ` · com ${i.quem}` : ''}
                </small>
              </span>
              {i.chegou ? (
                <em className="mz-tag is-ok">
                  <Check size={11} /> {hora(i.chegou)}
                </em>
              ) : (
                <button type="button" className="mz-botao" onClick={() => chegou(i.id)}>
                  Chegou
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('cobranca') && d.cobranca!.devedores.length)
    listas.push(
      <section key="devedores" className="ci-bloco">
        <Cabeca icone={<ReceiptText size={15} />} titulo="Quem mais deve" ir={() => ir.aba('cash')} />
        <ul className="ci-unidades mz-devedores">
          {d.cobranca!.devedores.map((c) => (
            <li key={c.clienteId || c.nome}>
              <button type="button" onClick={() => (c.clienteId ? ir.cliente(c.clienteId) : ir.aba('cash'))}>
                <span className={`ci-saude ${c.dias > 30 ? 'is-critica' : 'is-atencao'}`} aria-hidden />
                <span className="ci-un-nome">
                  <strong>{c.nome}</strong>
                  <small>{plural(c.qtd, 'parcela', 'parcelas')} · há {c.dias} dias</small>
                </span>
                <span className="ci-un-num num">{curtoCents(c.valorCents)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('cobranca') && d.cobranca!.pagar.itens.length)
    listas.push(
      <section key="pagar" className="ci-bloco">
        <Cabeca icone={<Wallet size={15} />} titulo="A pagar até a semana que vem" ir={() => ir.aba('cash')} />
        <ul className="ci-agenda">
          {d.cobranca!.pagar.itens.map((p, k) => (
            <li key={k}>
              <span className="ci-agenda-hora num">{diaCurto(p.dia)}</span>
              <i style={{ background: p.dia < m.hoje ? 'var(--ci-acento)' : 'var(--tinta-3)' }} />
              <span>
                <strong>{p.titulo}</strong>
                <small>{p.dia < m.hoje ? 'vencida' : p.dia === m.hoje ? 'vence hoje' : 'a vencer'}</small>
              </span>
              <em className="mz-valor num">{curtoCents(p.valorCents)}</em>
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('etapas') && d.etapas!.itens.length)
    listas.push(
      <section key="etapas" className="ci-bloco">
        <Cabeca icone={<ClipboardList size={15} />} titulo="Minhas etapas" ir={() => ir.aba('processos')} />
        <ul className="ci-alertas mz-lista">
          {d.etapas!.itens.slice(0, 6).map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => ir.processo(e.processoId)}>
                <span className={`ci-saude ${e.situacao === 'atrasada' || e.situacao === 'travada' ? 'is-critica' : e.situacao === 'hoje' ? 'is-atencao' : ''}`} aria-hidden />
                <span>
                  <strong>{e.nome}</strong>
                  <small>
                    {e.cliente} · {e.processo}
                  </small>
                </span>
                <em className={`mz-tag ${e.situacao === 'atrasada' || e.situacao === 'travada' ? 'is-quente' : ''}`}>{e.situacao === 'travada' ? 'travada' : e.prevista ? diaCurto(e.prevista) : 'sem data'}</em>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('propostas') && d.propostas!.itens.length)
    listas.push(
      <section key="propostas" className="ci-bloco">
        <Cabeca icone={<FileText size={15} />} titulo="Propostas esperando o cliente" ir={() => ir.aba('proposals')} />
        <ul className="ci-alertas mz-lista">
          {d.propostas!.itens.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => ir.cliente(p.clienteId)}>
                <span className="mz-av">{p.cliente.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</span>
                <span>
                  <strong>{p.cliente}</strong>
                  <small>
                    {p.titulo} · há {desde(p.desde)}
                  </small>
                </span>
                <em className="mz-valor num">{curto(p.valor)}</em>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('equipe') && d.equipe!.pessoas.length)
    listas.push(
      <section key="equipe" className="ci-bloco">
        <Cabeca icone={<Users size={15} />} titulo="Equipe hoje" ir={() => ir.aba('equipe')} />
        <ul className="ci-alertas mz-lista">
          {d.equipe!.pessoas.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => ir.aba('equipe')}>
                <span className={`mz-av ${p.estado === 'online' ? 'is-online' : ''}`}>{p.nome.split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</span>
                <span>
                  <strong>{p.nome}</strong>
                  <small>
                    {p.estado === 'folga' ? 'de folga' : p.estado === 'online' ? 'online' : 'fora'}
                    {p.plantao ? ' · plantão' : ''}
                    {p.cronometro ? ` · ⏱ ${p.cronometro.descricao || 'trabalhando'}` : ''}
                    {p.compromissos ? ` · ${plural(p.compromissos, 'compromisso', 'compromissos')}` : ''}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  if (tem('gargalos') && (d.gargalos!.itens.length || d.gargalos!.gargalos.length))
    listas.push(
      <section key="gargalos" className="ci-bloco">
        <Cabeca icone={<AlarmClock size={15} />} titulo="O que está travando" ir={() => ir.aba('gestao')} />
        <ul className="ci-alertas">
          {d.gargalos!.itens.map((i, k) => (
            <li key={k}>
              <button type="button" onClick={() => ir.processo(i.ir.id)}>
                <AlarmClock size={15} />
                <span>
                  <strong>{i.titulo}</strong>
                  <small>{i.texto}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {d.gargalos!.gargalos.length > 0 && <p className="ci-vazio">Onde mais atrasa: {d.gargalos!.gargalos.map((g) => g.nome).join(' · ')}</p>}
      </section>
    );
  // Agenda + mural sempre fecham a página, compactos.
  const agenda = tem('agenda') ? d.agenda!.itens : [];
  const posts = tem('mural') ? d.mural!.posts : [];
  if (tem('agenda') || tem('mural'))
    listas.push(
      <section key="agenda" className="ci-bloco">
        <Cabeca icone={<CalendarDays size={15} />} titulo="Minha agenda de hoje" ir={() => ir.aba('equipe')} rotuloIr="Abrir calendário" />
        {agenda.length ? (
          <ul className="ci-agenda">
            {agenda.slice(0, 5).map((i) => (
              <li key={`${i.tipo}-${i.id}`}>
                <span className="ci-agenda-hora num">{i.diaInteiro ? 'dia' : hora(i.inicio)}</span>
                <i style={{ background: i.cor }} />
                <span>
                  {i.clienteId ? (
                    <button type="button" className="mz-link" onClick={() => ir.cliente(i.clienteId!)}>
                      {i.titulo}
                    </button>
                  ) : (
                    <strong>{i.titulo}</strong>
                  )}
                  <small>{i.pendente ? <b className="mz-pede">responda se vai</b> : i.sub}</small>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ci-vazio">Agenda livre hoje.</p>
        )}
        {posts.length > 0 && (
          <div className="ci-mural">
            <h4>
              <Megaphone size={13} /> Mural
            </h4>
            {posts.slice(0, 3).map((p) => {
              const visto = p.pedeCiencia ? p.ciente : p.lido;
              return (
                <div key={p.id} className="mz-post">
                  <span>
                    <strong>
                      {p.fixado && <Pin size={11} aria-label="fixado" />} {p.titulo}
                    </strong>
                    <small>
                      {p.autor} · {p.onde}
                    </small>
                  </span>
                  {visto ? (
                    <em className="mz-tag is-ok">
                      <Check size={11} /> {p.pedeCiencia ? 'ciente' : 'lido'}
                    </em>
                  ) : (
                    <button type="button" className={`mz-botao ${p.pedeCiencia ? 'is-pede' : ''}`} onClick={() => ciente(p)} title={p.texto}>
                      {p.pedeCiencia ? 'Estou ciente' : 'Lido'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );

  // Na ordem que o cargo escolheu os blocos; agenda e mural sempre por último.
  const BLOCO_DA_LISTA: Record<string, string> = { devedores: 'cobranca', pagar: 'cobranca', agenda: '~' };
  const posicao = (k: string) => {
    const b = BLOCO_DA_LISTA[k] ?? k;
    const i = m.blocos.indexOf(b);
    return b === '~' ? 999 : i < 0 ? 500 : i;
  };
  const ordenadas = [...listas].sort((a, b) => posicao(String((a as React.ReactElement).key)) - posicao(String((b as React.ReactElement).key)));

  return (
    <div className="ci mz">
      <section className="mz-palco">
        <div className="mz-esq">
          <p className="ci-kicker">
            {(() => {
              const t = new Date(`${m.hoje}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
              return t.charAt(0).toUpperCase() + t.slice(1);
            })()}
            {m.pessoa.cargo && <span className="mz-cargo">{m.pessoa.cargo}</span>}
            <button type="button" className="mz-atualizar" onClick={() => void carregar()} disabled={carregando} aria-label="Atualizar" title="Atualizar">
              <RefreshCw size={13} className={carregando ? 'gira' : ''} />
            </button>
          </p>
          <h1 className="ci-titulo">
            {saudacao()}, {m.pessoa.nome.split(' ')[0] || 'você'}
          </h1>
          <p className="ci-sub">{resumo}</p>
        </div>
        <div className="ci-vidro mz-agora">
          <header>
            <strong>Agora</strong>
            <small>{foco.length ? 'o que pede você primeiro' : 'nada urgente'}</small>
          </header>
          {foco.length ? (
            <ul>
              {foco.slice(0, 4).map((f) => (
                <li key={f.id}>
                  <button type="button" onClick={f.onClick}>
                    <span className="ci-redondo ci-redondo-claro" aria-hidden>
                      {f.icone}
                    </span>
                    <span className="mz-agora-txt">
                      <strong>{f.titulo}</strong>
                      <small>{f.sub}</small>
                    </span>
                    {f.tag && <em className={`mz-tag ${f.quente ? 'is-quente' : ''}`}>{f.tag}</em>}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ci-vazio">Tudo em dia. Aproveite para adiantar o que vem.</p>
          )}
        </div>
      </section>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}

      {(cartoes.length > 0 || listas.length > 0) && (
        <div className={`mz-grade ${lado.length ? '' : 'sem-lado'}`}>
          <div className="mz-principal">
            {largo}
            {extras.length > 0 && <div className="mz-extras">{extras}</div>}
            {listas.length > 0 && <div className="mz-listas">{ordenadas}</div>}
          </div>
          {lado.length > 0 && <div className="mz-lado">{lado}</div>}
        </div>
      )}
    </div>
  );
}
