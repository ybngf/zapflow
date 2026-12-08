// Contratos e linha do tempo do cliente (V2): tudo o que aconteceu, com quem, quando e por quê.
import React, { useCallback, useEffect, useState } from 'react';
import { FileCheck2, FileText, History, Loader2, UserRound } from 'lucide-react';

type Evento = {
  id: string;
  tipo: string;
  resumo: string;
  motivo: string;
  origem: string;
  autor: { id: string | null; nome: string };
  em: string;
};
type ContratoResumo = {
  id: string;
  numero: string | null;
  title: string;
  status: string;
  total_cents: number;
  paidBrl?: number;
  nextDueDate?: string | null;
  prazo_comprometido?: string;
};

const reais = (c: number) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const dataBr = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
const ICONE: Record<string, React.ReactNode> = {
  proposta: <FileText size={14} />,
  contrato: <FileCheck2 size={14} />,
};
const STATUS: Record<string, string> = { active: 'Ativo', draft: 'Rascunho', canceled: 'Cancelado', expired: 'Encerrado', expiring: 'Vencendo' };

export function LinhaDoTempoCliente({ clienteId }: { clienteId: string }) {
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [mais, setMais] = useState(false);
  const [contratos, setContratos] = useState<ContratoResumo[] | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');

  const carregar = useCallback(
    async (antes?: string) => {
      setCarregando(true);
      try {
        const r = await fetch(`/api/contacts/${clienteId}/linha-do-tempo${antes ? `?antes=${encodeURIComponent(antes)}` : ''}`);
        const out = await r.json();
        if (!r.ok) throw new Error(out.error || 'Falha ao carregar.');
        setEventos((atual) => (antes ? [...atual, ...out.itens] : out.itens));
        setMais(Boolean(out.mais));
      } catch (e) {
        setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
      } finally {
        setCarregando(false);
      }
    },
    [clienteId]
  );

  useEffect(() => {
    void carregar();
    // Contratos: quem não tem o módulo recebe 403 e a seção some.
    fetch(`/api/contratos?cliente=${encodeURIComponent(clienteId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((out) => setContratos(out ? out.contratos : null))
      .catch(() => setContratos(null));
  }, [carregar, clienteId]);

  return (
    <div className="ldt">
      {contratos && contratos.length > 0 && (
        <section className="ldt-bloco" aria-label="Contratos">
          <h3><FileCheck2 size={15} /> Contratos</h3>
          <ul className="ldt-contratos">
            {contratos.map((c) => (
              <li key={c.id}>
                <span className="ldt-num mono">{c.numero || '—'}</span>
                <span className="ldt-ctr-titulo">
                  <strong>{c.title}</strong>
                  <small>
                    {STATUS[c.status] || c.status}
                    {c.prazo_comprometido ? ` · prometido para ${dataBr(c.prazo_comprometido)}` : ''}
                    {c.nextDueDate ? ` · próxima parcela ${dataBr(c.nextDueDate)}` : ''}
                  </small>
                </span>
                <span className="ldt-ctr-valor mono">
                  {reais(c.total_cents)}
                  {typeof c.paidBrl === 'number' && <small>{reais(Math.round(c.paidBrl * 100))} recebido</small>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="ldt-bloco" aria-label="Linha do tempo">
        <h3><History size={15} /> Linha do tempo</h3>
        {erro && <p className="proposal-error" role="alert">{erro}</p>}
        {!carregando && !eventos.length && !erro && (
          <p className="ldt-vazio">Ainda não aconteceu nada registrado aqui. Propostas, aceites e contratos deste cliente vão aparecer nesta linha.</p>
        )}
        <ol className="ldt-lista">
          {eventos.map((e) => (
            <li key={e.id} className={`ldt-item t-${e.tipo.split('.')[0]}`}>
              <span className="ldt-icone" aria-hidden>{ICONE[e.tipo.split('.')[0]] || <History size={14} />}</span>
              <div className="ldt-corpo">
                <strong>{e.resumo}</strong>
                {e.motivo && <p className="ldt-motivo">Motivo: {e.motivo}</p>}
                <small>
                  <UserRound size={11} /> {e.autor.nome || 'Sistema'} · {quando(e.em)}
                </small>
              </div>
            </li>
          ))}
        </ol>
        {carregando && <p className="ldt-vazio"><Loader2 size={14} className="spin" /> Carregando…</p>}
        {mais && !carregando && (
          <button type="button" className="btn" onClick={() => carregar(eventos[eventos.length - 1]?.em)}>Ver mais antigos</button>
        )}
      </section>
    </div>
  );
}
