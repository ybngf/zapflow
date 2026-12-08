// Combinados com o cliente (V2): o que vale só para este cliente. A equipe e a IA leem antes de agir.
import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, Handshake, MessageSquareText, Pencil, Plus, UserCheck, Wallet, X } from 'lucide-react';
import { chamar } from '../lib/processos';

type Combinado = { id: string; tipo: string; tipoNome: string; texto: string; ativo: boolean; criadoPor: string; criadoEm: string };
type Resp = { combinados: Combinado[]; tipos: Record<string, string> };

const ICONE: Record<string, React.ReactNode> = {
  reuniao: <CalendarClock size={14} />,
  aprovacao: <UserCheck size={14} />,
  prazo: <CalendarClock size={14} />,
  pagamento: <Wallet size={14} />,
  contato: <MessageSquareText size={14} />,
  outro: <Handshake size={14} />,
};
const EXEMPLO: Record<string, string> = {
  reuniao: 'Reunião quinzenal às terças, 10h',
  aprovacao: 'Aprova só às sextas, com a Ana e o Bruno',
  prazo: 'Entregas sempre com 2 dias de folga',
  pagamento: 'Paga todo dia 15, por boleto',
  contato: 'Falar com a Ana (financeiro), não com o dono',
  outro: 'Não ligar antes das 9h',
};

export function Combinados({ clienteId }: { clienteId: string }) {
  const [r, setR] = useState<Resp | null>(null);
  const [erro, setErro] = useState('');
  const [form, setForm] = useState<{ id?: string; tipo: string; texto: string } | null>(null);
  const [pode, setPode] = useState(true);

  const carregar = useCallback(async () => {
    try {
      setR(await chamar<Resp>(`/api/contacts/${clienteId}/combinados`));
    } catch (e) {
      if ((e as { status?: number }).status === 403) setPode(false);
      setR(null);
    }
  }, [clienteId]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  if (!r || !pode) return null;

  const enviar = async (url: string, method: 'POST' | 'PUT', body: unknown) => {
    setErro('');
    try {
      setR(await chamar<Resp>(url, { method, body }));
      return true;
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
      return false;
    }
  };

  return (
    <section className="cab-bloco cmb" aria-label="Combinados com o cliente">
      <div className="cab-cabeca">
        <h3><Handshake size={15} /> Combinados com o cliente</h3>
        {!form && <button type="button" className="btn rdt-mini" onClick={() => setForm({ tipo: 'reuniao', texto: '' })}><Plus size={13} /> Combinado</button>}
      </div>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {form && (
        <form
          className="cmb-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = form.id
              ? await enviar(`/api/contacts/${clienteId}/combinados/${form.id}`, 'PUT', { tipo: form.tipo, texto: form.texto })
              : await enviar(`/api/contacts/${clienteId}/combinados`, 'POST', form);
            if (ok) setForm(null);
          }}
        >
          <select className="input" aria-label="Tipo" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
            {Object.entries(r.tipos).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input className="input" autoFocus required maxLength={500} aria-label="Combinado" placeholder={`Ex.: ${EXEMPLO[form.tipo] || ''}`} value={form.texto} onChange={(e) => setForm({ ...form, texto: e.target.value })} />
          <button type="submit" className="btn btn-acao rdt-mini"><Check size={13} /> {form.id ? 'Salvar' : 'Combinar'}</button>
          <button type="button" className="btn btn-quieto rdt-mini" onClick={() => setForm(null)}>Cancelar</button>
        </form>
      )}
      {r.combinados.length ? (
        <ul className="cmb-lista">
          {r.combinados.map((c) => (
            <li key={c.id}>
              <span className="cmb-tipo">{ICONE[c.tipo] || ICONE.outro} {c.tipoNome}</span>
              <span className="cmb-texto">{c.texto}</span>
              <span className="cmb-acoes">
                <button type="button" className="btn btn-quieto rdt-mini" aria-label={`Editar: ${c.texto}`} onClick={() => setForm({ id: c.id, tipo: c.tipo, texto: c.texto })}><Pencil size={13} /></button>
                <button type="button" className="btn btn-quieto rdt-mini" aria-label={`Encerrar: ${c.texto}`} title="Encerrar (fica no histórico)" onClick={() => enviar(`/api/contacts/${clienteId}/combinados/${c.id}`, 'PUT', { ativo: false })}><X size={13} /></button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        !form && <p className="cab-vazio">Nada combinado ainda. Ex.: “aprova só às sextas”, “reunião quinzenal”, “falar com a Ana”. A equipe e a IA leem isto antes de agir.</p>
      )}
    </section>
  );
}
