import { sanitizarHtml } from './sanitizar-html';
import { buildA4ThemeCss, getA4Theme, type A4ThemeId } from './a4-layout-themes';

/**
 * Dimensões oficiais A4 (ISO 216) e motor de folha A4 portados de secretaria-saude/src/lib/guia
 * adaptados para Propostas Comerciais no ZapFlow OS.
 */
export const A4_LARGURA_MM = 210;
export const A4_ALTURA_MM = 297;
export const A4_LARGURA_CM = 21;
export const MM_POR_INCH = 25.4;
export const DPI_REFERENCIA_TELA = 96;

export function mmParaPx(mm: number): number {
  return (mm / MM_POR_INCH) * DPI_REFERENCIA_TELA;
}

export function cmParaPx(cm: number): number {
  return mmParaPx(cm * 10);
}

/** Largura A4 em px a 96 DPI (794px). */
export const A4_LARGURA_PX = Math.round(mmParaPx(A4_LARGURA_MM));
/** Altura A4 em px a 96 DPI (1123px). */
export const A4_ALTURA_PX = Math.round(mmParaPx(A4_ALTURA_MM));

export type ProposalMarginsCm = {
  superior: number;
  inferior: number;
  esquerda: number;
  direita: number;
  cabecalhoTopo: number;
  rodapeBase: number;
};

export const DEFAULT_PROPOSAL_MARGINS: ProposalMarginsCm = {
  superior: 2.8,
  inferior: 2.2,
  esquerda: 2.5,
  direita: 2.2,
  cabecalhoTopo: 1.0,
  rodapeBase: 1.0,
};

export type ProposalA4Sections = {
  cabecalho: string;
  corpo: string;
  rodape: string;
};

export type ProposalVariable = {
  token: string;
  label: string;
  group: 'Cliente' | 'Proposta' | 'Empresa';
};

export const PROPOSAL_VARIABLES: ProposalVariable[] = [
  { token: '{{cliente.nome}}', label: 'Nome do cliente', group: 'Cliente' },
  { token: '{{cliente.telefone}}', label: 'WhatsApp do cliente', group: 'Cliente' },
  { token: '{{cliente.etapa}}', label: 'Etapa no funil', group: 'Cliente' },
  { token: '{{cliente.dor}}', label: 'Dor / necessidade (CRM)', group: 'Cliente' },
  { token: '{{produto.nome}}', label: 'Produto / serviço', group: 'Proposta' },
  { token: '{{proposta.titulo}}', label: 'Título do documento', group: 'Proposta' },
  { token: '{{proposta.valor}}', label: 'Valor formatado (R$)', group: 'Proposta' },
  { token: '{{proposta.data}}', label: 'Data de emissão', group: 'Proposta' },
  { token: '{{proposta.validade}}', label: 'Validade', group: 'Proposta' },
  { token: '{{proposta.codigo}}', label: 'Código', group: 'Proposta' },
  { token: '{{ia.escopo}}', label: 'Miolo gerado pela IA', group: 'Proposta' },
  { token: '{{empresa.nome}}', label: 'Nome do workspace', group: 'Empresa' },
  { token: '{{operador.nome}}', label: 'Responsável', group: 'Empresa' },
  { token: '{{pix.chave}}', label: 'Chave Pix', group: 'Empresa' },
];

export function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function textToProposalBodyHtml(text: string): string {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '<p>Descreva o escopo, entregáveis, investimento e próximos passos.</p>';
  if (trimmed.startsWith('<') && (trimmed.includes('</p>') || trimmed.includes('</div>') || trimmed.includes('</table>'))) {
    return trimmed;
  }
  return trimmed
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.every((l) => l.startsWith('•') || l.startsWith('- '))) {
        const items = lines.map((l) => `<li>${escapeHtml(l.replace(/^[•-]\s*/, ''))}</li>`).join('');
        return `<ul style="margin:6px 0 10px 18px;padding:0;">${items}</ul>`;
      }
      return `<p style="margin:0 0 10px;">${lines.map(escapeHtml).join('<br/>')}</p>`;
    })
    .join('');
}

export function defaultHeaderHtml(systemName = 'ZapFlow OS'): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0f172a;padding-bottom:8px;">
    <div>
      <div style="font-size:13pt;font-weight:700;letter-spacing:-0.02em;color:#0f172a;">${escapeHtml(systemName)}</div>
      <div style="font-size:8.5pt;color:#475569;">PROPOSTA COMERCIAL · {{proposta.codigo}}</div>
    </div>
    <div style="text-align:right;font-size:8.5pt;color:#475569;">
      <div>Emissão: {{proposta.data}}</div>
      <div>Validade: {{proposta.validade}}</div>
    </div>
  </div>`;
}

export function defaultFooterHtml(systemName = 'ZapFlow OS'): string {
  return `<div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid #cbd5e1;padding-top:6px;font-size:8pt;color:#64748b;">
    <span>${escapeHtml(systemName)} · Proposta Comercial</span>
    <span>Cliente: {{cliente.nome}} · Investimento: {{proposta.valor}}</span>
  </div>`;
}

export function signatureBlockHtml(): string {
  return `<div style="margin-top:28px;padding-top:16px;display:grid;grid-template-columns:1fr 1fr;gap:32px;page-break-inside:avoid;">
    <div style="text-align:center;">
      <div style="border-top:1px solid #334155;padding-top:6px;font-size:9.5pt;font-weight:700;color:#0f172a;">{{empresa.nome}}</div>
      <div style="font-size:8.5pt;color:#64748b;">Responsável Comercial</div>
    </div>
    <div style="text-align:center;">
      <div style="border-top:1px solid #334155;padding-top:6px;font-size:9.5pt;font-weight:700;color:#0f172a;">{{cliente.nome}}</div>
      <div style="font-size:8.5pt;color:#64748b;">De acordo · Data: ____/____/______</div>
    </div>
  </div>`;
}

export function fillProposalVariables(html: string, vars: Record<string, string>): string {
  let out = html;
  for (const [token, val] of Object.entries(vars)) {
    out = out.split(token).join(escapeHtml(val));
  }
  return out;
}

export function buildProposalPrintHtml(
  sections: ProposalA4Sections,
  margins: ProposalMarginsCm,
  title: string,
  themeId: A4ThemeId = 'executivo',
): string {
  const theme = getA4Theme(themeId);
  const mTop = Math.round(cmParaPx(margins.superior));
  const mBottom = Math.round(cmParaPx(margins.inferior));
  const mLeft = Math.round(cmParaPx(margins.esquerda));
  const mRight = Math.round(cmParaPx(margins.direita));
  const hTop = Math.round(cmParaPx(margins.cabecalhoTopo));
  const fBottom = Math.round(cmParaPx(margins.rodapeBase));

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" />
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #e2e8f0; font-family: ${theme.fontFamily}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .guia-folha-a4 {
      position: relative;
      width: ${A4_LARGURA_PX}px;
      min-height: ${A4_ALTURA_PX}px;
      margin: 24px auto;
      background: ${theme.pageBg};
      color: ${theme.textColor};
      font-size: 10.5pt;
      line-height: 1.52;
      box-shadow: 0 8px 32px rgba(15, 23, 42, 0.16);
      overflow: hidden;
    }
    .guia-cabecalho {
      position: absolute;
      top: ${hTop}px;
      left: ${mLeft}px;
      right: ${mRight}px;
    }
    .guia-corpo {
      padding: ${mTop}px ${mRight}px ${mBottom}px ${mLeft}px;
    }
    .guia-rodape {
      position: absolute;
      bottom: ${fBottom}px;
      left: ${mLeft}px;
      right: ${mRight}px;
    }
    ${buildA4ThemeCss(theme)}
    @media print {
      html, body { background: #ffffff; }
      .guia-folha-a4 { margin: 0; box-shadow: none; width: 210mm; min-height: 297mm; }
    }
  </style>
</head>
<body>
  <div class="guia-folha-a4 guia-themed-sheet">
    ${theme.sideBarColor ? '<div class="a4-sidebar-accent"></div>' : ''}
    <div class="guia-cabecalho">${sanitizarHtml(sections.cabecalho)}</div>
    <div class="guia-corpo">${sanitizarHtml(sections.corpo)}</div>
    <div class="guia-rodape">${sanitizarHtml(sections.rodape)}</div>
  </div>
</body>
</html>`;
}

export function openHtmlPrintWindow(html: string): boolean {
  const win = window.open('', '_blank', 'width=960,height=1080');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  // A janela herda o CSP do sistema (sem script inline): quem imprime é o código daqui.
  win.document.querySelectorAll('[data-imprimir]').forEach((b) => b.addEventListener('click', () => win.print()));
  const imprimir = () => window.setTimeout(() => win.print(), 220);
  if (win.document.readyState === 'complete') imprimir();
  else win.addEventListener('load', imprimir, { once: true });
  return true;
}
