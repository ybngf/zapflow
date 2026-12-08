// Dependência entre processos (R-PRO-22), no painel do processo: o que esta obra espera de outros
// processos (de qualquer cliente) e quem está esperando por ela. A trava é automática.
import React, { useCallback, useEffect, useState } from 'react';
import { Link2, Plus, X } from 'lucide-react';
import { chamar, dataBr } from '../lib/processos';

const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);
type Dep = {
  id: string;
  etapaId: string;
  etapa: string;
  situacao: 'pendente' | 'pronta' | 'caiu' | 'removida';
  alvo?: { id: string; numero: string; titulo: string; cliente: string; status: string } | null;
  alvoEtapa?: { id: string; nome: string; status?: string; prevista?: string | null } | null;
  quem?: { id: string; numero: string; titulo: string; cliente: string } | null;
};
type Deps = { espera: Dep[]; esperamPorEste: Dep[] };
type ProcOpcao = { id: string; numero: string; titulo: string; cliente: string; status: string };

export function DependenciasDoProcesso({ processoId, etapas, aberto, onMudou, abrirProcesso }: { processoId: string; etapas: { id: string; nome: string; status: string }[]; aberto: boolean; onMudou: () => unknown; abrirProcesso?: (id: string) => void }) {
  const [d, setD] = useState<Deps | null>(null);
  const [novo, setNovo] = useState(false);
  const [procs, setProcs] = useState<ProcOpcao[]>([]);
  const [etapasAlvo, setEtapasAlvo] = useState<{ id: string; nome: string }[]>([]);
  const [f, setF] = useState({ etapa: '', alvo: '', alvoEtapa: '' });
  const [removendo, setRemovendo] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => chamar<Deps>(`/api/processos/${processoId}/dependencias`).then(setD, () => setD(null)), [processoId]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  useEffect(() => {
    if (!novo) return;
    chamar<{ processos: ProcOpcao[] }>('/api/processos').then((r) => setProcs(r.processos.filter((x) => x.id !== processoId && x.status !== 'cancelado')), () => setProcs([]));
  }, [novo, processoId]);
  useEffect(() => {
    setEtapasAlvo([]);
    if (!f.alvo) return;
    chamar<{ etapas: { id: string; nome: string; status: string }[] }>(`/api/processos/${f.alvo}`).then((r) => setEtapasAlvo(r.etapas.filter((e) => e.status !== 'pulada')), () => setEtapasAlvo([]));
  }, [f.alvo]);
  if (!d) return null;
  const abertas = etapas.filter((e) => ['nao_iniciada', 'andamento', 'bloqueada'].includes(e.status));
  if (!d.espera.length && !d.esperamPorEste.length && !aberto) return null;
  const mudou = async (x: Deps) => {
    setD(x);
    await onMudou();
  };
  const Link = ({ p }: { p: { id: string; numero: string } }) => (abrirProcesso ? <button type="button" className="cart-link" onClick={() => abrirProcesso(p.id)}>{p.numero}</button> : <strong>{p.numero}</strong>);
  return (
    <section className="pp-bloco dep" aria-label="Dependências">
      <div className="cab-cabeca">
        <h4><Link2 size={15} /> Depende de outros processos</h4>
        {aberto && !novo && abertas.length > 0 && <button type="button" className="btn btn-quieto" onClick={() => setNovo(true)}><Plus size={13} /> Esperar outro processo</button>}
      </div>
      {d.espera.length > 0 && (
        <ul className="hr-lista">
          {d.espera.map((x) => (
            <li key={x.id}>
              <div className="hr-linha">
                <span>"{x.etapa}" espera</span>
                {x.alvo ? <Link p={x.alvo} /> : '—'}
                <span className="hr-o-que">{x.alvoEtapa ? `› ${x.alvoEtapa.nome}` : '(o processo inteiro)'} · {x.alvo?.cliente}{x.alvoEtapa?.prevista && x.situacao === 'pendente' ? ` · previsto ${dataBr(x.alvoEtapa.prevista)}` : ''}</span>
                <span className={`pc-saude mini ${x.situacao === 'pronta' ? 'ok' : 'risco'}`}>{x.situacao === 'pronta' ? 'pronto' : 'esperando'}</span>
                {aberto && removendo !== x.id && <button type="button" className="btn pp-icone" aria-label="Remover dependência" title="Remover dependência" onClick={() => (setRemovendo(x.id), setMotivo(''))}><X size={13} /></button>}
              </div>
              {removendo === x.id && (
                <div className="pv-form pv-form-linha">
                  <input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por que não espera mais? (fica guardado)" autoFocus />
                  <button type="button" className="btn btn-perigo" disabled={!motivo.trim()} onClick={async () => { try { await mudou(await chamar<Deps>(`/api/processos/${processoId}/dependencias/${x.id}/remover`, { method: 'POST', body: { motivo } })); setRemovendo(null); } catch (e) { setErro(msg(e, 'Não removeu.')); } }}>Remover</button>
                  <button type="button" className="btn" onClick={() => setRemovendo(null)}>Voltar</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {d.esperamPorEste.length > 0 && (
        <p className="ng-nota">
          Esperando por este: {d.esperamPorEste.map((x, i) => (
            <React.Fragment key={x.id}>{i > 0 && ' · '}{x.quem ? <Link p={x.quem} /> : '—'} {x.quem?.cliente} ("{x.etapa}"{x.alvoEtapa ? ` espera ${x.alvoEtapa.nome}` : ''})</React.Fragment>
          ))}
        </p>
      )}
      {novo && (
        <div className="pv-form">
          <div className="pv-novo-linha">
            <select className="input" value={f.etapa} onChange={(e) => setF({ ...f, etapa: e.target.value })} aria-label="Etapa que espera">
              <option value="">Qual etapa espera…</option>
              {abertas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
            <select className="input" value={f.alvo} onChange={(e) => setF({ ...f, alvo: e.target.value, alvoEtapa: '' })} aria-label="Processo esperado">
              <option value="">…qual processo</option>
              {procs.map((p) => <option key={p.id} value={p.id}>{p.numero} · {p.titulo} ({p.cliente})</option>)}
            </select>
            <select className="input" value={f.alvoEtapa} onChange={(e) => setF({ ...f, alvoEtapa: e.target.value })} aria-label="Etapa esperada" disabled={!f.alvo}>
              <option value="">O processo inteiro</option>
              {etapasAlvo.map((e) => <option key={e.id} value={e.id}>Só a etapa: {e.nome}</option>)}
            </select>
          </div>
          <p className="ng-nota">A etapa trava sozinha quando chegar a vez dela e o outro processo não estiver pronto, e destrava sozinha depois.</p>
          <div className="pv-form-botoes">
            <button
              type="button"
              className="btn btn-acao"
              disabled={!f.etapa || !f.alvo}
              onClick={async () => {
                setErro('');
                try {
                  await mudou(await chamar<Deps>(`/api/processos/${processoId}/etapas/${f.etapa}/dependencias`, { method: 'POST', body: { depende_processo_id: f.alvo, depende_etapa_id: f.alvoEtapa || null } }));
                  setNovo(false);
                  setF({ etapa: '', alvo: '', alvoEtapa: '' });
                } catch (e) {
                  setErro(msg(e, 'Não criou.'));
                }
              }}
            >
              Criar dependência
            </button>
            <button type="button" className="btn" onClick={() => setNovo(false)}>Voltar</button>
          </div>
        </div>
      )}
      {!d.espera.length && !d.esperamPorEste.length && !novo && <p className="cab-vazio">Nenhuma. Use quando uma etapa precisa que outro processo (de qualquer cliente) fique pronto antes.</p>}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
    </section>
  );
}
