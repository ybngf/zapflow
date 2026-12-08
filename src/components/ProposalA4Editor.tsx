import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eye,
  Italic,
  LayoutTemplate,
  List,
  PenTool,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Underline,
  Variable,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { sanitizarHtml } from '../lib/sanitizar-html';
import type { Contact, ProposalItem } from '../types';
import {
  A4_LAYOUT_THEMES,
  buildA4ThemeCss,
  getA4Theme,
  type A4ThemeId,
} from '../lib/a4-layout-themes';
import {
  A4_ALTURA_PX,
  A4_LARGURA_CM,
  A4_LARGURA_PX,
  buildProposalPrintHtml,
  cmParaPx,
  DEFAULT_PROPOSAL_MARGINS,
  defaultFooterHtml,
  defaultHeaderHtml,
  fillProposalVariables,
  openHtmlPrintWindow,
  PROPOSAL_VARIABLES,
  signatureBlockHtml,
  textToProposalBodyHtml,
  type ProposalMarginsCm,
} from '../lib/proposal-a4';

type Props = {
  proposal: ProposalItem;
  contact?: Contact;
  systemName?: string;
  pixKey?: string;
  templateMode?: boolean;
  onSaveTemplate?: (payload: {
    header_html: string;
    body_html: string;
    footer_html: string;
    margins: ProposalMarginsCm;
    theme: A4ThemeId;
  }) => Promise<void>;
};

const RULER_NUMBERS = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20];

const DOC_KIND_LABEL: Record<string, string> = {
  proposta: 'PROPOSTA COMERCIAL',
  contrato: 'CONTRATO',
  aviso: 'AVISO / COMUNICADO',
};

export function ProposalA4Editor({ proposal, contact, systemName = 'ZapFlow OS', pixKey = '', templateMode = false, onSaveTemplate }: Props) {
  const [margins, setMargins] = useState<ProposalMarginsCm>(() => ({ ...DEFAULT_PROPOSAL_MARGINS }));
  const [themeId, setThemeId] = useState<A4ThemeId>('executivo');
  const [scale, setScale] = useState(0.9);
  const [showThemes, setShowThemes] = useState(true);
  const [showMargins, setShowMargins] = useState(false);
  const [showVars, setShowVars] = useState(false);
  const [fillMode, setFillMode] = useState(!templateMode);
  const [savingTpl, setSavingTpl] = useState(false);
  const [activeZone, setActiveZone] = useState<'cabecalho' | 'corpo' | 'rodape'>('corpo');
  const docLabel = DOC_KIND_LABEL[proposal.doc_type || 'proposta'] || 'PROPOSTA COMERCIAL';
  const activeTheme = useMemo(() => getA4Theme(themeId), [themeId]);

  const [headerHtml, setHeaderHtml] = useState(() => defaultHeaderHtml(systemName));
  const [bodyHtml, setBodyHtml] = useState('');
  const [footerHtml, setFooterHtml] = useState(() => defaultFooterHtml(systemName));

  const headerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);

  const storageKey = `zapflow-a4-${proposal.id}`;

  const varValues = useMemo<Record<string, string>>(() => {
    const created = new Date(proposal.created_at);
    const validUntil = new Date(created.getTime() + 7 * 86400000);
    return {
      '{{cliente.nome}}': contact?.name || proposal.contact_name || 'Cliente',
      '{{cliente.telefone}}': contact?.phone || 'Não informado',
      '{{cliente.etapa}}': contact?.stage || 'proposta',
      '{{proposta.titulo}}': proposal.title,
      '{{proposta.valor}}': Number(proposal.amount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
      '{{proposta.data}}': created.toLocaleDateString('pt-BR'),
      '{{proposta.validade}}': validUntil.toLocaleDateString('pt-BR'),
      '{{proposta.codigo}}': proposal.id.toUpperCase().slice(0, 12),
      '{{empresa.nome}}': systemName,
      '{{pix.chave}}': pixKey || 'Configurar em Conexões → Checkout',
    };
  }, [proposal, contact, systemName, pixKey]);

  useEffect(() => {
    // 1. If proposal already has a4_json from IA/template generation, load it directly!
    if (proposal.a4_json) {
      try {
        const fromDb = JSON.parse(proposal.a4_json);
        if (fromDb && fromDb.corpo) {
          setHeaderHtml(fromDb.cabecalho || defaultHeaderHtml(systemName));
          setBodyHtml(fromDb.corpo);
          setFooterHtml(fromDb.rodape || defaultFooterHtml(systemName));
          if (fromDb.margens) setMargins({ ...DEFAULT_PROPOSAL_MARGINS, ...fromDb.margens });
          if (fromDb.theme) setThemeId(getA4Theme(fromDb.theme).id);
          return;
        }
      } catch {
        // fallback below
      }
    }
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      if (saved && saved.corpo) {
        setHeaderHtml(saved.cabecalho || defaultHeaderHtml(systemName));
        setBodyHtml(saved.corpo);
        setFooterHtml(saved.rodape || defaultFooterHtml(systemName));
        if (saved.margens) setMargins({ ...DEFAULT_PROPOSAL_MARGINS, ...saved.margens });
        if (saved.theme) setThemeId(getA4Theme(saved.theme).id);
        return;
      }
    } catch {
      // ignore storage errors
    }
    const isNotice = proposal.doc_type === 'aviso';
    const isContract = proposal.doc_type === 'contrato';
    const intro = `
      <div class="a4-banner">
        <div class="a4-banner-sub">${docLabel} · {{proposta.codigo}}</div>
        <div class="a4-banner-title">{{proposta.titulo}}</div>
      </div>
      <div class="a4-meta-grid">
        <div class="a4-meta-card"><span>Destinatário</span><strong>{{cliente.nome}}</strong></div>
        <div class="a4-meta-card"><span>Emissão</span><strong>{{proposta.data}}</strong></div>
        <div class="a4-meta-card"><span>${isNotice ? 'Responsável' : 'Investimento'}</span><strong>${isNotice ? '{{operador.nome}}' : '{{proposta.valor}}'}</strong></div>
      </div>
      ${textToProposalBodyHtml(proposal.content_md)}
      ${isContract ? signatureBlockHtml() : ''}
    `;
    setThemeId(isContract ? 'juridico' : isNotice ? 'tech' : 'executivo');
    setHeaderHtml(defaultHeaderHtml(systemName));
    setBodyHtml(intro);
    setFooterHtml(defaultFooterHtml(systemName));
  }, [proposal.id, proposal.a4_json, proposal.content_md, proposal.doc_type, docLabel, systemName, storageKey]);

  const persistLocal = (
    nextHeader: string,
    nextBody: string,
    nextFooter: string,
    nextMargins: ProposalMarginsCm,
    nextTheme: A4ThemeId = themeId,
  ) => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ cabecalho: nextHeader, corpo: nextBody, rodape: nextFooter, margens: nextMargins, theme: nextTheme }),
      );
    } catch {
      // ignore quota errors
    }
  };

  const execCmd = (cmd: string, value?: string) => {
    if (fillMode) setFillMode(false);
    document.execCommand(cmd, false, value);
    syncFromRefs();
  };

  const syncFromRefs = () => {
    const nh = headerRef.current?.innerHTML ?? headerHtml;
    const nb = bodyRef.current?.innerHTML ?? bodyHtml;
    const nf = footerRef.current?.innerHTML ?? footerHtml;
    setHeaderHtml(nh);
    setBodyHtml(nb);
    setFooterHtml(nf);
    persistLocal(nh, nb, nf, margins);
  };

  const insertVariable = (token: string) => {
    if (fillMode) setFillMode(false);
    const appendHtml = `<span>${token}</span>`;
    if (activeZone === 'cabecalho') {
      const next = headerHtml + ' ' + appendHtml;
      setHeaderHtml(next);
      persistLocal(next, bodyHtml, footerHtml, margins);
    } else if (activeZone === 'rodape') {
      const next = footerHtml + ' ' + appendHtml;
      setFooterHtml(next);
      persistLocal(headerHtml, bodyHtml, next, margins);
    } else {
      const next = bodyHtml + appendHtml;
      setBodyHtml(next);
      persistLocal(headerHtml, next, footerHtml, margins);
    }
  };

  const insertSignature = () => {
    if (fillMode) setFillMode(false);
    const next = bodyHtml + signatureBlockHtml();
    setBodyHtml(next);
    persistLocal(headerHtml, next, footerHtml, margins);
  };

  const resetTemplate = () => {
    localStorage.removeItem(storageKey);
    const intro = `
      <div style="margin-bottom:16px;padding:12px 16px;border-left:3px solid #0d9488;background:#f8fafc;">
        <div style="font-size:8.5pt;letter-spacing:1.4px;text-transform:uppercase;color:#0d9488;font-weight:700;">PROPOSTA COMERCIAL</div>
        <div style="font-size:15pt;font-weight:700;color:#0f172a;margin-top:2px;">{{proposta.titulo}}</div>
        <div style="font-size:9.5pt;color:#475569;margin-top:4px;">Preparada para <strong>{{cliente.nome}}</strong> · Investimento: <strong>{{proposta.valor}}</strong></div>
      </div>
      ${textToProposalBodyHtml(proposal.content_md)}
    `;
    setMargins({ ...DEFAULT_PROPOSAL_MARGINS });
    setHeaderHtml(defaultHeaderHtml(systemName));
    setBodyHtml(intro);
    setFooterHtml(defaultFooterHtml(systemName));
  };

  const printA4Pdf = () => {
    const filled = {
      cabecalho: fillProposalVariables(headerHtml, varValues),
      corpo: fillProposalVariables(bodyHtml, varValues),
      rodape: fillProposalVariables(footerHtml, varValues),
    };
    const html = buildProposalPrintHtml(filled, margins, `${proposal.title} — ${varValues['{{cliente.nome}}']}`, themeId);
    openHtmlPrintWindow(html);
  };

  // O HTML vem do banco, de colagem ou da IA (com dado de cliente): limpa antes de pôr na tela.
  const renderedHeader = useMemo(() => sanitizarHtml(fillMode ? fillProposalVariables(headerHtml, varValues) : headerHtml), [fillMode, headerHtml, varValues]);
  const renderedBody = useMemo(() => sanitizarHtml(fillMode ? fillProposalVariables(bodyHtml, varValues) : bodyHtml), [fillMode, bodyHtml, varValues]);
  const renderedFooter = useMemo(() => sanitizarHtml(fillMode ? fillProposalVariables(footerHtml, varValues) : footerHtml), [fillMode, footerHtml, varValues]);

  const mTop = Math.round(cmParaPx(margins.superior));
  const mBottom = Math.round(cmParaPx(margins.inferior));
  const mLeft = Math.round(cmParaPx(margins.esquerda));
  const mRight = Math.round(cmParaPx(margins.direita));
  const hTop = Math.round(cmParaPx(margins.cabecalhoTopo));
  const fBottom = Math.round(cmParaPx(margins.rodapeBase));

  // Régua 0–21 cm
  const rulerW = A4_LARGURA_PX * scale;
  const pxPerCm = rulerW / A4_LARGURA_CM;

  return (
    <div className="guia-studio">
      {/* Ribbon de edição (estilo Word / secretaria-saude) */}
      <div className="guia-ribbon" role="toolbar" aria-label="Ferramentas da folha A4">
        <div className="guia-ribbon-group">
          <button type="button" title="Negrito" onClick={() => execCmd('bold')}><Bold size={14} /></button>
          <button type="button" title="Itálico" onClick={() => execCmd('italic')}><Italic size={14} /></button>
          <button type="button" title="Sublinhado" onClick={() => execCmd('underline')}><Underline size={14} /></button>
        </div>
        <div className="guia-ribbon-group">
          <button type="button" title="Alinhar à esquerda" onClick={() => execCmd('justifyLeft')}><AlignLeft size={14} /></button>
          <button type="button" title="Centralizar" onClick={() => execCmd('justifyCenter')}><AlignCenter size={14} /></button>
          <button type="button" title="Alinhar à direita" onClick={() => execCmd('justifyRight')}><AlignRight size={14} /></button>
          <button type="button" title="Lista" onClick={() => execCmd('insertUnorderedList')}><List size={14} /></button>
        </div>
        <div className="guia-ribbon-group">
          <button type="button" className={`guia-ribbon-txt ${showThemes ? 'active' : ''}`} onClick={() => setShowThemes((v) => !v)}>
            <LayoutTemplate size={14} /> Temas A4
          </button>
          <button type="button" className="guia-ribbon-txt" onClick={insertSignature}>
            <PenTool size={14} /> Assinatura
          </button>
          <button type="button" className={`guia-ribbon-txt ${showMargins ? 'active' : ''}`} onClick={() => setShowMargins((v) => !v)}>
            <SlidersHorizontal size={14} /> Margens
          </button>
          <button type="button" className={`guia-ribbon-txt ${showVars ? 'active' : ''}`} onClick={() => setShowVars((v) => !v)}>
            <Variable size={14} /> Variáveis
          </button>
          <button type="button" className={`guia-ribbon-txt ${fillMode ? 'active' : ''}`} onClick={() => setFillMode((v) => !v)}>
            {fillMode ? <><Eye size={14} /> Preenchido</> : <><Sparkles size={14} /> Editando</>}
          </button>
        </div>
        <div className="guia-ribbon-group right">
          <button type="button" title="Diminuir zoom" onClick={() => setScale((s) => Math.max(0.55, Number((s - 0.1).toFixed(2))))}><ZoomOut size={14} /></button>
          <span className="guia-zoom-val mono">{Math.round(scale * 100)}%</span>
          <button type="button" title="Aumentar zoom" onClick={() => setScale((s) => Math.min(1.15, Number((s + 0.1).toFixed(2))))}><ZoomIn size={14} /></button>
          <button type="button" title="Restaurar modelo padrão" onClick={resetTemplate}><RotateCcw size={14} /></button>
          {onSaveTemplate && (
            <button
              type="button"
              className="btn btn-acao guia-print-btn"
              disabled={savingTpl}
              onClick={async () => {
                setSavingTpl(true);
                try {
                  const nh = headerRef.current?.innerHTML ?? headerHtml;
                  const nb = bodyRef.current?.innerHTML ?? bodyHtml;
                  const nf = footerRef.current?.innerHTML ?? footerHtml;
                  await onSaveTemplate({ header_html: nh, body_html: nb, footer_html: nf, margins, theme: themeId });
                } finally {
                  setSavingTpl(false);
                }
              }}
            >
              {savingTpl ? 'Salvando…' : 'Salvar modelo'}
            </button>
          )}
          <button type="button" className={onSaveTemplate ? 'btn guia-print-btn' : 'btn btn-acao guia-print-btn'} onClick={printA4Pdf}>
            <Printer size={14} /> PDF A4
          </button>
        </div>
      </div>

      {/* Galeria visual de Temas A4 (estilo PowerPoint / Pitch Deck) */}
      {showThemes && (
        <div className="a4-theme-strip" role="radiogroup" aria-label="Temas de layout A4">
          {A4_LAYOUT_THEMES.map((t) => {
            const active = t.id === themeId;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`a4-theme-thumb ${active ? 'active' : ''}`}
                onClick={() => {
                  setThemeId(t.id);
                  persistLocal(headerHtml, bodyHtml, footerHtml, margins, t.id);
                }}
              >
                <div className="a4-thumb-doc" style={{ background: t.swatchBg }}>
                  {t.sideBarColor && <span className="a4-thumb-side" style={{ background: t.sideBarColor }} />}
                  <div className="a4-thumb-hdr" style={{ background: t.swatchHeader, borderBottomColor: t.swatchAccent }}>
                    <span className="a4-thumb-dot" style={{ background: t.swatchAccent }} />
                  </div>
                  <div className="a4-thumb-lines">
                    <span style={{ background: t.swatchText, width: '74%', opacity: 0.75 }} />
                    <span style={{ background: t.swatchText, width: '56%', opacity: 0.35 }} />
                    <span className="a4-thumb-bar" style={{ background: t.swatchAccent }} />
                    <span style={{ background: t.swatchText, width: '82%', opacity: 0.25 }} />
                  </div>
                </div>
                <div className="a4-thumb-meta">
                  <strong>{t.name}</strong>
                  <span>{t.tagline}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Painel recolhível de margens A4 em cm */}
      {showMargins && (
        <div className="guia-margins-bar">
          {(
            [
              ['superior', 'Superior (cm)'],
              ['inferior', 'Inferior (cm)'],
              ['esquerda', 'Esquerda (cm)'],
              ['direita', 'Direita (cm)'],
              ['cabecalhoTopo', 'Cabeçalho (cm)'],
              ['rodapeBase', 'Rodapé (cm)'],
            ] as [keyof ProposalMarginsCm, string][]
          ).map(([key, label]) => (
            <label key={key}>
              <span>{label}</span>
              <input
                type="number"
                step="0.1"
                min="0.5"
                max="6"
                className="mono"
                value={margins[key]}
                onChange={(e) => {
                  const next = { ...margins, [key]: Math.max(0.4, Math.min(6, Number(e.target.value) || 1)) };
                  setMargins(next);
                  persistLocal(headerHtml, bodyHtml, footerHtml, next);
                }}
              />
            </label>
          ))}
        </div>
      )}

      {/* Barra recolhível de variáveis dinâmicas (ZERO sidebar fixa!) */}
      {showVars && (
        <div className="guia-vars-bar" aria-label="Variáveis dinâmicas">
          <span className="guia-vars-bar-label">Inserir em <b>{activeZone}</b>:</span>
          <div className="guia-vars-chips">
            {PROPOSAL_VARIABLES.map((v) => (
              <button key={v.token} type="button" className="guia-var-chip" title={v.token} onClick={() => insertVariable(v.token)}>
                {v.label} <code className="mono">{v.token}</code>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Folha A4 centralizada em 100% da largura (ZERO dupla sidebar) */}
      <div className="guia-stage-single">
        <div className="guia-canvas-scroll">
          <div className="guia-ruler-and-sheet" style={{ width: rulerW }}>
            {/* Régua oficial 0–21 cm (portada de GuiaEditorRuler) */}
            <div className="guia-ruler" style={{ width: rulerW }} aria-hidden="true">
              {Array.from({ length: A4_LARGURA_CM * 2 + 1 }, (_, i) => {
                const cm = i / 2;
                const isInt = i % 2 === 0;
                const showNum = isInt && RULER_NUMBERS.includes(cm);
                return (
                  <span key={cm} className={`guia-ruler-tick ${isInt ? 'major' : 'minor'}`} style={{ left: cm * pxPerCm }}>
                    {showNum && <i>{cm}</i>}
                  </span>
                );
              })}
              <div className="guia-ruler-shade left" style={{ width: margins.esquerda * pxPerCm }} />
              <div className="guia-ruler-shade right" style={{ width: margins.direita * pxPerCm }} />
            </div>

            {/* Folha A4 real escalada com tema PowerPoint aplicado ao vivo */}
            <style>{buildA4ThemeCss(activeTheme)}</style>
            <div style={{ width: rulerW, height: A4_ALTURA_PX * scale, position: 'relative' }}>
              <div
                className="guia-sheet-a4 guia-themed-sheet"
                style={{
                  width: A4_LARGURA_PX,
                  height: A4_ALTURA_PX,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }}
              >
                {activeTheme.sideBarColor && <div className="a4-sidebar-accent" />}
                <div
                  ref={headerRef}
                  className={`guia-zone ${activeZone === 'cabecalho' && !fillMode ? 'active' : ''}`}
                  style={{ position: 'absolute', top: hTop, left: mLeft, right: mRight }}
                  contentEditable={!fillMode}
                  suppressContentEditableWarning
                  onFocus={() => setActiveZone('cabecalho')}
                  onBlur={syncFromRefs}
                  dangerouslySetInnerHTML={{ __html: renderedHeader }}
                />

                <div
                  ref={bodyRef}
                  className={`guia-zone guia-zone-body ${activeZone === 'corpo' && !fillMode ? 'active' : ''}`}
                  style={{ padding: `${mTop}px ${mRight}px ${mBottom}px ${mLeft}px`, minHeight: A4_ALTURA_PX }}
                  contentEditable={!fillMode}
                  suppressContentEditableWarning
                  onFocus={() => setActiveZone('corpo')}
                  onBlur={syncFromRefs}
                  dangerouslySetInnerHTML={{ __html: renderedBody }}
                />

                <div
                  ref={footerRef}
                  className={`guia-zone ${activeZone === 'rodape' && !fillMode ? 'active' : ''}`}
                  style={{ position: 'absolute', bottom: fBottom, left: mLeft, right: mRight }}
                  contentEditable={!fillMode}
                  suppressContentEditableWarning
                  onFocus={() => setActiveZone('rodape')}
                  onBlur={syncFromRefs}
                  dangerouslySetInnerHTML={{ __html: renderedFooter }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
