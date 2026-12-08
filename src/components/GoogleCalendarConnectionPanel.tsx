import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Copy, ExternalLink, RefreshCw, Unlink } from 'lucide-react';
import type { GoogleCalendarStatus } from '../types';
import { emitZapFlowSync } from '../lib/liveSync';
import { copyToClipboard } from '../lib/clipboard';

interface Props {
  initialStatus?: GoogleCalendarStatus;
  refreshBootstrap: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function GoogleCalendarConnectionPanel({ initialStatus, refreshBootstrap, onToast }: Props) {
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(initialStatus || null);
  const [clientId, setClientId] = useState(initialStatus?.clientId || '');
  const [clientSecret, setClientSecret] = useState('');
  const [redirectUri, setRedirectUri] = useState(initialStatus?.redirectUri || '');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/integrations/google-calendar/status');
      const out = await r.json();
      if (out.ok) {
        setStatus(out);
        // Recarregar não apaga o que a pessoa colou e ainda não salvou.
        setClientId((atual) => atual || out.clientId || '');
        setRedirectUri(out.redirectUri || '');
      }
    } catch {}
  }, []);

  // Só na abertura: onToast e refreshBootstrap mudam a cada render do App (que consulta o
  // WhatsApp a cada poucos segundos), e rodar de novo desfazia o que estava sendo digitado.
  useEffect(() => {
    loadStatus();
    const params = new URLSearchParams(window.location.search);
    if (params.get('gcal') === 'connected') {
      onToast('Conta Google Calendar conectada com sucesso!');
      refreshBootstrap();
    } else if (params.get('gcal') === 'error') {
      const motivo = params.get('reason') || 'autorização cancelada';
      // Fica na tela: um aviso de poucos segundos passava despercebido e parecia que tinha conectado.
      const dica = /client secret/i.test(motivo) ? ' Cole o Client Secret de novo (o do mesmo cliente OAuth), salve e reconecte.' : '';
      setTestResult({ ok: false, msg: `O Google não conectou: ${motivo}${dica}` });
      onToast(`Erro na conexão Google: ${motivo}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const auto = status?.automation;

  const saveConfig = async (extraAutomation?: Partial<GoogleCalendarStatus['automation']>) => {
    setSaving(true);
    try {
      const r = await fetch('/api/integrations/google-calendar/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: clientId.trim(),
          clientSecret: clientSecret.trim() || undefined,
          redirectUri: redirectUri.trim(),
          automation: extraAutomation ? { ...(auto || {}), ...extraAutomation } : auto,
        }),
      });
      const out = await r.json();
      if (!r.ok || !out.ok) {
        onToast(out.error || 'Erro ao salvar configuração Google Calendar.');
      } else {
        setStatus(out);
        setClientSecret('');
        await refreshBootstrap();
        emitZapFlowSync(['agenda', 'connections']);
        onToast('Configuração do Google Calendar salva.');
      }
    } finally {
      setSaving(false);
    }
  };

  const startOAuth = async () => {
    try {
      const r = await fetch('/api/integrations/google-calendar/auth-url');
      const out = await r.json();
      if (!r.ok || !out.ok || !out.url) {
        onToast(out.error || 'Informe Client ID e Client Secret antes de conectar.');
        return;
      }
      window.open(out.url, '_self');
    } catch {
      onToast('Não foi possível iniciar o fluxo OAuth2 do Google.');
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await fetch('/api/integrations/google-calendar/test', { method: 'POST' });
      const out = await r.json();
      if (out.ok) {
        setTestResult({ ok: true, msg: `Conectado a "${out.calendarSummary}" (${out.timeZone}) · ${out.ms}ms` });
        onToast('Integração Google Calendar validada!');
      } else {
        setTestResult({ ok: false, msg: out.error || 'Falha ao testar integração.' });
      }
    } finally {
      setTesting(false);
    }
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      const r = await fetch('/api/integrations/google-calendar/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const out = await r.json();
      if (out.ok) {
        await Promise.all([loadStatus(), refreshBootstrap()]);
        emitZapFlowSync(['agenda']);
        onToast(`Sincronizado: +${out.created} novo(s), ${out.updated} atualizado(s), ${out.canceled} cancelado(s).`);
      } else {
        onToast(out.error || 'Falha ao sincronizar Google Calendar.');
      }
    } finally {
      setSyncing(false);
    }
  };

  const disconnect = async () => {
    const r = await fetch('/api/integrations/google-calendar/disconnect', { method: 'POST' });
    const out = await r.json();
    if (out.ok) {
      setStatus(out);
      setTestResult(null);
      await refreshBootstrap();
      emitZapFlowSync(['agenda', 'connections']);
      onToast('Conta Google Calendar desconectada. Você pode reconectar quando quiser.');
    }
  };

  const selectCal = async (calendarId: string) => {
    const r = await fetch('/api/integrations/google-calendar/select-calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ calendarId }),
    });
    const out = await r.json();
    if (out.ok) {
      setStatus(out);
      await refreshBootstrap();
      emitZapFlowSync(['agenda']);
      onToast(`Calendário ativo alterado para ${out.selectedCalendarSummary}.`);
    }
  };

  return (
    <div className="sys-native-box" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="sys-native-row">
        <div>
          <strong>Status do Google Calendar & Google Meet</strong>
          <p>
            {status?.connected
              ? `Conectado como ${status.email || 'conta Google'} · Calendário ativo: ${status.selectedCalendarSummary}`
              : status?.configured
                ? 'Credenciais OAuth salvas — clique em "Conectar conta Google" para autorizar acesso ao calendário.'
                : 'Informe o Client ID e Client Secret do Google Cloud Console (Google Calendar API ativada).'}
          </p>
        </div>
        <div className="sys-detail-actions">
          {!status?.connected ? (
            <button type="button" className="btn btn-acao" disabled={!status?.configured} onClick={startOAuth}>
              <ExternalLink size={14} /> Conectar conta Google
            </button>
          ) : (
            <>
              <button type="button" className="btn" disabled={testing} onClick={testConnection}>
                <CheckCircle2 size={14} /> {testing ? 'Testando...' : 'Testar integração'}
              </button>
              <button type="button" className="btn" disabled={syncing} onClick={syncNow}>
                <RefreshCw size={14} /> {syncing ? 'Sincronizando...' : 'Sincronizar'}
              </button>
              <button type="button" className="btn" onClick={startOAuth}>
                <Calendar size={14} /> Reconectar
              </button>
              <button type="button" className="btn btn-perigo" onClick={disconnect}>
                <Unlink size={14} /> Desconectar
              </button>
            </>
          )}
        </div>
      </div>

      {testResult && (
        <div className={testResult.ok ? 'ag-test-ok' : 'proposal-error'}>
          {testResult.msg}
        </div>
      )}

      {/* Seleção de calendário quando conectado */}
      {status?.connected && (
        <div className="sys-form-grid">
          <div className="ag-field">
            <label className="rotulo">Calendário sincronizado</label>
            <select
              className="select"
              value={status.selectedCalendarId}
              onChange={(e) => selectCal(e.target.value)}
            >
              {(status.calendars?.length
                ? status.calendars
                : [{ id: 'primary', summary: 'Calendário principal' }]
              ).map((cal) => (
                <option key={cal.id} value={cal.id}>
                  {cal.summary} {cal.primary ? '(Principal)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const r = await fetch('/api/integrations/google-calendar/calendars');
                const out = await r.json();
                if (out.ok) {
                  await loadStatus();
                  onToast(`${out.calendars.length} calendário(s) carregado(s).`);
                } else {
                  onToast(out.error || 'Falha ao listar calendários.');
                }
              }}
            >
              <RefreshCw size={13} /> Atualizar calendários
            </button>
          </div>
        </div>
      )}

      {/* Credenciais OAuth2 oficiais */}
      <div className="sys-form-grid">
        <div className="ag-field">
          <label className="rotulo">OAuth Client ID (Google Cloud)</label>
          <input
            className="input"
            autoComplete="off"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="xxxx.apps.googleusercontent.com"
          />
        </div>
        <div className="ag-field">
          <label className="rotulo">OAuth Client Secret {status?.hasClientSecret ? '(salvo e cifrado)' : ''}</label>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder={status?.hasClientSecret ? '•••••••• (deixe vazio para manter)' : 'GOCSPX-...'}
          />
        </div>
      </div>

      <div className="sys-webhook-bar">
        <span>Redirect URI (Google Cloud)</span>
        <code className="mono">{redirectUri || status?.redirectUri || 'http://127.0.0.1:4180/api/integrations/google-calendar/callback'}</code>
        <button
          type="button"
          className="btn btn-quieto"
          onClick={async () => {
            const ok = await copyToClipboard(redirectUri || status?.redirectUri || '');
            onToast(ok ? 'Redirect URI copiada' : 'Não foi possível copiar');
          }}
        >
          <Copy size={13} /> Copiar
        </button>
      </div>

      {/* Regras de automação e permissões de agentes */}
      {auto && (
        <div className="ag-auto-grid">
          <div className="ag-auto-col">
            <h4 className="fin-subhead">Automação da Agenda & WhatsApp</h4>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.autoCreateMeet}
                onChange={(e) => saveConfig({ autoCreateMeet: e.target.checked })}
              />
              Criar link Google Meet automaticamente
            </label>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.autoSendConfirmation}
                onChange={(e) => saveConfig({ autoSendConfirmation: e.target.checked })}
              />
              Enviar confirmação automática no WhatsApp
            </label>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.autoSendReschedule}
                onChange={(e) => saveConfig({ autoSendReschedule: e.target.checked })}
              />
              Comunicar reagendamento e novo link
            </label>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.autoSendCancel}
                onChange={(e) => saveConfig({ autoSendCancel: e.target.checked })}
              />
              Comunicar cancelamento ao cliente
            </label>
          </div>

          <div className="ag-auto-col">
            <h4 className="fin-subhead">Permissões de Agentes & Horário Comercial</h4>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.allowAgentsReadAvailability}
                onChange={(e) => saveConfig({ allowAgentsReadAvailability: e.target.checked })}
              />
              Agentes podem consultar disponibilidade
            </label>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.allowAgentsSchedule}
                onChange={(e) => saveConfig({ allowAgentsSchedule: e.target.checked })}
              />
              Agentes podem criar agendamentos
            </label>
            <label className="trk-check-row">
              <input
                type="checkbox"
                checked={auto.allowAgentsReschedule}
                onChange={(e) => saveConfig({ allowAgentsReschedule: e.target.checked })}
              />
              Agentes podem reagendar reuniões
            </label>
            <div className="sys-form-grid" style={{ marginTop: 6 }}>
              <div className="ag-field">
                <label className="rotulo">Início expediente</label>
                <input
                  type="time"
                  className="input mono"
                  value={auto.workHoursStart}
                  onChange={(e) => saveConfig({ workHoursStart: e.target.value })}
                />
              </div>
              <div className="ag-field">
                <label className="rotulo">Fim expediente</label>
                <input
                  type="time"
                  className="input mono"
                  value={auto.workHoursEnd}
                  onChange={(e) => saveConfig({ workHoursEnd: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="sys-detail-actions">
        <button type="button" className="btn btn-acao" disabled={saving} onClick={() => saveConfig()}>
          {saving ? 'Salvando...' : 'Salvar credenciais OAuth'}
        </button>
      </div>
    </div>
  );
}
