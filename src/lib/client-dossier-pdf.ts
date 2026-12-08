import { buildA4ThemeCss, getA4Theme, type A4ThemeId } from './a4-layout-themes';
import { escapeHtml, openHtmlPrintWindow } from './proposal-a4';
import type { Contact, MeetingItem, OrderItem, ProposalItem } from '../types';

export type Client360Message = {
  id: string;
  sender: string;
  agent_name?: string;
  body: string;
  created_at: string;
};

export type Client360Payload = {
  contact: Contact & {
    dossier?: Record<string, any>;
  };
  orders: OrderItem[];
  proposals: ProposalItem[];
  meetings: MeetingItem[];
  messages: Client360Message[];
  recommendedProduct?: { id: string; name: string; price: number; category?: string; description?: string } | null;
  systemConfig?: { systemName?: string; operatorName?: string; operatorEmail?: string };
  revenue: number;
  ticket: number;
  statusLabel: string;
  channelLabel: string;
  timeline: { at: string; label: string; sub?: string }[];
};

const STAGE_LABEL: Record<string, string> = {
  novo: 'Novo',
  qualificacao: 'Em análise',
  proposta: 'Proposta',
  reuniao: 'Reunião',
  fechado: 'Fechado',
  perdido: 'Perdido',
};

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

const TEMP_LABEL: Record<string, string> = {
  frio: 'Frio',
  morno: 'Morno',
  quente: 'Quente',
  vip: 'VIP',
};

function brl(v: number): string {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function cleanClientText(raw?: string | null): string {
  return String(raw || '')
    .replace(/\uFFFD+/g, '·')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function buildClient360PrintHtml(payload: Client360Payload, themeId: A4ThemeId = 'executivo'): string {
  const theme = getA4Theme(themeId);
  const c = payload.contact;
  const d = (c.dossier || {}) as Record<string, any>;
  const sysName = payload.systemConfig?.systemName || 'ZapFlow OS';
  const opName = payload.systemConfig?.operatorName || 'Equipe Comercial';
  const nowStr = new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const pipelineVal = payload.proposals
    .filter((p) => ['draft', 'sent'].includes(p.status))
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const checklist: { text: string; done?: boolean }[] = Array.isArray(d.checklist) ? d.checklist : [];
  const tags: string[] = Array.isArray(d.tags) ? d.tags : [];

  const profileRows: [string, string][] = [
    ['Nome / Razão Social', cleanClientText(c.name) || '—'],
    ['Empresa / Fantasia', cleanClientText(d.company) || '—'],
    ['CPF / CNPJ', cleanClientText(c.doc) || '—'],
    ['WhatsApp / Telefone', cleanClientText(c.phone) || '—'],
    ['E-mail', cleanClientText(c.email) || '—'],
    ['Cargo / Decisor', cleanClientText(d.decisionMaker || d.role) || '—'],
    ['Cidade / UF', [cleanClientText(c.city), cleanClientText(d.state)].filter(Boolean).join(' / ') || '—'],
    ['Endereço / CEP', [cleanClientText(d.address), cleanClientText(d.cep)].filter(Boolean).join(' · ') || '—'],
    ['Nicho / Segmento', cleanClientText(d.segment || c.niche) || '—'],
    ['CNAE / Atividade', cleanClientText(d.cnae) || '—'],
    ['Site / Instagram', [cleanClientText(d.website), cleanClientText(d.instagram)].filter(Boolean).join(' · ') || '—'],
    ['Origem / Campanha', [payload.channelLabel, cleanClientText(c.origin_source), cleanClientText(c.origin_campaign)].filter(Boolean).join(' · ') || 'Direto'],
    ['Preferência Pagamento', cleanClientText(d.paymentPref) || '—'],
    ['Orçamento Estimado', cleanClientText(d.budget) || (Number(c.deal_value) > 0 ? brl(Number(c.deal_value)) : '—')],
  ];

  const mindMapPillars = [
    {
      title: '1. Perfil & Fiscal',
      items: [
        c.doc ? `Doc: ${cleanClientText(c.doc)}` : 'CPF/CNPJ não informado',
        c.city ? `Local: ${cleanClientText(c.city)}` : 'Cidade não informada',
        c.email ? `E-mail: ${cleanClientText(c.email)}` : 'E-mail não informado',
        d.cnae ? `CNAE: ${cleanClientText(d.cnae)}` : `Nicho: ${cleanClientText(c.niche) || 'Geral'}`,
      ],
    },
    {
      title: '2. Origem & Rastreamento',
      items: [
        `Canal: ${payload.channelLabel}`,
        c.origin_source ? `utm_source: ${cleanClientText(c.origin_source)}` : 'Sem utm_source',
        c.origin_medium ? `utm_medium: ${cleanClientText(c.origin_medium)}` : 'Sem utm_medium',
        c.origin_campaign ? `Campanha: ${cleanClientText(c.origin_campaign)}` : `Entrada: ${fmtDate(c.created_at)}`,
      ],
    },
    {
      title: '3. Dossiê IA & Dores',
      items: [
        d.pain ? `Dor: ${cleanClientText(d.pain)}` : 'Dor principal não registrada',
        d.objections ? `Objeção: ${cleanClientText(d.objections)}` : 'Sem objeções mapeadas',
        d.nextStep ? `Próximo passo: ${cleanClientText(d.nextStep)}` : 'Definir próximo passo',
        payload.recommendedProduct ? `Produto sugerido: ${payload.recommendedProduct.name}` : `Temperatura: ${TEMP_LABEL[d.temperature] || 'Morno'}`,
      ],
    },
    {
      title: '4. Financeiro & Pedidos',
      items: [
        `Total gasto (LTV): ${brl(payload.revenue)}`,
        `Ticket médio: ${payload.ticket > 0 ? brl(payload.ticket) : '—'}`,
        `Pedidos registrados: ${payload.orders.length}`,
        `Negócio no funil: ${brl(Number(c.deal_value || 0))}`,
      ],
    },
    {
      title: '5. Documentos A4',
      items: [
        `Total de documentos: ${payload.proposals.length}`,
        `Em aberto: ${brl(pipelineVal)}`,
        payload.proposals[0] ? `Último: ${cleanClientText(payload.proposals[0].title)}` : 'Nenhuma proposta/contrato gerado',
        `Etapa atual: ${STAGE_LABEL[c.stage] || c.stage}`,
      ],
    },
    {
      title: '6. Relacionamento & Agenda',
      items: [
        `Mensagens trocadas: ${payload.messages.length}`,
        `Reuniões: ${payload.meetings.length}`,
        `Última interação: ${fmtDate(c.last_message_at || c.created_at)}`,
        tags.length ? `Tags: ${tags.map((t) => `#${t}`).join(' ')}` : 'Sem tags cadastradas',
      ],
    },
  ];

  const ordersRows = payload.orders.length
    ? payload.orders
        .map(
          (o) => `<tr>
            <td><strong>${escapeHtml(cleanClientText(o.item_name))}</strong></td>
            <td style="text-align:center;">${Number(o.quantity || 1)}×</td>
            <td>${escapeHtml(String(o.op_stage || 'registrado'))}</td>
            <td>${fmtDate(o.created_at)}</td>
            <td style="text-align:right;font-weight:700;">${brl(Number(o.total_amount || 0))}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="5" style="text-align:center;opacity:0.65;padding:12px;">Nenhum pedido registrado para este cliente.</td></tr>`;

  const proposalsRows = payload.proposals.length
    ? payload.proposals
        .map(
          (p) => `<tr>
            <td><strong>${escapeHtml(DOC_TYPE_LABEL[p.doc_type || 'proposta'] || 'Documento')}</strong></td>
            <td>${escapeHtml(cleanClientText(p.title))}</td>
            <td>${escapeHtml(PROP_STATUS_LABEL[p.status] || p.status)}</td>
            <td>${fmtDate(p.created_at)}</td>
            <td style="text-align:right;font-weight:700;">${p.doc_type === 'aviso' && !p.amount ? 'Comunicado' : brl(Number(p.amount || 0))}</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="5" style="text-align:center;opacity:0.65;padding:12px;">Nenhuma proposta, contrato ou aviso gerado ainda.</td></tr>`;

  const meetingsHtml = payload.meetings.length
    ? `<table class="a4-tbl">
        <thead><tr><th>Reunião</th><th>Data / Hora</th><th>Status</th><th>Link / Observação</th></tr></thead>
        <tbody>
          ${payload.meetings
            .map(
              (m) => `<tr>
                <td><strong>${escapeHtml(cleanClientText(m.title))}</strong></td>
                <td>${fmtDateTime(m.scheduled_at)}</td>
                <td>${escapeHtml(m.status || 'agendada')}</td>
                <td>${escapeHtml(cleanClientText(m.meet_url || m.notes || '—'))}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`
    : `<p class="a4-empty">Nenhuma reunião agendada ou realizada.</p>`;

  const recentMsgs = payload.messages.slice(-10);
  const msgsHtml = recentMsgs.length
    ? `<div class="a4-msgs">
        ${recentMsgs
          .map(
            (m) => `<div class="a4-msg ${m.sender === 'client' ? 'in' : 'out'}">
              <div class="a4-msg-meta">
                <strong>${escapeHtml(m.sender === 'client' ? cleanClientText(c.name) : m.agent_name || opName)}</strong>
                <span>${fmtDateTime(m.created_at)}</span>
              </div>
              <div>${escapeHtml(cleanClientText(m.body).slice(0, 320))}</div>
            </div>`
          )
          .join('')}
      </div>`
    : `<p class="a4-empty">Nenhuma conversa registrada no histórico local.</p>`;

  const timelineHtml = payload.timeline.length
    ? `<ol class="a4-tl">
        ${payload.timeline
          .map(
            (ev) => `<li>
              <span class="a4-tl-date">${fmtDate(ev.at)}</span>
              <div><strong>${escapeHtml(ev.label)}</strong>${ev.sub ? ` — <span>${escapeHtml(cleanClientText(ev.sub))}</span>` : ''}</div>
            </li>`
          )
          .join('')}
      </ol>`
    : `<p class="a4-empty">Sem eventos na linha do tempo.</p>`;

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Dossiê 360° — ${escapeHtml(cleanClientText(c.name))}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" />
  <style>
    @page { size: A4; margin: 14mm 14mm 16mm 14mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #e2e8f0;
      font-family: ${theme.fontFamily};
      color: ${theme.textColor};
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 24px;
      background: #0f172a;
      color: #f8fafc;
      font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
      font-size: 13px;
    }
    .print-toolbar button {
      background: #ffffff;
      color: #0f172a;
      border: none;
      border-radius: 999px;
      padding: 7px 16px;
      font-weight: 700;
      cursor: pointer;
    }
    .guia-themed-sheet {
      position: relative;
      width: 210mm;
      margin: 20px auto 40px;
      padding: 16mm 15mm 18mm;
      background: ${theme.pageBg};
      box-shadow: 0 10px 36px rgba(15, 23, 42, 0.16);
      font-size: 9.5pt;
      line-height: 1.46;
    }
    ${buildA4ThemeCss(theme)}
    .a4-top-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid ${theme.cardBorder};
      padding-bottom: 6px;
      margin-bottom: 14px;
      font-size: 8pt;
      opacity: 0.78;
    }
    .a4-banner-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
    }
    .a4-badges {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
    }
    .a4-pill {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 7.5pt;
      font-weight: 700;
      background: rgba(255,255,255,0.14);
      border: 1px solid rgba(255,255,255,0.22);
    }
    .a4-kpi-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin: 0 0 16px;
    }
    .a4-mindmap {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 9px;
      margin: 8px 0 16px;
      break-inside: avoid;
    }
    .a4-mm-card {
      background: ${theme.cardBg};
      border: 1px solid ${theme.cardBorder};
      border-top: 3px solid ${theme.accentColor};
      border-radius: 8px;
      padding: 9px 11px;
      break-inside: avoid;
    }
    .a4-mm-card h4 {
      margin: 0 0 6px;
      font-size: 8.5pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: ${theme.textColor};
    }
    .a4-mm-card ul {
      margin: 0;
      padding-left: 14px;
      font-size: 8.3pt;
    }
    .a4-mm-card li {
      margin-bottom: 3px;
    }
    .a4-profile-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 6px 14px;
      margin: 8px 0 14px;
      break-inside: avoid;
    }
    .a4-pf-row {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      padding: 5px 0;
      border-bottom: 1px solid ${theme.cardBorder};
      font-size: 8.6pt;
    }
    .a4-pf-row span { opacity: 0.7; }
    .a4-pf-row strong { text-align: right; max-width: 62%; word-break: break-word; }
    .a4-tbl {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0 14px;
      font-size: 8.5pt;
    }
    .a4-tbl th {
      text-align: left;
      padding: 6px 8px;
      background: ${theme.cardBg};
      border-bottom: 2px solid ${theme.accentColor};
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .a4-tbl td {
      padding: 6px 8px;
      border-bottom: 1px solid ${theme.cardBorder};
      vertical-align: top;
    }
    .a4-msgs {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin: 8px 0 14px;
    }
    .a4-msg {
      padding: 7px 10px;
      border-radius: 7px;
      border: 1px solid ${theme.cardBorder};
      background: ${theme.cardBg};
      font-size: 8.5pt;
      break-inside: avoid;
    }
    .a4-msg.in { border-left: 3px solid ${theme.accentColor}; }
    .a4-msg-meta {
      display: flex;
      justify-content: space-between;
      font-size: 7.5pt;
      opacity: 0.72;
      margin-bottom: 3px;
    }
    .a4-tl {
      margin: 8px 0 14px;
      padding-left: 0;
      list-style: none;
    }
    .a4-tl li {
      display: grid;
      grid-template-columns: 74px 1fr;
      gap: 10px;
      padding: 5px 0;
      border-bottom: 1px dashed ${theme.cardBorder};
      font-size: 8.5pt;
    }
    .a4-tl-date { font-weight: 700; opacity: 0.72; }
    .a4-empty { font-size: 8.5pt; opacity: 0.65; margin: 4px 0 12px; }
    .a4-footer {
      margin-top: 20px;
      padding-top: 8px;
      border-top: 1px solid ${theme.cardBorder};
      display: flex;
      justify-content: space-between;
      font-size: 7.8pt;
      opacity: 0.72;
    }
    .a4-section { break-inside: avoid; margin-bottom: 12px; }
    @media print {
      html, body { background: ${theme.pageBg}; }
      .print-toolbar { display: none !important; }
      .guia-themed-sheet { margin: 0; padding: 0; width: 100%; box-shadow: none; }
    }
  </style>
</head>
<body>
  <div class="print-toolbar">
    <span><strong>${escapeHtml(sysName)}</strong> · Dossiê 360° & Mapa Mental — ${escapeHtml(cleanClientText(c.name))} (Tema: ${escapeHtml(theme.name)})</span>
    <button type="button" data-imprimir>Imprimir / Salvar PDF A4</button>
  </div>

  <main class="guia-themed-sheet">
    ${theme.sideBarColor ? '<div class="a4-sidebar-accent"></div>' : ''}
    <div class="a4-top-meta">
      <strong>${escapeHtml(sysName)} · DOSSIÊ COMPLETO DO CLIENTE (360°)</strong>
      <span>Emitido em ${escapeHtml(nowStr)} · Responsável: ${escapeHtml(opName)}</span>
    </div>

    <div class="a4-banner">
      <div class="a4-banner-row">
        <div>
          <div class="a4-banner-sub">FICHA EXECUTIVA & MAPA MENTAL · ID ${escapeHtml(c.id.toUpperCase())}</div>
          <div class="a4-banner-title">${escapeHtml(cleanClientText(c.name))}</div>
          <div class="a4-badges">
            <span class="a4-pill">${escapeHtml(payload.statusLabel)}</span>
            <span class="a4-pill">Etapa: ${escapeHtml(STAGE_LABEL[c.stage] || c.stage)}</span>
            <span class="a4-pill">Temperatura: ${escapeHtml(TEMP_LABEL[d.temperature] || 'Morno')}</span>
            <span class="a4-pill">Origem: ${escapeHtml(payload.channelLabel)}</span>
          </div>
        </div>
        <div style="text-align:right;font-size:8.5pt;opacity:0.9;">
          <div><strong>${escapeHtml(cleanClientText(c.phone))}</strong></div>
          <div>${escapeHtml(cleanClientText(c.email) || 'Sem e-mail')}</div>
          <div>${escapeHtml(cleanClientText(c.city) || 'Cidade não informada')}</div>
        </div>
      </div>
    </div>

    <div class="a4-kpi-4">
      <div class="a4-meta-card"><span>Total gasto (LTV)</span><strong>${brl(payload.revenue)}</strong></div>
      <div class="a4-meta-card"><span>Em aberto / Pipeline</span><strong>${brl(pipelineVal || Number(c.deal_value || 0))}</strong></div>
      <div class="a4-meta-card"><span>Pedidos / Ticket</span><strong>${payload.orders.length} · ${payload.ticket > 0 ? brl(payload.ticket) : '—'}</strong></div>
      <div class="a4-meta-card"><span>Docs / Interações</span><strong>${payload.proposals.length} docs · ${payload.messages.length} msgs</strong></div>
    </div>

    <h3>Mapa Mental do Cliente (6 Pilares)</h3>
    <div class="a4-mindmap">
      ${mindMapPillars
        .map(
          (p) => `<div class="a4-mm-card">
            <h4>${escapeHtml(p.title)}</h4>
            <ul>${p.items.map((it) => `<li>${escapeHtml(it)}</li>`).join('')}</ul>
          </div>`
        )
        .join('')}
    </div>

    <div class="a4-section">
      <h3>Dados Completos & Qualificação</h3>
      <div class="a4-profile-grid">
        ${profileRows
          .map(
            ([k, v]) => `<div class="a4-pf-row"><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></div>`
          )
          .join('')}
      </div>
    </div>

    <div class="a4-section">
      <h3>Diagnóstico Comercial, Dossiê IA & Anotações</h3>
      <div class="a4-callout">
        <p style="margin:0 0 6px;"><strong>Resumo:</strong> ${escapeHtml(cleanClientText(d.summary) || 'Sem resumo registrado.')}</p>
        <p style="margin:0 0 6px;"><strong>Dor / Necessidade:</strong> ${escapeHtml(cleanClientText(d.pain) || 'Não mapeada.')}</p>
        <p style="margin:0 0 6px;"><strong>Objeções:</strong> ${escapeHtml(cleanClientText(d.objections) || 'Nenhuma objeção registrada.')}</p>
        <p style="margin:0 0 6px;"><strong>Próximo Passo:</strong> ${escapeHtml(cleanClientText(d.nextStep) || 'Definir próximo contato.')}</p>
        ${c.notes ? `<p style="margin:6px 0 0;padding-top:6px;border-top:1px solid ${theme.cardBorder};"><strong>Anotações Internas:</strong> ${escapeHtml(cleanClientText(c.notes))}</p>` : ''}
      </div>
      ${
        checklist.length
          ? `<ul style="margin:6px 0 0 18px;font-size:8.6pt;">${checklist
              .map((it) => `<li>${it.done ? '☑' : '☐'} ${escapeHtml(cleanClientText(it.text))}</li>`)
              .join('')}</ul>`
          : ''
      }
    </div>

    <div class="a4-section">
      <h3>Pedidos & Histórico Financeiro (${payload.orders.length})</h3>
      <table class="a4-tbl">
        <thead><tr><th>Item / Serviço</th><th style="text-align:center;">Qtd</th><th>Etapa</th><th>Data</th><th style="text-align:right;">Total</th></tr></thead>
        <tbody>${ordersRows}</tbody>
      </table>
    </div>

    <div class="a4-section">
      <h3>Propostas, Contratos e Avisos (${payload.proposals.length})</h3>
      <table class="a4-tbl">
        <thead><tr><th>Tipo</th><th>Título</th><th>Status</th><th>Data</th><th style="text-align:right;">Valor</th></tr></thead>
        <tbody>${proposalsRows}</tbody>
      </table>
    </div>

    <div class="a4-section">
      <h3>Reuniões Agendadas & Realizadas (${payload.meetings.length})</h3>
      ${meetingsHtml}
    </div>

    <div class="a4-section">
      <h3>Últimas Conversas no WhatsApp (${recentMsgs.length} de ${payload.messages.length})</h3>
      ${msgsHtml}
    </div>

    <div class="a4-section">
      <h3>Linha do Tempo do Relacionamento</h3>
      ${timelineHtml}
    </div>

    <div class="a4-footer">
      <span>${escapeHtml(sysName)} · Documento Confidencial de CRM</span>
      <span>Cliente: ${escapeHtml(cleanClientText(c.name))} · Emitido em ${escapeHtml(nowStr)}</span>
    </div>
  </main>
</body>
</html>`;
}

export function openClient360PrintWindow(payload: Client360Payload, themeId: A4ThemeId = 'executivo'): boolean {
  const html = buildClient360PrintHtml(payload, themeId);
  return openHtmlPrintWindow(html);
}
