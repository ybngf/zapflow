import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Brain,
  Briefcase,
  Building2,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Circle,
  Compass,
  ExternalLink,
  FileText,
  Flame,
  Globe,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Printer,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  UserRound,
  Wallet,
  History,
  Gauge,
  ArrowRightLeft,
} from 'lucide-react';
import type { BootstrapData, Contact, MeetingItem, OrderItem, ProposalItem } from '../types';
import { buscarCep, digitosDoCep, mascaraCep, podeTrocar } from '../lib/cep';
import { LinhaDoTempoCliente } from './LinhaDoTempoCliente';
import { CabineCliente } from './CabineCliente';
import { CamposProprios } from './CamposProprios';
import { TransferirCliente } from './TransferirCliente';
import { A4_LAYOUT_THEMES, type A4ThemeId } from '../lib/a4-layout-themes';
import {
  cleanClientText,
  openClient360PrintWindow,
  type Client360Message,
  type Client360Payload,
} from '../lib/client-dossier-pdf';
import { CHANNELS, ChannelId, ChannelMark, brl, cleanName, fmtPhone, initials, relTime } from './origin';

type SheetTab = 'resumo' | 'dados' | 'negocios' | 'interacoes' | 'historico';

type Props = {
  contact: Contact;
  orders: OrderItem[];
  revenue: number;
  ticket: number;
  status: 'lead' | 'ativo' | 'em_risco' | 'inativo' | 'perdido';
  statusLabel: string;
  statusTone: string;
  channel: ChannelId;
  data: BootstrapData;
  onBack: () => void;
  reload: () => Promise<void> | void;
  toast: (m: string) => void;
  openChat: (id: string) => void;
  newOrderFor: (name: string) => void;
  openProposals?: () => void;
};

const STAGE_PADRAO = [
  { id: 'novo', label: 'Novo' },
  { id: 'qualificacao', label: 'Em análise' },
  { id: 'proposta', label: 'Proposta' },
  { id: 'reuniao', label: 'Reunião' },
  { id: 'fechado', label: 'Fechado' },
  { id: 'perdido', label: 'Perdido' },
];

const TEMP_OPTIONS = [
  { id: 'frio', label: 'Frio' },
  { id: 'morno', label: 'Morno' },
  { id: 'quente', label: 'Quente' },
  { id: 'vip', label: 'VIP' },
];

const MANUAL_ORIGINS = [
  { label: 'Indicação', source: 'indicacao', medium: 'referral' },
  { label: 'Instagram', source: 'instagram', medium: 'social' },
  { label: 'Google', source: 'google', medium: 'organic' },
  { label: 'Site', source: 'site', medium: 'site' },
  { label: 'Loja física', source: 'loja-fisica', medium: 'offline' },
];

const DOC_TYPE_LABEL: Record<string, string> = {
  proposta: 'Proposta',
  contrato: 'Contrato',
  aviso: 'Aviso',
};

const PROP_STATUS_LABEL: Record<string, string> = {
  draft: 'Rascunho',
  sent: 'Enviado',
  accepted: 'Aceito',
  rejected: 'Recusado',
};

export function CustomerSheet360({
  contact,
  orders: propOrders,
  revenue,
  ticket,
  status,
  statusLabel,
  statusTone,
  channel,
  data,
  onBack,
  reload,
  toast,
  openChat,
  newOrderFor,
  openProposals,
}: Props) {
  const [tab, setTab] = useState<SheetTab>('resumo');
  const [transferindo, setTransferindo] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [printMenuOpen, setPrintMenuOpen] = useState(false);
  const [newTask, setNewTask] = useState('');

  // Live 360° detail fetched from SQLite
  const [liveContact, setLiveContact] = useState<Contact>(contact);
  const [liveOrders, setLiveOrders] = useState<OrderItem[]>(propOrders);
  const [proposals, setProposals] = useState<ProposalItem[]>(() =>
    (data.proposals || []).filter((p) => p.contact_id === contact.id)
  );
  const [meetings, setMeetings] = useState<MeetingItem[]>(() =>
    (data.meetings || []).filter((m) => m.contact_id === contact.id)
  );
  const [messages, setMessages] = useState<Client360Message[]>([]);
  const [recommendedProduct, setRecommendedProduct] = useState<Client360Payload['recommendedProduct']>(null);
  const [systemConfig, setSystemConfig] = useState<Client360Payload['systemConfig']>({});

  const load360 = useCallback(async () => {
    try {
      const r = await fetch(`/api/customers/${contact.id}/360`);
      const out = await r.json();
      if (out.ok && out.contact) {
        setLiveContact(out.contact);
        setLiveOrders(out.orders || []);
        setProposals(out.proposals || []);
        setMeetings(out.meetings || []);
        setMessages(out.messages || []);
        setRecommendedProduct(out.recommendedProduct || null);
        setSystemConfig(out.systemConfig || {});
      }
    } catch {
      // keep bootstrap fallback
    }
  }, [contact.id]);

  useEffect(() => {
    setLiveContact(contact);
    setLiveOrders(propOrders);
    load360();
  }, [contact.id, load360]);

  const c = liveContact;
  const d = (c.dossier || {}) as Record<string, any>;
  const checklist: { text: string; done?: boolean }[] = Array.isArray(d.checklist) ? d.checklist : [];
  const tags: string[] = Array.isArray(d.tags) ? d.tags : [];

  const [form, setForm] = useState({
    name: c.name || '',
    company: d.company || '',
    phone: c.phone || '',
    email: c.email || '',
    doc: c.doc || '',
    role: d.role || '',
    decisionMaker: d.decisionMaker || '',
    city: c.city || '',
    state: d.state || '',
    address: d.address || '',
    cep: d.cep || '',
    niche: c.niche || '',
    segment: d.segment || '',
    cnae: d.cnae || '',
    website: d.website || '',
    instagram: d.instagram || '',
    stage: c.stage || 'novo',
    deal_value: String(c.deal_value || 0),
    temperature: d.temperature || 'morno',
    budget: d.budget || '',
    paymentPref: d.paymentPref || '',
    origin_source: c.origin_source || '',
    origin_medium: c.origin_medium || '',
    origin_campaign: c.origin_campaign || '',
    pain: d.pain || '',
    summary: d.summary || '',
    objections: d.objections || '',
    nextStep: d.nextStep || '',
    tags: tags.join(', '),
    notes: cleanClientText(c.notes),
  });

  useEffect(() => {
    const curD = (c.dossier || {}) as Record<string, any>;
    setForm({
      name: c.name || '',
      company: curD.company || '',
      phone: c.phone || '',
      email: c.email || '',
      doc: c.doc || '',
      role: curD.role || '',
      decisionMaker: curD.decisionMaker || '',
      city: c.city || '',
      state: curD.state || '',
      address: curD.address || '',
      cep: curD.cep || '',
      niche: c.niche || '',
      segment: curD.segment || '',
      cnae: curD.cnae || '',
      website: curD.website || '',
      instagram: curD.instagram || '',
      stage: c.stage || 'novo',
      deal_value: String(c.deal_value || 0),
      temperature: curD.temperature || 'morno',
      budget: curD.budget || '',
      paymentPref: curD.paymentPref || '',
      origin_source: c.origin_source || '',
      origin_medium: c.origin_medium || '',
      origin_campaign: c.origin_campaign || '',
      pain: curD.pain || '',
      summary: curD.summary || '',
      objections: curD.objections || '',
      nextStep: curD.nextStep || '',
      tags: (Array.isArray(curD.tags) ? curD.tags : []).join(', '),
      notes: cleanClientText(c.notes),
    });
  }, [c]);

  // CEP: com 8 dígitos, busca cidade, UF e rua e preenche o que estiver vazio
  // (ou o que veio do CEP anterior). Ao salvar, o cliente entra no mapa por esse endereço.
  const [cepStatus, setCepStatus] = useState<{ tipo: 'buscando' | 'ok' | 'erro'; texto: string } | null>(null);
  const cepConsultado = React.useRef<{ cep: string; city: string; state: string; address: string } | null>(null);
  const mudarCep = async (valor: string) => {
    const comMascara = mascaraCep(valor);
    const digitos = digitosDoCep(comMascara);
    setForm((f) => ({ ...f, cep: comMascara }));
    if (digitos.length !== 8) {
      setCepStatus(null);
      return;
    }
    if (cepConsultado.current?.cep === digitos) return;
    setCepStatus({ tipo: 'buscando', texto: 'Buscando o endereço…' });
    try {
      const e = await buscarCep(digitos);
      const anterior = cepConsultado.current;
      const novo = { cep: digitos, city: e.cidade, state: e.uf, address: e.endereco };
      cepConsultado.current = novo;
      setForm((f) => (digitosDoCep(f.cep) !== digitos ? f : {
        ...f,
        city: novo.city && podeTrocar(f.city, anterior?.city) ? novo.city : f.city,
        state: novo.state && podeTrocar(f.state, anterior?.state) ? novo.state : f.state,
        address: novo.address && podeTrocar(f.address, anterior?.address) ? novo.address : f.address,
      }));
      setCepStatus({ tipo: 'ok', texto: [e.cidade, e.uf].filter(Boolean).join(' / ') || 'CEP encontrado' });
    } catch (err) {
      setCepStatus({ tipo: 'erro', texto: err instanceof Error ? err.message : 'Não achei esse CEP.' });
    }
  };

  // As etapas do funil em que este cliente anda (o Principal ou outro); "Perdido" continua disponível.
  const STAGE_OPTIONS = (() => {
    const base = (c.funil_id && data.funis?.find((f) => f.id === c.funil_id)?.etapas) || (data.commercialStages?.length ? data.commercialStages : STAGE_PADRAO.filter((x) => x.id !== 'perdido'));
    const lista = base.some((x) => x.id === 'perdido') ? base : [...base, { id: 'perdido', label: 'Perdido' }];
    return lista.some((x) => x.id === c.stage) || !c.stage ? lista : [...lista, { id: c.stage, label: c.stage }];
  })();
  const patchCustomer = async (body: Record<string, unknown>, msg: string) => {
    setSaving(true);
    try {
      const r = await fetch(`/api/customers/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const out = await r.json();
      if (!r.ok) {
        toast(out.error || 'Não foi possível salvar.');
        return false;
      }
      setLiveContact(out);
      toast(msg);
      await reload();
      return true;
    } finally {
      setSaving(false);
    }
  };

  const pipelineVal = useMemo(
    () => proposals.filter((p) => ['draft', 'sent'].includes(p.status)).reduce((s, p) => s + Number(p.amount || 0), 0),
    [proposals]
  );

  const timeline = useMemo(() => {
    const items: { at: string; label: string; sub?: string }[] = [];
    if (c.origin_at) {
      items.push({ at: c.origin_at, label: `Origem: ${CHANNELS[channel].label}`, sub: c.origin_campaign || c.origin_ref || '' });
    }
    items.push({ at: c.created_at, label: 'Entrou na base do CRM', sub: c.niche ? `Nicho: ${c.niche}` : '' });
    for (const o of liveOrders) {
      items.push({ at: o.created_at, label: `Pedido · ${o.item_name}`, sub: `${o.quantity}× · ${brl(o.total_amount)}` });
    }
    for (const p of proposals) {
      items.push({
        at: p.created_at,
        label: `${DOC_TYPE_LABEL[p.doc_type || 'proposta'] || 'Documento'} · ${p.title}`,
        sub: `${PROP_STATUS_LABEL[p.status] || p.status}${p.amount ? ` · ${brl(p.amount)}` : ''}`,
      });
    }
    for (const m of meetings) {
      items.push({ at: m.scheduled_at, label: `Reunião · ${m.title}`, sub: m.status || 'agendada' });
    }
    if (c.last_message_at) {
      items.push({
        at: c.last_message_at,
        label: 'Última conversa no WhatsApp',
        sub: `Etapa atual: ${STAGE_OPTIONS.find((s) => s.id === c.stage)?.label || c.stage}`,
      });
    }
    return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }, [c, channel, liveOrders, proposals, meetings]);

  const handlePrintDossier = (themeId: A4ThemeId = 'executivo') => {
    setPrintMenuOpen(false);
    const payload: Client360Payload = {
      contact: c,
      orders: liveOrders,
      proposals,
      meetings,
      messages,
      recommendedProduct,
      systemConfig,
      revenue,
      ticket,
      statusLabel,
      channelLabel: CHANNELS[channel].label,
      timeline,
    };
    const ok = openClient360PrintWindow(payload, themeId);
    if (!ok) toast('Permita pop-ups para abrir a impressão do Dossiê A4.');
  };

  const addChecklistItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = newTask.trim();
    if (!text) return;
    const next = [...checklist, { text, done: false }];
    setNewTask('');
    await patchCustomer({ checklist: next }, 'Ação adicionada ao cliente.');
  };

  const toggleChecklistItem = async (idx: number) => {
    const next = checklist.map((it, i) => (i === idx ? { ...it, done: !it.done } : it));
    await patchCustomer({ checklist: next }, 'Checklist atualizado.');
  };

  const removeChecklistItem = async (idx: number) => {
    const next = checklist.filter((_, i) => i !== idx);
    await patchCustomer({ checklist: next }, 'Item removido.');
  };

  return (
    <div className="miolo cli360">
      {/* Cabeçalho organizado em 2 níveis (Desktop + Mobile) */}
      <header className="cli360-header">
        <div className="cli360-header-top">
          <button type="button" className="cli360-back-btn" onClick={onBack}>
            <ArrowLeft size={15} /> Voltar para Clientes
          </button>

          <div className="cli360-status-controls">
            <span className={`cli-status tom-${statusTone}`}><i />{statusLabel}</span>
            <select
              className="cli360-pill-select"
              aria-label="Etapa no funil"
              value={c.stage || 'novo'}
              disabled={saving}
              onChange={(e) => patchCustomer({ stage: e.target.value }, 'Etapa atualizada.')}
            >
              {STAGE_OPTIONS.map((s) => (
                <option key={s.id} value={s.id}>Etapa: {s.label}</option>
              ))}
            </select>
            <select
              className="cli360-pill-select"
              aria-label="Temperatura do lead"
              value={d.temperature || 'morno'}
              disabled={saving}
              onChange={(e) => patchCustomer({ temperature: e.target.value }, 'Temperatura atualizada.')}
            >
              {TEMP_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>Temp: {t.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="cli360-header-main">
          <div className="cli360-identity">
            <span className={`trk-avatar xl st-${status}`}>{initials(c.name)}</span>
            <div className="cli360-title">
              <h2>{cleanName(c.name)}</h2>
              <p>
                <span className="mono">{fmtPhone(c.phone)}</span>
                {c.email && <span> · {c.email}</span>}
                {c.city && <span> · {c.city}{d.state ? `/${d.state}` : ''}</span>}
                {c.doc && <span className="mono"> · {c.doc}</span>}
              </p>
            </div>
          </div>

          <div className="cli360-actions">
            <div className="cli360-print-wrap">
              <button
                type="button"
                className="btn"
                aria-expanded={printMenuOpen}
                onClick={() => setPrintMenuOpen((v) => !v)}
              >
                <Printer size={14} /> Imprimir PDF
              </button>
              {printMenuOpen && (
                <div className="cli360-print-menu" role="menu">
                  <div className="cli360-print-menu-head">Escolha o tema do Dossiê A4</div>
                  {A4_LAYOUT_THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="menuitem"
                      className="cli360-print-opt"
                      onClick={() => handlePrintDossier(t.id)}
                    >
                      <span
                        className="cli360-print-swatch"
                        style={{ background: t.swatchHeader, borderBottomColor: t.swatchAccent }}
                      />
                      <div>
                        <strong>{t.name}</strong>
                        <span>{t.tagline}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button type="button" className="btn" onClick={() => newOrderFor(c.name)}>
              <ShoppingBag size={14} /> Novo pedido
            </button>
            {openProposals && (
              <button type="button" className="btn" onClick={openProposals}>
                <FileText size={14} /> Proposta A4
              </button>
            )}
            {!c.transferido_para_nome && (
              <button type="button" className="btn" onClick={() => setTransferindo(true)}>
                <ArrowRightLeft size={14} /> Transferir
              </button>
            )}
            <button type="button" className="btn btn-acao" onClick={() => openChat(c.id)}>
              <MessageSquare size={14} /> Conversa
            </button>
          </div>
        </div>
      </header>

      {c.transferido_para_nome && (
        <div className="cli360-faixa" role="status">
          <ArrowRightLeft size={15} /> Transferido para <strong>{c.transferido_para_nome}</strong>
          {c.transferido_em && <> em {new Date(c.transferido_em).toLocaleDateString('pt-BR')}</>}
          {c.transferido_motivo && <small>· {c.transferido_motivo}</small>}
        </div>
      )}
      {c.recebido_de_nome && !c.transferido_para_nome && (
        <div className="cli360-faixa" role="status">
          <ArrowRightLeft size={15} /> Veio de <strong>{c.recebido_de_nome}</strong>
          {c.recebido_em && <> em {new Date(c.recebido_em).toLocaleDateString('pt-BR')}</>}
          <small>· as notas e a conversa de lá estão no histórico</small>
        </div>
      )}
      {transferindo && (
        <TransferirCliente
          clienteId={c.id}
          onFechar={() => setTransferindo(false)}
          onFeito={async (msg) => {
            setTransferindo(false);
            toast(msg);
            await Promise.all([reload(), load360()]);
          }}
        />
      )}

      {/* Sub-abas limpas da folha 360° */}
      <div className="cli360-nav">
        <div className="segmentado" role="tablist" aria-label="Visões do cliente">
          <button type="button" role="tab" aria-selected={tab === 'resumo'} className={tab === 'resumo' ? 'active' : ''} onClick={() => setTab('resumo')}>
            <Gauge size={14} /> Resumo
          </button>
          <button type="button" role="tab" aria-selected={tab === 'dados'} className={tab === 'dados' ? 'active' : ''} onClick={() => setTab('dados')}>
            <UserRound size={14} /> Dados e briefing
          </button>
          <button type="button" role="tab" aria-selected={tab === 'negocios'} className={tab === 'negocios' ? 'active' : ''} onClick={() => setTab('negocios')}>
            <FileText size={14} /> Negócios <em className="cli360-tab-n">{liveOrders.length + proposals.length}</em>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'interacoes'} className={tab === 'interacoes' ? 'active' : ''} onClick={() => setTab('interacoes')}>
            <MessageSquare size={14} /> Conversas e agenda <em className="cli360-tab-n">{messages.length + meetings.length}</em>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'historico'} className={tab === 'historico' ? 'active' : ''} onClick={() => setTab('historico')}>
            <History size={14} /> Linha do tempo
          </button>
        </div>
        <div className="cli360-tags-inline">
          {tags.slice(0, 6).map((t) => (
            <span key={t} className="cli-tag">#{t}</span>
          ))}
          <a className="btn btn-quieto" href={`https://wa.me/${c.phone}`} target="_blank" rel="noreferrer">
            <Phone size={13} /> WhatsApp Web <ExternalLink size={12} />
          </a>
        </div>
      </div>

      {/* === ABA 1: MAPA MENTAL & VISÃO 360° === */}
      {tab === 'resumo' && (
        <>
          <div className="bento-grid-4">
            <div className="bento-card trk-kpi">
              <div className="bento-head">
                <div>
                  <div className="bento-title">Total gasto (LTV)</div>
                  <div className="bento-sub">Receita realizada</div>
                </div>
                <span className="trk-kpi-ico"><Wallet size={16} /></span>
              </div>
              <div className="bento-big">{revenue > 0 ? brl(revenue) : 'R$ 0,00'}</div>
              <div className="bento-meta-row">
                <span className="bento-meta-k">Ticket médio</span>
                <span className="bento-meta-v mono">{ticket > 0 ? brl(ticket) : '—'}</span>
              </div>
            </div>

            <div className="bento-card trk-kpi">
              <div className="bento-head">
                <div>
                  <div className="bento-title">Pipeline / Negócio</div>
                  <div className="bento-sub">Propostas e valor potencial</div>
                </div>
                <span className="trk-kpi-ico"><Flame size={16} /></span>
              </div>
              <div className="bento-big">{brl(pipelineVal || Number(c.deal_value || 0))}</div>
              <div className="bento-meta-row">
                <span className="bento-meta-k">Propostas / Contratos</span>
                <span className="bento-meta-v mono">{proposals.length} docs</span>
              </div>
            </div>

            <div className="bento-card trk-kpi">
              <div className="bento-head">
                <div>
                  <div className="bento-title">Pedidos & Reuniões</div>
                  <div className="bento-sub">Histórico operacional</div>
                </div>
                <span className="trk-kpi-ico"><ShoppingBag size={16} /></span>
              </div>
              <div className="bento-big">{liveOrders.length} <span className="proposal-big-unit">pedidos</span></div>
              <div className="bento-meta-row">
                <span className="bento-meta-k">Reuniões agendadas</span>
                <span className="bento-meta-v mono">{meetings.length}</span>
              </div>
            </div>

            <div className="bento-card trk-kpi">
              <div className="bento-head">
                <div>
                  <div className="bento-title">Relacionamento</div>
                  <div className="bento-sub">Na base há {relTime(c.created_at)}</div>
                </div>
                <span className="trk-kpi-ico"><MessageSquare size={16} /></span>
              </div>
              <div className="bento-big">{messages.length} <span className="proposal-big-unit">msgs</span></div>
              <div className="bento-meta-row">
                <span className="bento-meta-k">Última interação</span>
                <span className="bento-meta-v">{relTime(c.last_message_at || c.created_at)}</span>
              </div>
            </div>
          </div>

          {/* Quem é: perfil, origem, briefing e contato — cada cartão leva para onde o dado mora. */}
          <section className="cli360-quem" aria-label="Quem é o cliente">

                <button type="button" className="mm-node" onClick={() => setTab('dados')}>
                  <div className="mm-node-head"><Building2 size={15} /> <strong>Perfil</strong></div>
                  <ul>
                    <li><span>Doc:</span> <b className="mono">{c.doc || 'Não informado'}</b></li>
                    <li><span>Local:</span> <b>{c.city ? `${c.city}${d.state ? `/${d.state}` : ''}` : 'Não informado'}</b></li>
                    <li><span>E-mail:</span> <b>{c.email || 'Não informado'}</b></li>
                    <li><span>Nicho / CNAE:</span> <b>{cleanClientText(d.cnae || d.segment || c.niche) || 'Geral'}</b></li>
                  </ul>
                </button>

                <button type="button" className="mm-node" onClick={() => setTab('dados')}>
                  <div className="mm-node-head"><Compass size={15} /> <strong>De onde veio</strong></div>
                  <ul>
                    <li><span>Canal:</span> <b>{CHANNELS[channel].label}</b></li>
                    <li><span>Fonte:</span> <b className="mono">{c.origin_source || 'direto'}</b></li>
                    <li><span>Mídia:</span> <b className="mono">{c.origin_medium || '—'}</b></li>
                    <li><span>Campanha:</span> <b>{c.origin_campaign || c.origin_ref || 'Sem campanha'}</b></li>
                  </ul>
                </button>

                <button type="button" className="mm-node" onClick={() => { setTab('dados'); setEditing(true); }}>
                  <div className="mm-node-head"><Sparkles size={15} /> <strong>Briefing</strong></div>
                  <ul>
                    <li><span>Dor:</span> <b>{cleanClientText(d.pain) || 'Mapear dor principal'}</b></li>
                    <li><span>Objeção:</span> <b>{cleanClientText(d.objections) || 'Nenhuma registrada'}</b></li>
                    <li><span>Próximo passo:</span> <b>{cleanClientText(d.nextStep) || 'Definir próximo contato'}</b></li>
                    <li><span>Produto ideal:</span> <b>{recommendedProduct?.name || 'Sob medida'}</b></li>
                  </ul>
                </button>
                <button type="button" className="mm-node" onClick={() => setTab('interacoes')}>
                  <div className="mm-node-head"><Calendar size={15} /> <strong>Contato</strong></div>
                  <ul>
                    <li><span>Mensagens:</span> <b className="mono">{messages.length}</b></li>
                    <li><span>Reuniões:</span> <b className="mono">{meetings.length}</b></li>
                    <li><span>Última msg:</span> <b>{relTime(c.last_message_at || c.created_at)}</b></li>
                    <li><span>Tags:</span> <b>{tags.length ? tags.slice(0, 3).map((t) => `#${t}`).join(' ') : 'Sem tags'}</b></li>
                  </ul>
                </button>
          </section>

          <CabineCliente clienteId={c.id} parte="operacao" abrirConversa={() => openChat(c.id)} onClienteMudou={() => Promise.all([reload(), load360()])} />

          {/* Próximas ações e anotações */}
          <div className="cli360-split-1">


            <section className="trk-panel">
              <div className="cli360-section-head">
                <div>
                  <h3>Checklist & Notas do Cliente</h3>
                  <p>Ações pendentes e resumo comercial rápido.</p>
                </div>
              </div>

              {c.notes && (
                <div className="cli360-note-box">
                  <strong>Resumo / Anotações</strong>
                  <p>{cleanClientText(c.notes)}</p>
                </div>
              )}

              <form className="cli360-task-form" onSubmit={addChecklistItem}>
                <input
                  className="input"
                  value={newTask}
                  onChange={(e) => setNewTask(e.target.value)}
                  placeholder="Adicionar próxima ação (ex.: enviar contrato, ligar quinta)…"
                />
                <button type="submit" className="btn" disabled={saving || !newTask.trim()}>
                  <Plus size={14} /> Adicionar
                </button>
              </form>

              {checklist.length === 0 ? (
                <p className="cli-d-muted">Nenhuma ação pendente registrada para este cliente.</p>
              ) : (
                <ul className="cli360-checklist">
                  {checklist.map((it, idx) => (
                    <li key={idx} className={it.done ? 'done' : ''}>
                      <button type="button" className="cli360-check-btn" onClick={() => toggleChecklistItem(idx)}>
                        {it.done ? <CheckCircle2 size={16} /> : <Circle size={16} />}
                        <span>{it.text}</span>
                      </button>
                      <button type="button" className="trk-icon-btn danger" onClick={() => removeChecklistItem(idx)} title="Remover">
                        <Trash2 size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      {/* === ABA 2: FICHA COMPLETA (TODOS OS DADOS DO CLIENTE) === */}
      {tab === 'dados' && (
        <>
        <section className="trk-panel">
          <div className="cli360-section-head">
            <div>
              <h3>Ficha Completa & Qualificação</h3>
              <p>Todos os dados cadastrais, fiscais, endereço, redes, UTMs e dossiê comercial.</p>
            </div>
            {!editing ? (
              <button type="button" className="btn btn-acao" onClick={() => setEditing(true)}>
                <Pencil size={14} /> Editar ficha completa
              </button>
            ) : (
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn" onClick={() => setEditing(false)}>Cancelar</button>
                <button
                  type="button"
                  className="btn btn-acao"
                  disabled={saving}
                  onClick={async () => {
                    const ok = await patchCustomer(
                      {
                        ...form,
                        deal_value: Number(form.deal_value || 0),
                        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
                      },
                      'Ficha completa salva.'
                    );
                    if (ok) setEditing(false);
                  }}
                >
                  {saving ? 'Salvando…' : 'Salvar alterações'}
                </button>
              </div>
            )}
          </div>

          {!editing ? (
            <div className="cli360-info-grid">
              <div className="cli360-info-card">
                <h4><UserRound size={14} /> Identificação & Fiscal</h4>
                <dl>
                  <dt>Nome / Razão Social</dt><dd>{cleanName(c.name)}</dd>
                  <dt>Empresa / Fantasia</dt><dd>{d.company || '—'}</dd>
                  <dt>CPF / CNPJ</dt><dd className="mono">{c.doc || '—'}</dd>
                  <dt>WhatsApp / Telefone</dt><dd className="mono">{fmtPhone(c.phone)}</dd>
                  <dt>E-mail</dt><dd>{c.email || '—'}</dd>
                  <dt>Cargo / Decisor</dt><dd>{d.decisionMaker || d.role || '—'}</dd>
                  <dt>Nicho / Segmento</dt><dd>{d.segment || c.niche || '—'}</dd>
                  <dt>CNAE / Atividade</dt><dd>{cleanClientText(d.cnae) || '—'}</dd>
                </dl>
              </div>

              <div className="cli360-info-card">
                <h4><MapPin size={14} /> Endereço & Presença Digital</h4>
                <dl>
                  <dt>Cidade / UF</dt><dd>{[c.city, d.state].filter(Boolean).join(' / ') || '—'}</dd>
                  <dt>Endereço</dt><dd>{d.address || '—'}</dd>
                  <dt>CEP</dt><dd className="mono">{d.cep || '—'}</dd>
                  <dt>Website</dt><dd>{d.website || '—'}</dd>
                  <dt>Instagram / Social</dt><dd>{d.instagram || '—'}</dd>
                  <dt>Tags</dt><dd>{tags.length ? tags.map((t) => `#${t}`).join(' ') : '—'}</dd>
                </dl>
              </div>

              <div className="cli360-info-card">
                <h4><Sparkles size={14} /> Qualificação & Dossiê IA</h4>
                <dl>
                  <dt>Dor / Necessidade</dt><dd>{cleanClientText(d.pain) || '—'}</dd>
                  <dt>Resumo Comercial</dt><dd>{cleanClientText(d.summary) || '—'}</dd>
                  <dt>Objeções</dt><dd>{cleanClientText(d.objections) || '—'}</dd>
                  <dt>Próximo Passo</dt><dd>{cleanClientText(d.nextStep) || '—'}</dd>
                  <dt>Orçamento / Deal</dt><dd className="mono">{d.budget || brl(Number(c.deal_value || 0))}</dd>
                  <dt>Preferência Pagamento</dt><dd>{d.paymentPref || '—'}</dd>
                </dl>
              </div>

              <div className="cli360-info-card">
                <h4><Globe size={14} /> Origem & Rastreamento</h4>
                {channel !== 'direct' ? (
                  <div className="cli-d-origin" style={{ marginBottom: 10 }}>
                    <ChannelMark channel={channel} size={36} />
                    <div>
                      <strong>{CHANNELS[channel].label}</strong>
                      <span>{c.origin_campaign || 'sem campanha'}</span>
                    </div>
                  </div>
                ) : (
                  <div className="cli-chips" style={{ marginBottom: 10 }}>
                    {MANUAL_ORIGINS.map((o) => (
                      <button
                        key={o.source}
                        type="button"
                        className="cli-chip"
                        onClick={() => patchCustomer({ origin_source: o.source, origin_medium: o.medium }, 'Origem registrada.')}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                )}
                <dl>
                  <dt>utm_source</dt><dd className="mono">{c.origin_source || '—'}</dd>
                  <dt>utm_medium</dt><dd className="mono">{c.origin_medium || '—'}</dd>
                  <dt>utm_campaign</dt><dd className="mono">{c.origin_campaign || '—'}</dd>
                  <dt>Anotações</dt><dd>{cleanClientText(c.notes) || '—'}</dd>
                </dl>
              </div>
            </div>
          ) : (
            <div className="cli360-edit-grid">
              <label className="trk-field"><span>Nome / Razão Social</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="trk-field"><span>Empresa / Nome Fantasia</span><input className="input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></label>
              <label className="trk-field"><span>CPF / CNPJ</span><input className="input mono" value={form.doc} onChange={(e) => setForm({ ...form, doc: e.target.value })} /></label>
              <label className="trk-field"><span>WhatsApp / Telefone</span><input className="input mono" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label className="trk-field"><span>E-mail</span><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label className="trk-field"><span>Cargo / Decisor</span><input className="input" value={form.decisionMaker} onChange={(e) => setForm({ ...form, decisionMaker: e.target.value })} placeholder="Ex.: Sócio-diretor" /></label>
              <label className="trk-field"><span>Cidade</span><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
              <label className="trk-field"><span>UF / Estado</span><input className="input" maxLength={2} value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value.toUpperCase() })} placeholder="SP" /></label>
              <label className="trk-field">
                <span>CEP</span>
                <input className="input mono" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={form.cep} onChange={(e) => mudarCep(e.target.value)} />
                {cepStatus && <small className={`cli360-cep-status ${cepStatus.tipo}`} aria-live="polite">{cepStatus.texto}</small>}
              </label>
              <label className="trk-field span-2"><span>Endereço completo</span><input className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
              <label className="trk-field"><span>Nicho / Segmento</span><input className="input" value={form.segment || form.niche} onChange={(e) => setForm({ ...form, segment: e.target.value, niche: e.target.value })} /></label>
              <label className="trk-field"><span>CNAE / Atividade</span><input className="input" value={form.cnae} onChange={(e) => setForm({ ...form, cnae: e.target.value })} /></label>
              <label className="trk-field"><span>Website</span><input className="input" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://…" /></label>
              <label className="trk-field"><span>Instagram / Social</span><input className="input" value={form.instagram} onChange={(e) => setForm({ ...form, instagram: e.target.value })} placeholder="@empresa" /></label>
              <label className="trk-field"><span>Valor do negócio (R$)</span><input className="input mono" type="number" min="0" step="0.01" value={form.deal_value} onChange={(e) => setForm({ ...form, deal_value: e.target.value })} /></label>
              <label className="trk-field"><span>Orçamento estimado</span><input className="input" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="Ex.: R$ 3.000/mês" /></label>
              <label className="trk-field"><span>Preferência de pagamento</span><input className="input" value={form.paymentPref} onChange={(e) => setForm({ ...form, paymentPref: e.target.value })} placeholder="Pix, Cartão, Boleto…" /></label>
              <label className="trk-field"><span>utm_source</span><input className="input mono" value={form.origin_source} onChange={(e) => setForm({ ...form, origin_source: e.target.value })} /></label>
              <label className="trk-field"><span>utm_medium</span><input className="input mono" value={form.origin_medium} onChange={(e) => setForm({ ...form, origin_medium: e.target.value })} /></label>
              <label className="trk-field"><span>Campanha</span><input className="input" value={form.origin_campaign} onChange={(e) => setForm({ ...form, origin_campaign: e.target.value })} /></label>
              <label className="trk-field span-3"><span>Tags (separadas por vírgula)</span><input className="input" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} /></label>
              <label className="trk-field span-3"><span>Dor / Necessidade principal</span><textarea className="textarea" rows={2} value={form.pain} onChange={(e) => setForm({ ...form, pain: e.target.value })} /></label>
              <label className="trk-field span-3"><span>Resumo do dossiê</span><textarea className="textarea" rows={2} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} /></label>
              <label className="trk-field span-2"><span>Objeções mapeadas</span><input className="input" value={form.objections} onChange={(e) => setForm({ ...form, objections: e.target.value })} /></label>
              <label className="trk-field"><span>Próximo passo</span><input className="input" value={form.nextStep} onChange={(e) => setForm({ ...form, nextStep: e.target.value })} /></label>
              <label className="trk-field span-3"><span>Anotações internas</span><textarea className="textarea" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
            </div>
          )}
        </section>
          <CamposProprios entidade="cliente" id={c.id} />
        </>
      )}

      {/* === ABA 3: PEDIDOS & DOCUMENTOS A4 === */}
      {tab === 'negocios' && (
        <>
          <CabineCliente clienteId={c.id} parte="negocios" onClienteMudou={() => Promise.all([reload(), load360()])} />
        <div className="cli360-split-2">
          <section className="trk-panel">
            <div className="cli360-section-head">
              <div>
                <h3>Pedidos ({liveOrders.length})</h3>
                <p>Compras e serviços registrados para este cliente.</p>
              </div>
              <button type="button" className="btn" onClick={() => newOrderFor(c.name)}>
                <Plus size={14} /> Novo pedido
              </button>
            </div>
            {liveOrders.length === 0 ? (
              <p className="cli-d-muted">Nenhum pedido registrado ainda.</p>
            ) : (
              <ul className="cli-d-orders">
                {liveOrders.map((o) => (
                  <li key={o.id}>
                    <span className="cli-d-oico"><ShoppingBag size={14} /></span>
                    <div>
                      <strong>{o.item_name}</strong>
                      <span>{o.quantity}× · {new Date(o.created_at).toLocaleDateString('pt-BR')} · {o.op_stage || 'registrado'}</span>
                    </div>
                    <b className="mono">{brl(o.total_amount)}</b>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="trk-panel">
            <div className="cli360-section-head">
              <div>
                <h3>Propostas, Contratos & Avisos ({proposals.length})</h3>
                <p>Documentos A4 vinculados a este cliente.</p>
              </div>
              {openProposals && (
                <button type="button" className="btn" onClick={openProposals}>
                  <Briefcase size={14} /> Abrir Propostas
                </button>
              )}
            </div>
            {proposals.length === 0 ? (
              <p className="cli-d-muted">Nenhuma proposta, contrato ou aviso gerado ainda.</p>
            ) : (
              <ul className="cli-d-orders">
                {proposals.map((p) => (
                  <li key={p.id}>
                    <span className="cli-d-oico"><FileText size={14} /></span>
                    <div>
                      <strong>{p.title}</strong>
                      <span>
                        {DOC_TYPE_LABEL[p.doc_type || 'proposta'] || 'Documento'} · {PROP_STATUS_LABEL[p.status] || p.status} · {new Date(p.created_at).toLocaleDateString('pt-BR')}
                      </span>
                    </div>
                    <b className="mono">{p.doc_type === 'aviso' && !p.amount ? 'Comunicado' : brl(p.amount)}</b>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        </>
      )}

      {/* === ABA 4: CONVERSAS & AGENDA === */}
      {tab === 'historico' && (
        <div className="cli360-historico">
          <LinhaDoTempoCliente clienteId={c.id} />
          <details className="cli360-atividade">
            <summary>Atividade: pedidos, propostas, reuniões e conversas</summary>
            <section className="trk-panel">
              <div className="cli360-section-head">
                <div>
                  <h3>Linha do Tempo Unificada</h3>
                  <p>Origem, pedidos, propostas, reuniões e interações em ordem cronológica.</p>
                </div>
              </div>
              <ol className="cli-d-timeline">
                {timeline.map((ev, i) => (
                  <li key={i}>
                    <i />
                    <div>
                      <strong>{ev.label}</strong>
                      {ev.sub && <span>{cleanClientText(ev.sub)}</span>}
                    </div>
                    <time className="mono">
                      <CalendarClock size={11} /> {new Date(ev.at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')}
                    </time>
                  </li>
                ))}
              </ol>
            </section>
          </details>
        </div>
      )}

      {tab === 'interacoes' && (
        <div className="cli360-split-2">
          <section className="trk-panel">
            <div className="cli360-section-head">
              <div>
                <h3>Últimas Conversas ({messages.length})</h3>
                <p>Histórico recente do WhatsApp sincronizado.</p>
              </div>
              <button type="button" className="btn btn-acao" onClick={() => openChat(c.id)}>
                <MessageSquare size={14} /> Abrir chat completo
              </button>
            </div>
            {messages.length === 0 ? (
              <p className="cli-d-muted">Nenhuma mensagem registrada para este contato.</p>
            ) : (
              <div className="cli360-msgs">
                {messages.slice(-15).map((m) => (
                  <div key={m.id} className={`cli360-msg ${m.sender === 'client' ? 'in' : 'out'}`}>
                    <div className="cli360-msg-meta">
                      <strong>{m.sender === 'client' ? cleanName(c.name) : m.agent_name || 'Equipe'}</strong>
                      <span className="mono">{new Date(m.created_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p>{cleanClientText(m.body)}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="trk-panel">
            <div className="cli360-section-head">
              <div>
                <h3>Reuniões ({meetings.length})</h3>
                <p>Agenda comercial e encontros registrados.</p>
              </div>
            </div>
            {meetings.length === 0 ? (
              <p className="cli-d-muted">Nenhuma reunião agendada para este cliente.</p>
            ) : (
              <ul className="cli-d-orders">
                {meetings.map((m) => (
                  <li key={m.id}>
                    <span className="cli-d-oico"><Calendar size={14} /></span>
                    <div>
                      <strong>{m.title}</strong>
                      <span>
                        {new Date(m.scheduled_at).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })} · {m.status || 'agendada'}
                      </span>
                    </div>
                    {m.meet_url && (
                      <a className="btn btn-quieto" href={m.meet_url} target="_blank" rel="noreferrer">
                        Entrar <ExternalLink size={12} />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
