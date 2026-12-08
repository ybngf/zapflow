import React, { useMemo, useRef, useState } from 'react';
import { MaisItens } from './ui/AosPoucos';
import { BuscaCliente } from './ui/BuscaCliente';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  FileText,
  Flame,
  Globe,
  GripVertical,
  History,
  Inbox,
  Layers,
  MessageSquare,
  Package,
  PawPrint,
  Pencil,
  Plus,
  Scissors,
  Search,
  ShoppingBag,
  Stethoscope,
  Trash2,
  Truck,
  UtensilsCrossed,
  Wallet,
  Wrench,
  X,
  XCircle,
  Archive as ArchiveIcon,
  GitBranch,
} from 'lucide-react';
import type { BootstrapData, Contact, KanbanHistoryItem, OrderItem } from '../types';
import { EnergyBar, RingGauge, SegmentBlocks } from './BentoWidgets';
import { emitZapFlowSync } from '../lib/liveSync';

const KANBAN_MIME = 'application/x-zapflow-kanban';

const fmtMoney = (v: number) =>
  Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });

const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

interface Props {
  data: BootstrapData;
  setData: React.Dispatch<React.SetStateAction<BootstrapData | null>>;
  funnelMode: 'comercial' | 'operacional';
  setFunnelMode: (m: 'comercial' | 'operacional') => void;
  showNewOrder: boolean;
  setShowNewOrder: React.Dispatch<React.SetStateAction<boolean>>;
  ordCustomer: string;
  setOrdCustomer: (v: string) => void;
  ordProdId: string;
  setOrdProdId: (v: string) => void;
  ordQty: string;
  setOrdQty: (v: string) => void;
  ordNotes: string;
  setOrdNotes: (v: string) => void;
  reloadBootstrap: () => Promise<void>;
  toast: (msg: string) => void;
  openChat: (contactId: string) => void;
  openFinance: () => void;
  openInbox: () => void;
}

export function KanbanModule({
  data,
  setData,
  funnelMode,
  setFunnelMode,
  showNewOrder,
  setShowNewOrder,
  ordCustomer,
  setOrdCustomer,
  ordProdId,
  setOrdProdId,
  ordQty,
  setOrdQty,
  ordNotes,
  setOrdNotes,
  reloadBootstrap,
  toast,
  openChat,
  openFinance,
  openInbox,
}: Props) {
  const [editingStages, setEditingStages] = useState(false);
  // Vários funis (V2): o Principal é o de sempre; os outros vêm de /api/funis.
  const [funilAtual, setFunilAtual] = useState('principal');
  const [novoFunil, setNovoFunil] = useState<string | null>(null);
  const funisExtras = (data.funis || []).filter((f) => !f.principal && !f.arquivado);
  const funilExtra = funisExtras.find((f) => f.id === funilAtual) || null;
  const etapasDeFunisExtras = useMemo(() => new Set((data.funis || []).filter((f) => !f.principal).flatMap((f) => f.etapas.map((e) => e.id))), [data.funis]);
  const doFunilAtual = (c: Contact) => (funilExtra ? c.funil_id === funilExtra.id : !c.funil_id || !(data.funis || []).some((f) => f.id === c.funil_id && !f.principal));
  const [newStageLabel, setNewStageLabel] = useState('');
  const [sortMode, setSortMode] = useState<'manual' | 'value_desc' | 'recent'>('manual');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCanceledOrders, setShowCanceledOrders] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<KanbanHistoryItem[]>(data.kanbanHistory || []);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [ordContactId, setOrdContactId] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Estado + Ref de drag para confiabilidade total entre Safari/Chrome/WebKit
  const dragRef = useRef<{ board: 'commercial' | 'operational'; id: string } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Cada coluna desenha 30 cartões e traz mais ao rolar (10 mil leads travavam o Funil).
  const PASSO_RAIA = 30;
  const [limiteRaia, setLimiteRaia] = useState<Record<string, number>>({});
  const maisNaRaia = (id: string) => setLimiteRaia((m) => ({ ...m, [id]: (m[id] || PASSO_RAIA) + PASSO_RAIA }));
  const [dropTarget, setDropTarget] = useState<{ stageId: string; index: number | null } | null>(null);

  const commercialStages = useMemo(() => {
    const base = funilExtra
      ? funilExtra.etapas
      : data.commercialStages?.length
      ? data.commercialStages
      : [
          { id: 'novo', label: 'Novo' },
          { id: 'qualificacao', label: 'Em análise' },
          { id: 'proposta', label: 'Proposta' },
          { id: 'reuniao', label: 'Reunião' },
          { id: 'fechado', label: 'Fechado' },
        ];
    const known = new Set(base.map((s) => s.id));
    const extras: { id: string; label: string }[] = [];
    // Cliente numa etapa que não é deste funil (ex.: "Perdido") ganha a coluna "Outros", sem sumir do quadro.
    for (const c of data.contacts) {
      if (!doFunilAtual(c)) continue;
      if (c.stage && !known.has(c.stage) && !etapasDeFunisExtras.has(c.stage)) {
        known.add(c.stage);
        extras.push({ id: c.stage, label: `Outros (${c.stage})` });
      }
    }
    return [...base, ...extras];
  }, [data.commercialStages, data.contacts, funilExtra, etapasDeFunisExtras]);

  const operationalStages = useMemo(() => {
    const base = data.operationalStages?.length
      ? data.operationalStages
      : [
          { id: 'recebido', label: 'Recebido' },
          { id: 'preparo', label: 'Em andamento' },
          { id: 'entrega', label: 'Pronto / Envio' },
          { id: 'concluido', label: 'Concluído' },
        ];
    const known = new Set(base.map((s) => s.id));
    const extras: { id: string; label: string }[] = [];
    for (const o of data.orders) {
      if (o.op_stage && o.op_stage !== 'cancelado' && !known.has(o.op_stage)) {
        known.add(o.op_stage);
        extras.push({ id: o.op_stage, label: `Outros (${o.op_stage})` });
      }
    }
    if (showCanceledOrders) {
      extras.push({ id: 'cancelado', label: 'Cancelados' });
    }
    return [...base, ...extras];
  }, [data.operationalStages, data.orders, showCanceledOrders]);

  const um = data.unifiedMetrics;
  const byContactFin = um?.byContactFinancial || {};
  const byOrderFin = um?.byOrderFinancial || {};

  // Métricas 100% reais da fonte unificada (fallback calculado de forma idêntica ao backend)
  const closedIds = new Set(['fechado', 'ganho', 'won', 'concluido']);
  const lostIds = new Set(['perdido', 'lost', 'cancelado', 'descartado']);
  const activeNegotiationContacts = data.contacts.filter((c) => !closedIds.has(c.stage) && !lostIds.has(c.stage));
  const negotiationCount = um?.commercial.negotiationCount ?? activeNegotiationContacts.length;
  const negotiationValue =
    um?.commercial.negotiationValueBrl ??
    activeNegotiationContacts.reduce((s, c) => s + (Number(c.deal_value) || 0), 0);
  const closedCount = um?.commercial.closedDealsCount ?? data.contacts.filter((c) => closedIds.has(c.stage)).length;
  const conversionPct = um?.commercial.conversionRatePct ?? (data.contacts.length > 0 ? Math.round((closedCount / data.contacts.length) * 100) : null);

  const validOrders = data.orders.filter((o) => o.op_stage !== 'cancelado');
  const activeOrdersCount = um?.orders.activeCount ?? validOrders.filter((o) => o.op_stage !== 'concluido').length;
  const completedOrdersCount = um?.orders.completedCount ?? validOrders.filter((o) => o.op_stage === 'concluido').length;
  const completionPct = um?.orders.completionRatePct ?? (validOrders.length > 0 ? Math.round((completedOrdersCount / validOrders.length) * 100) : null);

  const finResult = um?.finance.operatingResultBrl ?? 0;
  const finBalance = um?.finance.accountsBalanceBrl ?? 0;
  const finMarginPct = um?.finance.operatingMarginPct ?? null;

  const totalBoardCommercialValue = data.contacts.reduce((sum, c) => sum + (Number(c.deal_value) || 0), 0);
  const totalBoardOperationalValue = validOrders.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const boardParam = funnelMode === 'comercial' ? 'commercial' : 'operational';
      const r = await fetch(`/api/kanban/history?board=${boardParam}&limit=60`);
      const out = await r.json();
      if (out.ok) setHistoryItems(out.history || []);
    } catch {
      toast('Falha ao carregar histórico do Kanban.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const sortContacts = (list: Contact[]) => {
    const arr = [...list];
    if (sortMode === 'value_desc') return arr.sort((a, b) => (Number(b.deal_value) || 0) - (Number(a.deal_value) || 0));
    if (sortMode === 'recent') return arr.sort((a, b) => String(b.last_message_at || b.created_at).localeCompare(String(a.last_message_at || a.created_at)));
    return arr.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(b.last_message_at || b.created_at).localeCompare(String(a.last_message_at || a.created_at)));
  };

  const sortOrders = (list: OrderItem[]) => {
    const arr = [...list];
    if (sortMode === 'value_desc') return arr.sort((a, b) => (Number(b.total_amount) || 0) - (Number(a.total_amount) || 0));
    if (sortMode === 'recent') return arr.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    return arr.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) || String(b.created_at).localeCompare(String(a.created_at)));
  };

  // Movimentação atômica com atualização otimista + rollback em erro
  const moveCard = async (
    board: 'commercial' | 'operational',
    entityId: string,
    toStage: string,
    toIndex: number | null = null
  ) => {
    const snapshotContacts = data.contacts;
    const snapshotOrders = data.orders;
    setBusyId(entityId);

    // Atualização otimista imediata (preserva fluidez visual)
    if (board === 'commercial') {
      setData((prev) => {
        if (!prev) return prev;
        const moving = prev.contacts.find((c) => c.id === entityId);
        if (!moving) return prev;
        const dest = sortContacts(prev.contacts.filter((c) => c.stage === toStage && c.id !== entityId));
        const pos = toIndex === null ? dest.length : Math.max(0, Math.min(dest.length, toIndex));
        dest.splice(pos, 0, { ...moving, stage: toStage });
        const orderMap = new Map(dest.map((item, idx) => [item.id, idx]));
        return {
          ...prev,
          contacts: prev.contacts.map((c) =>
            c.id === entityId
              ? { ...c, stage: toStage, sort_order: pos }
              : orderMap.has(c.id)
                ? { ...c, sort_order: orderMap.get(c.id) }
                : c
          ),
        };
      });
    } else {
      setData((prev) => {
        if (!prev) return prev;
        const moving = prev.orders.find((o) => o.id === entityId);
        if (!moving) return prev;
        const dest = sortOrders(prev.orders.filter((o) => o.op_stage === toStage && o.id !== entityId));
        const pos = toIndex === null ? dest.length : Math.max(0, Math.min(dest.length, toIndex));
        dest.splice(pos, 0, { ...moving, op_stage: toStage });
        const orderMap = new Map(dest.map((item, idx) => [item.id, idx]));
        return {
          ...prev,
          orders: prev.orders.map((o) =>
            o.id === entityId
              ? { ...o, op_stage: toStage, sort_order: pos }
              : orderMap.has(o.id)
                ? { ...o, sort_order: orderMap.get(o.id) }
                : o
          ),
        };
      });
    }

    try {
      const res = await fetch('/api/kanban/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ board, entityId, toStage, toIndex }),
      });
      const out = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !out.ok) {
        throw new Error(out.error || 'Não foi possível movimentar o registro.');
      }
      await reloadBootstrap();
      emitZapFlowSync(['kanban', 'finance', 'customers', 'dashboard']);
      if (historyOpen) await loadHistory();

      if (out.paymentNotice) {
        toast(out.paymentNotice);
      } else {
        const stages = board === 'commercial' ? commercialStages : operationalStages;
        const label = stages.find((s) => s.id === toStage)?.label || (toStage === 'cancelado' ? 'Cancelados' : toStage);
        toast(board === 'commercial' ? `Lead movido para ${label}` : `Pedido movido para ${label}`);
      }
    } catch (err: any) {
      // Reversão visual completa em erro!
      setData((prev) => (prev ? { ...prev, contacts: snapshotContacts, orders: snapshotOrders } : prev));
      toast(`Erro ao mover: ${err?.message || 'falha de comunicação'} — posição restaurada.`);
    } finally {
      setBusyId(null);
    }
  };

  const saveStagesList = async (kind: 'commercial' | 'operational', nextList: { id: string; label: string }[], msg: string) => {
    try {
      const extra = kind === 'commercial' && funilExtra;
      const r = extra
        ? await fetch(`/api/funis/${funilExtra.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ etapas: nextList }) })
        : await fetch('/api/settings/stages', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, stages: nextList }),
          });
      const out = await r.json();
      if (!r.ok || (!extra && !out.ok)) {
        toast(out.error || 'Não foi possível salvar as etapas.');
        return;
      }
      await reloadBootstrap();
      emitZapFlowSync(['kanban']);
      toast(msg);
    } catch {
      toast('Falha ao salvar etapas.');
    }
  };

  const getStageIcon = (id: string) => {
    if (id === 'novo') return Inbox;
    if (id === 'qualificacao') return Search;
    if (id === 'proposta') return FileText;
    if (id === 'reuniao') return Calendar;
    if (id === 'fechado') return CheckCircle2;
    return Layers;
  };

  const getLeadVisual = (c: Contact) => {
    const text = `${(c.dossier?.tags || []).join(' ')} ${c.dossier?.pain || ''} ${c.niche || ''}`.toLowerCase();
    if (/restaurante|card[aá]pio|delivery/.test(text)) return { Icon: UtensilsCrossed, label: 'Gastronomia', tone: 'warm' };
    if (/academia|suplemento|pilates|fitness/.test(text)) return { Icon: Dumbbell, label: 'Fitness', tone: 'blue' };
    if (/im[oó]v|imobili/.test(text)) return { Icon: Building2, label: 'Imobiliário', tone: 'slate' };
    if (/cl[ií]nica|odonto|est[eé]tica/.test(text)) return { Icon: Stethoscope, label: 'Saúde', tone: 'teal' };
    if (/barbearia|sal[aã]o/.test(text)) return { Icon: Scissors, label: 'Barbearia', tone: 'warm' };
    if (/pet|banho|tosa/.test(text)) return { Icon: PawPrint, label: 'Pet Care', tone: 'violet' };
    if (/roupa|loja|e-commerce|cat[aá]logo/.test(text)) return { Icon: ShoppingBag, label: 'Varejo', tone: 'blue' };
    if (/site|landing/.test(text)) return { Icon: Globe, label: 'Digital', tone: 'slate' };
    return { Icon: Briefcase, label: 'Serviços', tone: 'slate' };
  };

  const finBadgeLabel = (status?: string) => {
    if (status === 'paid') return { text: 'Pago', tone: 'ok' };
    if (status === 'partial') return { text: 'Parcial', tone: 'warn' };
    if (status === 'overdue') return { text: 'Vencido', tone: 'alerta' };
    if (status === 'pending') return { text: 'A receber', tone: 'warn' };
    if (status === 'canceled') return { text: 'Cancelado', tone: 'muted' };
    return null;
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredContacts = useMemo(
    () =>
      data.contacts.filter((c) => {
        if (!doFunilAtual(c)) return false;
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          (c.phone || '').includes(q) ||
          (c.dossier?.pain || '').toLowerCase().includes(q)
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.contacts, q, funilAtual, data.funis]
  );

  const filteredOrders = useMemo(
    () =>
      data.orders.filter((o) => {
        if (!showCanceledOrders && o.op_stage === 'cancelado') return false;
        if (!q) return true;
        return (
          o.customer_name.toLowerCase().includes(q) ||
          o.item_name.toLowerCase().includes(q) ||
          (o.notes || '').toLowerCase().includes(q)
        );
      }),
    [data.orders, q, showCanceledOrders]
  );

  const populatedCommercialStages = commercialStages.filter((s) => data.contacts.some((c) => c.stage === s.id)).length;

  return (
    <div className="miolo" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* KPIs 100% reais sincronizados com a fonte unificada e Financeiro 3.0 */}
      <div className="bento-grid-4">
        <article className="bento-card bento-dark-accent">
          <div className="bento-head">
            <div>
              <div className="bento-title">Negociações ativas</div>
              <div className="bento-sub">
                {closedCount} fechada(s) · {data.contacts.length} total
              </div>
            </div>
            <button className="bento-arrow" type="button" onClick={openInbox} aria-label="Abrir conversas">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="bento-big">{negotiationCount}</div>
          <div className="bento-meta-row">
            <div>
              <span className="bento-meta-k">Taxa fechamento</span>
              <span className="bento-meta-v mono">{conversionPct !== null ? `${conversionPct}%` : '—'}</span>
            </div>
            <div>
              <span className="bento-meta-k">Aguardando resp.</span>
              <span className="bento-meta-v mono">{um?.conversations.awaitingReplyCount ?? 0}</span>
            </div>
          </div>
        </article>

        <article className="bento-card">
          <div className="bento-head">
            <div>
              <div className="bento-title">Pipeline em negociação</div>
              <div className="bento-sub">Etapas abertas (exclui fechados)</div>
            </div>
            <button className="bento-arrow" type="button" onClick={() => setFunnelMode('comercial')} aria-label="Ver funil comercial">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="bento-big mono">{fmtMoney(negotiationValue)}</div>
          <SegmentBlocks
            filled={Math.min(5, populatedCommercialStages)}
            total={5}
            color="var(--azul-eletrico)"
          />
        </article>

        <article className="bento-card">
          <div className="bento-head">
            <div>
              <div className="bento-title">Pedidos na esteira</div>
              <div className="bento-sub">Execução operacional</div>
            </div>
            <button className="bento-arrow" type="button" onClick={() => setFunnelMode('operacional')} aria-label="Ver pedidos">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="bento-main-row">
            <div className="bento-big">{validOrders.length}</div>
            <RingGauge
              percent={completionPct ?? 0}
              label={completionPct !== null ? `${completionPct}%` : '—'}
              color="var(--azul-eletrico)"
            />
          </div>
          <div className="bento-meta-row">
            <div><span className="bento-meta-k">Ativos</span><span className="bento-meta-v">{activeOrdersCount}</span></div>
            <div><span className="bento-meta-k">Concluídos</span><span className="bento-meta-v">{completedOrdersCount}</span></div>
          </div>
        </article>

        <article className="bento-card bento-dark-accent">
          <div className="bento-head">
            <div>
              <div className="bento-title">Resultado gerencial (30d)</div>
              <div className="bento-sub">Saldo em caixa: {fmtMoney(finBalance)}</div>
            </div>
            <button className="bento-arrow" type="button" onClick={openFinance} aria-label="Abrir financeiro">
              <ArrowUpRight size={15} />
            </button>
          </div>
          <div className="bento-big mono">{fmtMoney(finResult)}</div>
          <EnergyBar
            percent={finMarginPct !== null ? Math.max(0, Math.min(100, Math.round(finMarginPct))) : 0}
            color="var(--lima)"
          />
        </article>
      </div>

      {/* Barra de controle do Kanban */}
      <div className="kb-toolbar">
        <div className="segmentado" role="tablist" aria-label="Tipo de funil">
          <button
            type="button"
            role="tab"
            aria-selected={funnelMode === 'comercial'}
            className={funnelMode === 'comercial' ? 'active' : ''}
            onClick={() => setFunnelMode('comercial')}
          >
            Comercial ({data.contacts.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={funnelMode === 'operacional'}
            className={funnelMode === 'operacional' ? 'active' : ''}
            onClick={() => setFunnelMode('operacional')}
          >
            Operacional · Pedidos ({validOrders.length})
          </button>
        </div>

        <div className="kb-toolbar-right">
          <label className="kb-search">
            <Search size={14} />
            <input
              type="search"
              placeholder={funnelMode === 'comercial' ? 'Buscar lead...' : 'Buscar pedido...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </label>
          <select
            className="trk-assign-select"
            aria-label="Ordenação das colunas"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as any)}
          >
            <option value="manual">Ordem manual</option>
            <option value="value_desc">Maior valor</option>
            <option value="recent">Mais recentes</option>
          </select>
          {funnelMode === 'operacional' && (
            <button
              type="button"
              className={`btn ${showCanceledOrders ? 'btn-acao' : ''}`}
              onClick={() => setShowCanceledOrders((v) => !v)}
            >
              Cancelados ({data.orders.filter((o) => o.op_stage === 'cancelado').length})
            </button>
          )}
          <button
            className="btn"
            type="button"
            onClick={() => {
              setHistoryOpen(true);
              loadHistory();
            }}
          >
            <History size={14} /> Histórico
          </button>
          <button className="btn" type="button" onClick={() => setEditingStages((v) => !v)}>
            <Pencil size={14} /> Etapas
          </button>
          <button className="btn btn-acao" type="button" onClick={() => setShowNewOrder((v) => !v)}>
            <Plus size={15} /> Registrar pedido
          </button>
        </div>
      </div>

      {/* Editor de etapas com reordenação e proteção contra órfãos */}
      {editingStages && (
        <section className="folha" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="folha-titulo">
            <span>Personalizar etapas ({funnelMode === 'comercial' ? `Funil ${funilExtra ? funilExtra.nome : 'Principal'}` : 'Funil Operacional'})</span>
            <button className="btn btn-quieto" type="button" onClick={() => setEditingStages(false)}>Fechar</button>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {(funnelMode === 'comercial' ? (funilExtra ? funilExtra.etapas : data.commercialStages) : data.operationalStages).map((st, idx, arr) => (
              <div key={st.id} className="kb-stage-chip">
                <input
                  className="input"
                  style={{ width: 150 }}
                  defaultValue={st.label}
                  onBlur={async (e) => {
                    const label = e.target.value.trim();
                    if (!label || label === st.label) return;
                    const list = [...arr];
                    list[idx] = { ...list[idx], label };
                    await saveStagesList(funnelMode === 'comercial' ? 'commercial' : 'operational', list, 'Nome da etapa atualizado');
                  }}
                />
                {idx > 0 && (
                  <button
                    type="button"
                    className="lead-btn"
                    title="Mover etapa para esquerda"
                    onClick={() => {
                      const list = [...arr];
                      [list[idx - 1], list[idx]] = [list[idx], list[idx - 1]];
                      saveStagesList(funnelMode === 'comercial' ? 'commercial' : 'operational', list, 'Ordem das etapas atualizada');
                    }}
                  >
                    <ChevronLeft size={13} />
                  </button>
                )}
                {idx < arr.length - 1 && (
                  <button
                    type="button"
                    className="lead-btn"
                    title="Mover etapa para direita"
                    onClick={() => {
                      const list = [...arr];
                      [list[idx + 1], list[idx]] = [list[idx], list[idx + 1]];
                      saveStagesList(funnelMode === 'comercial' ? 'commercial' : 'operational', list, 'Ordem das etapas atualizada');
                    }}
                  >
                    <ChevronRight size={13} />
                  </button>
                )}
                {arr.length > 2 && (
                  <button
                    type="button"
                    className="lead-btn"
                    title="Remover etapa (somente se vazia)"
                    onClick={() => {
                      const list = arr.filter((_, i) => i !== idx);
                      saveStagesList(funnelMode === 'comercial' ? 'commercial' : 'operational', list, 'Etapa removida');
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, maxWidth: 420 }}>
            <input
              className="input"
              placeholder="Nova etapa (ex: Aguardando documentos, Em rota...)"
              value={newStageLabel}
              onChange={(e) => setNewStageLabel(e.target.value)}
            />
            <button
              className="btn"
              type="button"
              onClick={async () => {
                if (!newStageLabel.trim()) return;
                const base = funnelMode === 'comercial' ? (funilExtra ? funilExtra.etapas : data.commercialStages) : data.operationalStages;
                const id = newStageLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_');
                const list = [...base, { id: id || `etapa_${base.length + 1}`, label: newStageLabel.trim() }];
                setNewStageLabel('');
                await saveStagesList(funnelMode === 'comercial' ? 'commercial' : 'operational', list, 'Etapa adicionada');
              }}
            >
              <Plus size={15} /> Adicionar
            </button>
          </div>
        </section>
      )}

      {/* Formulário de Novo Pedido com vínculo opcional de cliente */}
      {showNewOrder && (
        <section className="folha kb-new-order">
          <div>
            <label className="rotulo">Cliente cadastrado (opcional)</label>
            <BuscaCliente
              clientes={data.contacts}
              valor={ordContactId}
              rotuloVazio="Cliente avulso"
              onChange={(cid, found) => {
                setOrdContactId(cid);
                if (found) setOrdCustomer(found.name);
              }}
            />
          </div>
          <div>
            <label className="rotulo">Nome no pedido</label>
            <input className="input" placeholder="Nome do cliente" value={ordCustomer} onChange={(e) => setOrdCustomer(e.target.value)} />
          </div>
          <div>
            <label className="rotulo">Produto / Item</label>
            <select className="select" value={ordProdId} onChange={(e) => setOrdProdId(e.target.value)}>
              <option value="">Selecione um item...</option>
              {data.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({fmtMoney(p.price)} · {p.stock < 0 ? 'Ilimitado' : `Est: ${p.stock}`})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="rotulo">Qtd.</label>
            <input className="input mono" type="number" min={1} value={ordQty} onChange={(e) => setOrdQty(e.target.value)} />
          </div>
          <div>
            <label className="rotulo">Observação</label>
            <input className="input" placeholder="Prazo, entrega ou detalhe" value={ordNotes} onChange={(e) => setOrdNotes(e.target.value)} />
          </div>
          <button
            className="btn btn-acao"
            type="button"
            onClick={async () => {
              const r = await fetch('/api/orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contact_id: ordContactId || null,
                  customer_name: ordCustomer || 'Cliente Balcão',
                  product_id: ordProdId || null,
                  quantity: Number(ordQty) || 1,
                  notes: ordNotes,
                }),
              });
              const out = await r.json();
              if (out.ok) {
                setOrdContactId('');
                setOrdCustomer('');
                setOrdNotes('');
                setOrdQty('1');
                setShowNewOrder(false);
                setFunnelMode('operacional');
                await reloadBootstrap();
                emitZapFlowSync(['kanban', 'finance', 'catalog', 'dashboard']);
                if (out.lowStockAlert) {
                  toast(`Estoque baixo: ${out.lowStockAlert.name} (${out.lowStockAlert.stock} un.) — título a receber lançado no Financeiro.`);
                } else {
                  toast('Pedido criado na esteira e título a receber lançado no Financeiro (pendente).');
                }
              } else {
                toast(out.error || 'Falha ao criar pedido.');
              }
            }}
          >
            Lançar pedido
          </button>
        </section>
      )}

      {/* Vários funis: cada cliente anda no dele */}
      {funnelMode === 'comercial' && (
        <div className="kb-funis" role="tablist" aria-label="Funis">
          <GitBranch size={14} className="kb-funis-icone" aria-hidden />
          {[{ id: 'principal', nome: 'Principal', clientes: (data.funis || []).find((f) => f.principal)?.clientes ?? data.contacts.length }, ...funisExtras].map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={funilAtual === f.id} className={`kb-funil${funilAtual === f.id ? ' ativo' : ''}`} onClick={() => setFunilAtual(f.id)}>
              {f.nome} <small>{f.clientes}</small>
            </button>
          ))}
          {novoFunil === null ? (
            <button type="button" className="kb-funil novo" onClick={() => setNovoFunil('')}><Plus size={13} /> Funil</button>
          ) : (
            <form
              className="kb-funil-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const r = await fetch('/api/funis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: novoFunil }) });
                const out = await r.json();
                if (!r.ok) return toast(out.error || 'Não foi possível criar o funil.');
                setNovoFunil(null);
                await reloadBootstrap();
                setFunilAtual(out.id);
                setEditingStages(true);
                toast(`Funil "${out.nome}" criado. Ajuste as etapas dele.`);
              }}
            >
              <input className="input" autoFocus required maxLength={60} placeholder="Ex.: Corporativo, Rápido" value={novoFunil} onChange={(e) => setNovoFunil(e.target.value)} />
              <button type="submit" className="btn btn-acao">Criar</button>
              <button type="button" className="btn btn-quieto" onClick={() => setNovoFunil(null)}>Cancelar</button>
            </form>
          )}
          {funilExtra && (
            <button
              type="button"
              className="kb-funil arquivar"
              title="Arquivar este funil (só se não tiver cliente)"
              onClick={async () => {
                const r = await fetch(`/api/funis/${funilExtra.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ arquivado: true }) });
                const out = await r.json();
                if (!r.ok) return toast(out.error || 'Não foi possível arquivar.');
                setFunilAtual('principal');
                await reloadBootstrap();
                toast(`Funil "${funilExtra.nome}" arquivado.`);
              }}
            >
              <ArchiveIcon size={13} /> Arquivar
            </button>
          )}
        </div>
      )}

      {/* QUADRO COMERCIAL */}
      {funnelMode === 'comercial' ? (
        <div className="funil-grade">
          {commercialStages.map((st, stageIdx) => {
            const list = sortContacts(filteredContacts.filter((c) => c.stage === st.id));
            const total = list.reduce((sum, c) => sum + (Number(c.deal_value) || 0), 0);
            const share = totalBoardCommercialValue > 0 ? Math.round((total / totalBoardCommercialValue) * 100) : 0;
            const prevStage = commercialStages[stageIdx - 1];
            const nextStage = commercialStages[stageIdx + 1];
            const StageIcon = getStageIcon(st.id);
            const isDropTarget = dragRef.current?.board === 'commercial' && dropTarget?.stageId === st.id;

            return (
              <section
                key={st.id}
                className={`raia raia-editorial cor-${stageIdx % 5} ${isDropTarget ? 'is-drop-target' : ''}`}
                data-stage-id={st.id}
                onDragOver={(e) => {
                  if (dragRef.current?.board !== 'commercial') return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTarget?.stageId !== st.id) {
                    setDropTarget({ stageId: st.id, index: list.length });
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropTarget((cur) => (cur?.stageId === st.id ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const payloadRaw = e.dataTransfer.getData(KANBAN_MIME) || e.dataTransfer.getData('text/plain');
                  let id = dragRef.current?.id || '';
                  if (!id && payloadRaw) {
                    try { id = JSON.parse(payloadRaw).id; } catch { id = payloadRaw; }
                  }
                  const targetIdx = dropTarget?.stageId === st.id ? dropTarget.index : list.length;
                  dragRef.current = null;
                  setDraggingId(null);
                  setDropTarget(null);
                  if (id) {
                    moveCard('commercial', id, st.id, targetIdx);
                  }
                }}
              >
                <header className="raia-ed-topo">
                  <div className="raia-ed-linha">
                    <div className="raia-ed-id">
                      <span className="raia-ed-ico" aria-hidden="true">
                        <StageIcon size={14} strokeWidth={2.1} />
                      </span>
                      <span className="raia-ed-nome">{st.label}</span>
                      <span className="raia-ed-qtd">{list.length}</span>
                    </div>
                    <span className="raia-ed-pct">{share}%</span>
                  </div>
                  <div className="raia-ed-total">{fmtMoney(total)}</div>
                  <div className="raia-ed-trilho" aria-hidden="true">
                    <span style={{ width: `${list.length ? Math.max(share, 4) : 0}%` }} />
                  </div>
                </header>

                <div className="raia-itens">
                  {list.length === 0 ? (
                    <div className="raia-vazia">Solte um lead aqui</div>
                  ) : (
                    list.slice(0, limiteRaia[st.id] || PASSO_RAIA).map((c, cardIdx) => {
                      const displayName = c.name.replace(/\s*\(Exemplo\)\s*$/i, '');
                      const { Icon: NicheIcon, label: nicheLabel, tone } = getLeadVisual(c);
                      const isHot = (c.dossier?.urgency || '').toLowerCase().includes('alta') || (c.dossier?.tags || []).includes('quente');
                      const fin = byContactFin[c.id];
                      const finTag = finBadgeLabel(fin?.paymentStatus);
                      const isDragging = draggingId === c.id;
                      const showInsertBefore =
                        isDropTarget && dropTarget?.index === cardIdx && draggingId !== c.id;

                      return (
                        <React.Fragment key={c.id}>
                          {showInsertBefore && <div className="kb-drop-line" />}
                          <article
                            draggable={busyId !== c.id}
                            data-entity-id={c.id}
                            onDragStart={(e) => {
                              dragRef.current = { board: 'commercial', id: c.id };
                              setDraggingId(c.id);
                              e.dataTransfer.setData(KANBAN_MIME, JSON.stringify({ board: 'commercial', id: c.id }));
                              e.dataTransfer.setData('text/plain', c.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => {
                              if (dragRef.current?.board !== 'commercial' || dragRef.current.id === c.id) return;
                              e.preventDefault();
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              const before = e.clientY < rect.top + rect.height / 2;
                              const nextIdx = before ? cardIdx : cardIdx + 1;
                              if (dropTarget?.stageId !== st.id || dropTarget.index !== nextIdx) {
                                setDropTarget({ stageId: st.id, index: nextIdx });
                              }
                            }}
                            onDragEnd={() => {
                              dragRef.current = null;
                              setDraggingId(null);
                              setDropTarget(null);
                            }}
                            className={`lead-card ${isDragging ? 'is-dragging' : ''} ${busyId === c.id ? 'is-busy' : ''}`}
                          >
                            <div className="lead-card-head">
                              <span className={`lead-tile tone-${tone}`} aria-hidden="true">
                                <NicheIcon size={16} strokeWidth={1.9} />
                              </span>
                              <div className="lead-ident">
                                <strong title={displayName}>{displayName}</strong>
                                <span>{nicheLabel}</span>
                              </div>
                              <span className="lead-grip" title="Arraste para mover ou reordenar" aria-hidden="true">
                                <GripVertical size={14} />
                              </span>
                            </div>

                            <p className="lead-desc">{c.dossier?.pain || 'Sem dor registrada ainda.'}</p>

                            <div className="kb-card-meta">
                              {finTag ? (
                                <button type="button" className={`fin-status-dot tone-${finTag.tone} kb-fin-pill`} onClick={openFinance}>
                                  {finTag.text}
                                </button>
                              ) : st.id === 'fechado' ? (
                                <button
                                  type="button"
                                  className="kb-fin-pill-link"
                                  onClick={() => {
                                    setOrdContactId(c.id);
                                    setOrdCustomer(c.name);
                                    setShowNewOrder(true);
                                  }}
                                >
                                  <Wallet size={11} /> Sem pedido · gerar
                                </button>
                              ) : null}
                            </div>

                            <div className="lead-foot">
                              <div className="lead-metrica">
                                <span className="lead-valor">{fmtMoney(c.deal_value || 0)}</span>
                                {isHot && (
                                  <span className="lead-prio" title="Urgência alta">
                                    <Flame size={11} /> Alta
                                  </span>
                                )}
                              </div>
                              <div className="lead-acoes">
                                {sortMode === 'manual' && cardIdx > 0 && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Subir na coluna"
                                    aria-label={`Subir ${displayName}`}
                                    onClick={() => moveCard('commercial', c.id, st.id, cardIdx - 1)}
                                  >
                                    <ArrowUp size={12} />
                                  </button>
                                )}
                                {sortMode === 'manual' && cardIdx < list.length - 1 && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Descer na coluna"
                                    aria-label={`Descer ${displayName}`}
                                    onClick={() => moveCard('commercial', c.id, st.id, cardIdx + 1)}
                                  >
                                    <ArrowDown size={12} />
                                  </button>
                                )}
                                {prevStage && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Voltar para ${prevStage.label}`}
                                    aria-label={`Voltar ${displayName} para ${prevStage.label}`}
                                    onClick={() => moveCard('commercial', c.id, prevStage.id)}
                                  >
                                    <ChevronLeft size={14} />
                                  </button>
                                )}
                                <button
                                  className="lead-btn"
                                  type="button"
                                  title="Abrir conversa"
                                  aria-label={`Abrir conversa com ${displayName}`}
                                  onClick={() => openChat(c.id)}
                                >
                                  <MessageSquare size={13} />
                                </button>
                                {nextStage && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Avançar para ${nextStage.label}`}
                                    aria-label={`Avançar ${displayName} para ${nextStage.label}`}
                                    onClick={() => moveCard('commercial', c.id, nextStage.id)}
                                  >
                                    <ChevronRight size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        </React.Fragment>
                      );
                    })
                  )}
                  <MaisItens compacto resta={Math.max(0, list.length - (limiteRaia[st.id] || PASSO_RAIA))} total={list.length} passo={PASSO_RAIA} onMais={() => maisNaRaia(st.id)} />
                  {isDropTarget && <div className="raia-drop-hint">Soltar em {st.label}</div>}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        /* QUADRO OPERACIONAL (PEDIDOS) */
        <div className="funil-op-grade">
          {operationalStages.map((st, stageIdx) => {
            const list = sortOrders(filteredOrders.filter((o) => o.op_stage === st.id));
            const total = list.reduce((sum, o) => sum + (Number(o.total_amount) || 0), 0);
            const share = totalBoardOperationalValue > 0 && st.id !== 'cancelado' ? Math.round((total / totalBoardOperationalValue) * 100) : 0;
            const prevOpStage = stageIdx > 0 && operationalStages[stageIdx - 1]?.id !== 'cancelado' ? operationalStages[stageIdx - 1] : null;
            const nextOpStage = operationalStages[stageIdx + 1]?.id !== 'cancelado' ? operationalStages[stageIdx + 1] : null;
            const OpIcon = st.id === 'cancelado' ? XCircle : stageIdx === 0 ? Clock : stageIdx === 1 ? Wrench : stageIdx === 2 ? Truck : CheckCircle2;
            const isDropTarget = dragRef.current?.board === 'operational' && dropTarget?.stageId === st.id;

            return (
              <section
                key={st.id}
                className={`raia raia-editorial cor-${stageIdx % 5} ${isDropTarget ? 'is-drop-target' : ''}`}
                data-stage-id={st.id}
                onDragOver={(e) => {
                  if (dragRef.current?.board !== 'operational') return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTarget?.stageId !== st.id) {
                    setDropTarget({ stageId: st.id, index: list.length });
                  }
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropTarget((cur) => (cur?.stageId === st.id ? null : cur));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const payloadRaw = e.dataTransfer.getData(KANBAN_MIME) || e.dataTransfer.getData('text/plain');
                  let id = dragRef.current?.id || '';
                  if (!id && payloadRaw) {
                    try { id = JSON.parse(payloadRaw).id; } catch { id = payloadRaw; }
                  }
                  const targetIdx = dropTarget?.stageId === st.id ? dropTarget.index : list.length;
                  dragRef.current = null;
                  setDraggingId(null);
                  setDropTarget(null);
                  if (id) {
                    moveCard('operational', id, st.id, targetIdx);
                  }
                }}
              >
                <header className="raia-ed-topo">
                  <div className="raia-ed-linha">
                    <div className="raia-ed-id">
                      <span className="raia-ed-ico" aria-hidden="true">
                        <OpIcon size={14} strokeWidth={2.1} />
                      </span>
                      <span className="raia-ed-nome">{st.label}</span>
                      <span className="raia-ed-qtd">{list.length}</span>
                    </div>
                    <span className="raia-ed-pct">{share}%</span>
                  </div>
                  <div className="raia-ed-total">{fmtMoney(total)}</div>
                  <div className="raia-ed-trilho" aria-hidden="true">
                    <span style={{ width: `${list.length ? Math.max(share, 4) : 0}%` }} />
                  </div>
                </header>

                <div className="raia-itens">
                  {list.length === 0 ? (
                    <div className="raia-vazia">Solte um pedido aqui</div>
                  ) : (
                    list.slice(0, limiteRaia[`op:${st.id}`] || PASSO_RAIA).map((o, cardIdx) => {
                      const fin = byOrderFin[o.id];
                      const finTag = finBadgeLabel(fin?.status);
                      const isDragging = draggingId === o.id;
                      const showInsertBefore = isDropTarget && dropTarget?.index === cardIdx && draggingId !== o.id;

                      return (
                        <React.Fragment key={o.id}>
                          {showInsertBefore && <div className="kb-drop-line" />}
                          <article
                            draggable={busyId !== o.id}
                            data-entity-id={o.id}
                            onDragStart={(e) => {
                              dragRef.current = { board: 'operational', id: o.id };
                              setDraggingId(o.id);
                              e.dataTransfer.setData(KANBAN_MIME, JSON.stringify({ board: 'operational', id: o.id }));
                              e.dataTransfer.setData('text/plain', o.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => {
                              if (dragRef.current?.board !== 'operational' || dragRef.current.id === o.id) return;
                              e.preventDefault();
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              const before = e.clientY < rect.top + rect.height / 2;
                              const nextIdx = before ? cardIdx : cardIdx + 1;
                              if (dropTarget?.stageId !== st.id || dropTarget.index !== nextIdx) {
                                setDropTarget({ stageId: st.id, index: nextIdx });
                              }
                            }}
                            onDragEnd={() => {
                              dragRef.current = null;
                              setDraggingId(null);
                              setDropTarget(null);
                            }}
                            className={`lead-card ${isDragging ? 'is-dragging' : ''} ${busyId === o.id ? 'is-busy' : ''}`}
                          >
                            <div className="lead-card-head">
                              <span className="lead-tile tone-slate" aria-hidden="true">
                                <Package size={16} strokeWidth={1.9} />
                              </span>
                              <div className="lead-ident">
                                <strong title={o.customer_name}>{o.customer_name}</strong>
                                <span>{o.quantity}× {o.item_name}</span>
                              </div>
                              <span className="lead-grip" aria-hidden="true">
                                <GripVertical size={14} />
                              </span>
                            </div>

                            {o.notes && <p className="lead-desc">{o.notes}</p>}

                            {finTag && (
                              <div className="kb-card-meta">
                                <button type="button" className={`fin-status-dot tone-${finTag.tone} kb-fin-pill`} onClick={openFinance}>
                                  Financeiro: {finTag.text}
                                </button>
                              </div>
                            )}

                            <div className="lead-foot">
                              <span className="lead-valor">{fmtMoney(o.total_amount || 0)}</span>
                              <div className="lead-acoes">
                                {prevOpStage && st.id !== 'cancelado' && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Voltar para ${prevOpStage.label}`}
                                    onClick={() => moveCard('operational', o.id, prevOpStage.id)}
                                  >
                                    <ChevronLeft size={14} />
                                  </button>
                                )}
                                {nextOpStage && st.id !== 'cancelado' && (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title={`Avançar para ${nextOpStage.label}`}
                                    onClick={() => moveCard('operational', o.id, nextOpStage.id)}
                                  >
                                    <ChevronRight size={14} />
                                  </button>
                                )}
                                {st.id !== 'cancelado' ? (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Cancelar pedido (cancela título em aberto e devolve estoque)"
                                    onClick={() => moveCard('operational', o.id, 'cancelado')}
                                  >
                                    <XCircle size={13} />
                                  </button>
                                ) : (
                                  <button
                                    className="lead-btn"
                                    type="button"
                                    title="Reabrir pedido em Recebido"
                                    onClick={() => moveCard('operational', o.id, 'recebido')}
                                  >
                                    <ChevronLeft size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </article>
                        </React.Fragment>
                      );
                    })
                  )}
                  <MaisItens compacto resta={Math.max(0, list.length - (limiteRaia[`op:${st.id}`] || PASSO_RAIA))} total={list.length} passo={PASSO_RAIA} onMais={() => maisNaRaia(`op:${st.id}`)} />
                  {isDropTarget && <div className="raia-drop-hint">Soltar em {st.label}</div>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Drawer de Histórico de Movimentações do Kanban */}
      {historyOpen && (
        <aside className="proposal-drawer-backdrop" role="dialog" aria-modal="true" aria-label="Histórico do Kanban" onClick={() => setHistoryOpen(false)}>
          <section className="proposal-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="proposal-drawer-head">
              <div>
                <span className="proposal-kicker">AUDITORIA DO FUNIL</span>
                <h3>Histórico de movimentações</h3>
              </div>
              <button type="button" className="btn btn-quieto" aria-label="Fechar" onClick={() => setHistoryOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="proposal-fields">
              {historyLoading ? (
                <p className="cli-d-muted">Carregando histórico...</p>
              ) : historyItems.length === 0 ? (
                <p className="cli-d-muted">Nenhuma movimentação registrada ainda neste quadro.</p>
              ) : (
                <div className="trk-flat-list">
                  {historyItems.map((h) => (
                    <div key={h.id} className="trk-flat-item" style={{ alignItems: 'flex-start' }}>
                      <div className="trk-flat-main">
                        <strong>{h.entity_name}</strong>
                        <span>
                          {h.from_stage ? `${h.from_stage} → ${h.to_stage}` : `Criado em ${h.to_stage}`} · {h.actor}
                        </span>
                        {h.note && <span style={{ color: 'var(--tinta-2)' }}>{h.note}</span>}
                      </div>
                      <span className="mono" style={{ fontSize: 11.5, color: 'var(--tinta-3)', whiteSpace: 'nowrap' }}>
                        {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </aside>
      )}
    </div>
  );
}
