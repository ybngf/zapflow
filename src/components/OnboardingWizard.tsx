import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, CreditCard, MessageSquare, QrCode, Rocket, Sparkles, User, X } from 'lucide-react';
import type { BootstrapData } from '../types';
import { RingGauge } from './BentoWidgets';
import { ZapFlowLogo } from './ZapFlowLogo';

type StepId = 'perfil' | 'whatsapp' | 'ia' | 'checkout' | 'pronto';

const STEPS: { id: StepId; label: string; sub: string; icon: React.ReactNode }[] = [
  { id: 'perfil', label: 'Conta & empresa', sub: 'Admin e perfil da empresa', icon: <User size={15} /> },
  { id: 'whatsapp', label: 'WhatsApp', sub: 'Oficial (Meta) ou QR', icon: <MessageSquare size={15} /> },
  { id: 'ia', label: 'IA (BYOK)', sub: 'Provedor e modelo', icon: <Sparkles size={15} /> },
  { id: 'checkout', label: 'Checkout / Pix', sub: 'Recebimento direto', icon: <CreditCard size={15} /> },
  { id: 'pronto', label: 'Pronto', sub: 'Checklist e próximos passos', icon: <Rocket size={15} /> },
];

const AI_PROVIDERS = [
  { id: 'anthropic', code: 'Cl', name: 'Claude', model: 'claude-sonnet-5-5' },
  { id: 'openai', code: 'AI', name: 'ChatGPT', model: 'gpt-5-mini' },
  { id: 'gemini', code: 'Ge', name: 'Gemini', model: 'gemini-flash-latest' },
  { id: 'grok', code: 'xA', name: 'Grok', model: 'grok-4.3' },
  { id: 'deepseek', code: 'DS', name: 'DeepSeek', model: 'deepseek-chat' },
  { id: 'openrouter', code: 'OR', name: 'OpenRouter', model: 'openai/gpt-5-mini' },
  { id: 'ollama', code: '</>', name: 'Ollama', model: 'llama3.2' },
];

type Props = {
  data: BootstrapData;
  initialStep?: StepId;
  onClose: () => void;
  onFinishTo: (dest: 'dashboard' | 'proposals' | 'agents') => void;
  refreshBootstrap: () => Promise<void>;
  onToast: (msg: string) => void;
};

export function OnboardingWizard({ data, initialStep = 'perfil', onClose, onFinishTo, refreshBootstrap, onToast }: Props) {
  const [step, setStep] = useState<StepId>(initialStep);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [systemName, setSystemName] = useState('ZapFlow OS');
  const [operatorName, setOperatorName] = useState('');
  const [operatorEmail, setOperatorEmail] = useState('');
  const [defaultNiche, setDefaultNiche] = useState('geral');

  const [aiProvider, setAiProvider] = useState('anthropic');
  const [aiModel, setAiModel] = useState('claude-sonnet-5-5');
  const [aiKey, setAiKey] = useState('');

  const [pixKey, setPixKey] = useState('');
  const [pixName, setPixName] = useState('ZAPFLOW');
  const [pixCity, setPixCity] = useState('SAO PAULO');

  const [checklist, setChecklist] = useState({ whatsapp: false, ia: false, voz: true, checkout: false });

  const loadOnboarding = useCallback(async () => {
    const r = await fetch('/api/system/onboarding');
    const out = await r.json();
    if (out.ok) {
      if (out.config) {
        setSystemName(out.config.systemName || 'ZapFlow OS');
        setOperatorName(out.config.operatorName || '');
        setOperatorEmail(out.config.operatorEmail || '');
        setDefaultNiche(out.config.defaultNiche || 'geral');
      }
      if (out.checklist) setChecklist(out.checklist);
    }
  }, []);

  useEffect(() => {
    loadOnboarding();
  }, [loadOnboarding]);

  const idx = STEPS.findIndex((s) => s.id === step);
  const goNext = () => {
    setError('');
    const next = STEPS[idx + 1];
    if (next) setStep(next.id);
  };

  // Status do WhatsApp ao vivo: enquanto o QR é gerado ou espera a leitura, a tela pergunta de novo
  // sozinha (antes o QR só aparecia com F5, e a pessoa clicava de novo em "Gerar QR Code").
  const [waAoVivo, setWaAoVivo] = useState<Props['data']['whatsapp'] | null>(null);
  const wa = waAoVivo || data.whatsapp;
  const esperandoQr = wa.status === 'connecting' || wa.status === 'qr';
  useEffect(() => {
    if (step !== 'whatsapp' || !esperandoQr) return;
    const t = window.setInterval(async () => {
      try {
        const r = await fetch('/api/whatsapp/status');
        if (!r.ok) return;
        const st = await r.json();
        setWaAoVivo(st);
        if (st.status === 'connected') refreshBootstrap();
      } catch {}
    }, 2500);
    return () => window.clearInterval(t);
  }, [step, esperandoQr, refreshBootstrap]);

  const waReady = checklist.whatsapp || wa.status === 'connected';
  const iaReady = checklist.ia || data.aiConfig.hasKey;
  const pixReady = checklist.checkout || Boolean(data.pixConfig?.key);
  const readyCount = [true, waReady, iaReady, pixReady].filter(Boolean).length;
  const readyPercent = Math.round((readyCount / 4) * 100);

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/system/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemName, operatorName, operatorEmail, defaultNiche }),
      });
      const out = await r.json();
      if (!r.ok || !out.ok) throw new Error(out.error || 'Falha ao salvar perfil.');
      await loadOnboarding();
      goNext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  };

  const saveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/system/connections/ia/${aiProvider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { chave: aiKey, modelo: aiModel }, activate: true }),
      });
      const out = await r.json();
      if (!r.ok || !out.ok) throw new Error(out.error || 'Preencha a chave de API ou clique em pular.');
      await refreshBootstrap();
      await loadOnboarding();
      onToast('IA conectada');
      goNext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar IA.');
    } finally {
      setBusy(false);
    }
  };

  const savePix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/system/connections/checkout/pix_manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { chave: pixKey, nome: pixName, cidade: pixCity }, activate: true }),
      });
      const out = await r.json();
      if (!r.ok || !out.ok) throw new Error(out.error || 'Preencha sua chave Pix ou clique em pular.');
      await refreshBootstrap();
      await loadOnboarding();
      onToast('Pix configurado');
      goNext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar Pix.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async (dest: 'dashboard' | 'proposals' | 'agents') => {
    await fetch('/api/system/onboarding/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skipped: false }),
    });
    onFinishTo(dest);
  };

  const skipLater = async () => {
    await fetch('/api/system/onboarding/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skipped: true }),
    });
    onClose();
  };

  return (
    <div className="onb-overlay" role="dialog" aria-modal="true" aria-label="Primeiros passos do ZapFlow">
      <div className="onb-shell">
        <aside className="onb-rail">
          <div className="onb-rail-top">
            <span className="onb-brand">
              <ZapFlowLogo size={28} />
              <strong>{systemName || 'ZapFlow OS'}</strong>
            </span>
            <p className="onb-rail-desc">Configure o essencial em etapas curtas. Qualquer passo pode ser pulado e ajustado depois em Conexões.</p>
          </div>

          <div className="onb-rail-progress">
            <RingGauge percent={readyPercent} label={`${readyPercent}%`} color="var(--lima)" />
            <div>
              <strong>{readyCount} de 4 prontos</strong>
              <span>Banco SQLite local ativo</span>
            </div>
          </div>

          <ol className="onb-rail-steps" aria-label="Etapas">
            {STEPS.map((s, i) => {
              const isDone =
                (s.id === 'whatsapp' && waReady) ||
                (s.id === 'ia' && iaReady) ||
                (s.id === 'checkout' && pixReady) ||
                i < idx;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={i === idx ? 'step' : undefined}
                    className={`onb-rail-step ${i === idx ? 'active' : isDone ? 'done' : ''}`}
                    onClick={() => { setError(''); setStep(s.id); }}
                  >
                    <span className="onb-step-ico">{isDone && i !== idx ? <Check size={14} /> : s.icon}</span>
                    <span className="onb-step-txt">
                      <strong>{s.label}</strong>
                      <small>{s.sub}</small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <button type="button" className="onb-rail-close" onClick={skipLater}>
            Terminar depois <X size={15} />
          </button>
        </aside>

        <main className="onb-main">
          {error && <p className="proposal-error" role="alert">{error}</p>}

          {step === 'perfil' && (
            <section className="onb-stage">
              <p className="onb-kicker mono">PASSO 1 DE 4 · IDENTIDADE</p>
              <h1>Vamos preparar seu workspace.</h1>
              <p className="onb-sub">
                Esse nome aparece no painel, nos avisos e no cabeçalho das propostas comerciais.
              </p>
              <form onSubmit={saveProfile} className="onb-card">
                <div className="sys-form-grid">
                  <label className="sys-field">
                    <span>Nome do sistema</span>
                    <input required value={systemName} onChange={(e) => setSystemName(e.target.value)} placeholder="ZapFlow OS" />
                  </label>
                  <label className="sys-field">
                    <span>Seu nome</span>
                    <input required value={operatorName} onChange={(e) => setOperatorName(e.target.value)} placeholder="Ex.: Matheus" />
                  </label>
                  <label className="sys-field">
                    <span>E-mail do operador</span>
                    <input type="email" value={operatorEmail} onChange={(e) => setOperatorEmail(e.target.value)} placeholder="voce@empresa.com" />
                  </label>
                  <label className="sys-field">
                    <span>Nicho principal</span>
                    <input value={defaultNiche} onChange={(e) => setDefaultNiche(e.target.value)} placeholder="Ex.: agencia, clinica, barbearia, geral" />
                  </label>
                </div>
                <div className="onb-actions">
                  <button type="submit" className="btn btn-acao" disabled={busy}>
                    Salvar e continuar <ArrowRight size={15} />
                  </button>
                </div>
              </form>
            </section>
          )}

          {step === 'whatsapp' && (
            <section className="onb-stage">
              <p className="onb-kicker mono">PASSO 2 DE 4 · WHATSAPP</p>
              <h1>Conecte o WhatsApp da operação.</h1>
              <p className="onb-sub">
                Duas formas: a <strong>API oficial da Meta</strong> (recomendada para CRM) ou o <strong>QR Code (Baileys)</strong> para testar rápido.
              </p>
              <div className="onb-wa-warn" role="note">
                <AlertTriangle size={18} />
                <div>
                  <strong>Baileys não é oficial.</strong>
                  <p>
                    Ele imita o WhatsApp Web e não tem aval da Meta. Disparo em massa, muita mensagem automática ou contato que não te conhece
                    pode <strong>bloquear o número</strong>. Para operar um CRM de verdade use a <strong>WhatsApp Cloud API (oficial)</strong> em
                    Conexões → WhatsApp → Meta. Se for usar o QR, use um número secundário e não faça disparo para lista fria.
                  </p>
                </div>
              </div>
              <div className="onb-card">
                <div className="sys-native-row">
                  <div>
                    <strong>Baileys (QR Code local · não oficial)</strong>
                    <p>
                      {wa.connectedUser
                        ? `Conectado como ${wa.connectedUser.name}`
                        : `Estado atual: ${wa.status}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-acao"
                    disabled={esperandoQr || wa.status === 'connected'}
                    onClick={async () => {
                      const r = await fetch('/api/whatsapp/connect', { method: 'POST' });
                      if (r.ok) setWaAoVivo(await r.json());
                      onToast('Gerando QR Code…');
                    }}
                  >
                    <QrCode size={15} /> {esperandoQr ? (wa.qrDataUrl ? 'Esperando a leitura…' : 'Gerando QR Code…') : 'Gerar QR Code'}
                  </button>
                </div>
                {wa.qrDataUrl && (
                  <div className="sys-qr-wrap">
                    <img src={wa.qrDataUrl} alt="QR Code WhatsApp" width={210} height={210} />
                    <span>Abra o WhatsApp → Aparelhos conectados → Conectar aparelho</span>
                  </div>
                )}
                <div className="onb-actions">
                  <button type="button" className="btn btn-acao" onClick={goNext}>
                    {waReady ? 'Continuar' : 'Pular por agora'} <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            </section>
          )}

          {step === 'ia' && (
            <section className="onb-stage">
              <p className="onb-kicker mono">PASSO 3 DE 4 · INTELIGÊNCIA</p>
              <h1>Escolha sua IA (BYOK).</h1>
              <p className="onb-sub">
                As chaves ficam cifradas em AES-256 no banco local e alimentam atendimento, propostas e Consulta.
              </p>
              <form onSubmit={saveAi} className="onb-card">
                <div className="onb-provider-pills" role="radiogroup" aria-label="Provedor de IA">
                  {AI_PROVIDERS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`onb-provider-pill ${aiProvider === p.id ? 'active' : ''}`}
                      onClick={() => { setAiProvider(p.id); setAiModel(p.model); }}
                    >
                      <span className="sys-brand-tile">{p.code}</span>
                      <strong>{p.name}</strong>
                    </button>
                  ))}
                </div>
                <div className="sys-form-grid">
                  <label className="sys-field">
                    <span>Modelo</span>
                    <input className="mono" value={aiModel} onChange={(e) => setAiModel(e.target.value)} />
                  </label>
                  <label className="sys-field">
                    <span>Chave de API</span>
                    <input type="password" className="mono" value={aiKey} onChange={(e) => setAiKey(e.target.value)} placeholder="sk-… / sk-ant-… / AIza…" />
                  </label>
                </div>
                <div className="onb-actions">
                  <button type="button" className="btn" onClick={goNext}>Pular por agora →</button>
                  <button type="submit" className="btn btn-acao" disabled={busy}>
                    <Sparkles size={15} /> {busy ? 'Salvando…' : 'Salvar e continuar'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {step === 'checkout' && (
            <section className="onb-stage">
              <p className="onb-kicker mono">PASSO 4 DE 4 · RECEBIMENTO</p>
              <h1>Como você recebe pelas propostas?</h1>
              <p className="onb-sub">
                Informe sua chave Pix para gerar QR Codes EMVCo direto no CRM. Mercado Pago, Stripe e Asaas ficam em Conexões.
              </p>
              <form onSubmit={savePix} className="onb-card">
                <div className="sys-form-grid">
                  <label className="sys-field span-2">
                    <span>Chave Pix</span>
                    <input value={pixKey} onChange={(e) => setPixKey(e.target.value)} placeholder="CPF, CNPJ, e-mail, celular ou chave aleatória" />
                  </label>
                  <label className="sys-field">
                    <span>Nome do recebedor</span>
                    <input value={pixName} onChange={(e) => setPixName(e.target.value)} />
                  </label>
                  <label className="sys-field">
                    <span>Cidade</span>
                    <input value={pixCity} onChange={(e) => setPixCity(e.target.value)} />
                  </label>
                </div>
                <div className="onb-actions">
                  <button type="button" className="btn" onClick={goNext}>Pular por agora →</button>
                  <button type="submit" className="btn btn-acao" disabled={busy}>
                    {busy ? 'Salvando…' : 'Salvar e finalizar'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {step === 'pronto' && (
            <section className="onb-stage">
              <p className="onb-kicker mono">TUDO PRONTO</p>
              <h1>Pronto para operar.</h1>
              <p className="onb-sub">Banco local ativo em <code className="mono">data/crm.sqlite</code>. Tudo pode ser ajustado em Conexões.</p>
              <ul className="onb-checklist">
                {[
                  { key: 'whatsapp' as const, label: 'WhatsApp', ok: waReady, missing: 'sem WhatsApp, propostas ficam em rascunho até conectar', jump: 'whatsapp' as StepId },
                  { key: 'ia' as const, label: 'IA (BYOK)', ok: iaReady, missing: 'sem chave BYOK, respostas e propostas usam motor local', jump: 'ia' as StepId },
                  { key: 'voz' as const, label: 'Voz PT-BR', ok: true, missing: '', jump: 'pronto' as StepId },
                  { key: 'checkout' as const, label: 'Checkout / Pix', ok: pixReady, missing: 'sem Pix/Checkout, cobranças ficam desativadas', jump: 'checkout' as StepId },
                ].map((item) => (
                  <li key={item.key}>
                    <span className="onb-check-left">
                      <span className={`selo ${item.ok ? 'selo-ok' : ''}`}>{item.ok ? <><Check size={12} /> ligado</> : 'depois'}</span>
                      <strong>{item.label}</strong>
                      {!item.ok && <small>{item.missing}</small>}
                    </span>
                    {!item.ok && (
                      <button type="button" className="sys-inline-btn" onClick={() => setStep(item.jump)}>
                        Ligar agora
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="onb-actions start">
                <button type="button" className="btn btn-acao" onClick={() => finish('proposals')}>
                  Abrir Propostas
                </button>
                <button type="button" className="btn" onClick={() => finish('agents')}>
                  Abrir Consulta
                </button>
                <button type="button" className="btn" onClick={() => finish('dashboard')}>
                  Ir para o painel
                </button>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}
