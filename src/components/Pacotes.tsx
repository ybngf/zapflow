// Pacotes de sessões (V2): no cliente (usar sessão, desfazer, pacote à mão) e no catálogo (o item é um pacote).
import React, { useCallback, useEffect, useState } from 'react';
import { Package, Plus, Undo2, X } from 'lucide-react';
import { chamar, dataBr, hojeIso } from '../lib/processos';

const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);
type Pacote = { id: string; nome: string; total: number; usadas: number; restantes: number; validade: string | null; status: 'ativo' | 'esgotado' | 'vencido' | 'cancelado'; usos: { id: string; data: string; nota: string; autor: string; status: string; desfeitoMotivo: string }[] };
const TOM = { ativo: 'ok', esgotado: 'neutro', vencido: 'atrasado', cancelado: 'neutro' } as const;

function UmPacote({ p, onMudou }: { p: Pacote; onMudou: (x: Pacote) => void }) {
  const [usar, setUsar] = useState(false);
  const [data, setData] = useState(hojeIso());
  const [nota, setNota] = useState('');
  const [desfazendo, setDesfazendo] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [verUsos, setVerUsos] = useState(false);
  const [erro, setErro] = useState('');
  const agir = async (url: string, body: unknown) => {
    setErro('');
    try {
      onMudou((await chamar<{ pacote: Pacote }>(url, { method: 'POST', body })).pacote);
      return true;
    } catch (e) {
      setErro(msg(e, 'Não deu certo.'));
      return false;
    }
  };
  return (
    <li className="pac">
      <div className="pac-linha">
        <strong>{p.nome}</strong>
        <span className={`pc-saude mini ${TOM[p.status]}`}>{p.status === 'ativo' ? `${p.restantes} de ${p.total} restante(s)` : p.status}</span>
        {p.validade && <small className="ng-nota">até {dataBr(p.validade)}</small>}
      </div>
      <div className="pac-barra" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.usadas} aria-label={`${p.usadas} de ${p.total} sessões usadas`}>
        {Array.from({ length: Math.min(p.total, 40) }, (_, i) => <i key={i} className={i < p.usadas ? 'usada' : ''} />)}
      </div>
      <div className="pv-form-botoes">
        {p.status === 'ativo' && !usar && <button type="button" className="btn btn-acao" onClick={() => setUsar(true)}>Usar sessão</button>}
        {p.usos.length > 0 && <button type="button" className="cart-link" onClick={() => setVerUsos(!verUsos)}>{verUsos ? 'Esconder sessões' : `Ver ${p.usos.length} sessão(ões)`}</button>}
      </div>
      {usar && (
        <div className="pv-form pv-form-linha">
          <input className="input" type="date" max={hojeIso()} value={data} onChange={(e) => setData(e.target.value)} aria-label="Data da sessão" />
          <input className="input pv-novo-titulo" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (opcional)" />
          <button type="button" className="btn btn-acao" onClick={async () => (await agir(`/api/pacotes/${p.id}/usar`, { data, nota })) && (setUsar(false), setNota(''))}>Registrar</button>
          <button type="button" className="btn" onClick={() => setUsar(false)}>Voltar</button>
        </div>
      )}
      {verUsos && (
        <ul className="hr-lista">
          {p.usos.map((u) => (
            <li key={u.id} className={u.status !== 'ok' ? 'cancelado' : ''}>
              <div className="hr-linha">
                <span className="hr-dia">{dataBr(u.data)}</span>
                <span className="hr-o-que">{u.nota || 'sessão'}{u.autor ? ` · ${u.autor}` : ''}{u.status !== 'ok' ? ` · desfeita: ${u.desfeitoMotivo}` : ''}</span>
                {u.status === 'ok' && desfazendo !== u.id && <button type="button" className="btn pp-icone" aria-label="Desfazer sessão" title="Desfazer sessão" onClick={() => (setDesfazendo(u.id), setMotivo(''))}><Undo2 size={13} /></button>}
              </div>
              {desfazendo === u.id && (
                <div className="pv-form pv-form-linha">
                  <input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (fica guardado)" autoFocus />
                  <button type="button" className="btn btn-perigo" disabled={!motivo.trim()} onClick={async () => (await agir(`/api/pacotes/usos/${u.id}/desfazer`, { motivo })) && setDesfazendo(null)}>Desfazer</button>
                  <button type="button" className="btn" onClick={() => setDesfazendo(null)}><X size={13} /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
    </li>
  );
}

/** Bloco "Pacotes" na cabine do cliente. Some quando o cliente não tem pacote (e mostra o botão de criar). */
export function PacotesDoCliente({ clienteId }: { clienteId: string }) {
  const [lista, setLista] = useState<Pacote[] | null>(null);
  const [novo, setNovo] = useState(false);
  const [f, setF] = useState({ nome: '', total: '10', validade: '' });
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => chamar<{ pacotes: Pacote[] }>(`/api/contacts/${clienteId}/pacotes`).then((r) => setLista(r.pacotes), () => setLista(null)), [clienteId]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  if (!lista) return null;
  const visiveis = lista.filter((p) => p.status !== 'cancelado');
  return (
    <section className="cab-bloco" aria-label="Pacotes de sessões">
      <div className="cab-cabeca">
        <h3><Package size={15} /> Pacotes</h3>
        {!novo && <button type="button" className="btn btn-quieto" onClick={() => setNovo(true)}><Plus size={13} /> Pacote à mão</button>}
      </div>
      {novo && (
        <div className="pv-form pv-form-linha">
          <input className="input pv-novo-titulo" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder='Nome (ex.: "10 sessões de fisioterapia")' aria-label="Nome do pacote" />
          <input className="input hr-tempo" type="number" min={1} max={1000} value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} aria-label="Sessões" />
          <input className="input" type="date" value={f.validade} onChange={(e) => setF({ ...f, validade: e.target.value })} aria-label="Validade (opcional)" title="Validade (opcional)" />
          <button
            type="button"
            className="btn btn-acao"
            disabled={!f.nome.trim()}
            onClick={async () => {
              try {
                await chamar(`/api/contacts/${clienteId}/pacotes`, { method: 'POST', body: { nome: f.nome, total: Number(f.total), validade: f.validade || null } });
                setNovo(false);
                setF({ nome: '', total: '10', validade: '' });
                await carregar();
              } catch (e) {
                setErro(msg(e, 'Não criou.'));
              }
            }}
          >
            Criar
          </button>
          <button type="button" className="btn" onClick={() => setNovo(false)}>Voltar</button>
        </div>
      )}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {visiveis.length ? (
        <ul className="pac-lista">{visiveis.map((p) => <UmPacote key={p.id} p={p} onMudou={(x) => setLista((l) => (l || []).map((y) => (y.id === x.id ? x : y)))} />)}</ul>
      ) : (
        !novo && <p className="cab-vazio">Nenhum pacote. Itens do catálogo marcados como pacote criam um sozinho quando vendidos.</p>
      )}
    </section>
  );
}

/** No "Quando é vendido" do catálogo: o item é um pacote de N sessões. */
export function PacoteDoItem({ productId }: { productId: string }) {
  const [v, setV] = useState<{ sessoes: string; validade: string } | null>(null);
  const [estado, setEstado] = useState('');
  useEffect(() => {
    chamar<{ sessoes: number | null; validadeDias: number | null }>(`/api/catalog/pacote/${productId}`).then((r) => setV({ sessoes: r.sessoes ? String(r.sessoes) : '', validade: r.validadeDias ? String(r.validadeDias) : '' }), () => setV(null));
  }, [productId]);
  if (!v) return null;
  const salvar = async (n: { sessoes: string; validade: string }) => {
    try {
      await chamar(`/api/catalog/pacote/${productId}`, { method: 'PUT', body: { sessoes: n.sessoes ? Number(n.sessoes) : null, validade_dias: n.validade ? Number(n.validade) : null } });
      setEstado(n.sessoes ? `Pacote de ${n.sessoes} sessão(ões)${n.validade ? `, vale ${n.validade} dia(s)` : ''}.` : 'Não é pacote.');
    } catch (e) {
      setEstado(msg(e, 'Não salvou.'));
    }
  };
  return (
    <div className="qv-linha">
      <span><Package size={12} /> Pacote</span>
      <span className="qv-rec">
        <input className="input qv-dias" type="number" min={0} max={1000} aria-label="Sessões no pacote" value={v.sessoes} placeholder="—" onChange={(e) => setV({ ...v, sessoes: e.target.value })} onBlur={() => salvar(v)} />
        sessões, vale
        <input className="input qv-dias" type="number" min={0} max={3650} aria-label="Validade em dias" value={v.validade} placeholder="—" disabled={!v.sessoes} onChange={(e) => setV({ ...v, validade: e.target.value })} onBlur={() => salvar(v)} />
        dia(s)
        {estado && <small className="ng-nota">{estado}</small>}
      </span>
    </div>
  );
}
