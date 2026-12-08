// Comissões do vendedor (V2): nascem quando o cliente paga a parcela do contrato que a pessoa fechou.
// O gestor (financeiro ou quem gerencia a equipe) define o % de cada um e paga; o vendedor vê as dele.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgePercent, Check, X } from 'lucide-react';
import { chamar, dataBr, reais } from '../lib/processos';

const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);
type Item = { id: string; vendedorId: string; vendedor: string; contrato: { id: string; numero: string | null; titulo: string } | null; cliente: string | null; baseCents: number; pct: number; valorCents: number; status: 'a_pagar' | 'paga' | 'cancelada'; competencia: string; pagoEm: string | null; canceladoMotivo: string };
type Resp = {
  itens: Item[];
  porVendedor: { id: string; nome: string; aPagarCents: number; pagoCents: number; vendidoRecebidoCents: number }[];
  pctPadrao: number;
  gestor: boolean;
  meuPct: { pct: number; proprio: boolean } | null;
  equipe: { id: string; nome: string; pct: number; proprio: boolean; podeMudar?: boolean }[];
};
const STATUS = { a_pagar: 'a pagar', paga: 'paga', cancelada: 'cancelada' } as const;
const mesBr = (m: string) => `${m.slice(5, 7)}/${m.slice(0, 4)}`;
const pctBr = (n: number) => `${String(n).replace('.', ',')}%`;

function PctPessoa({ p, onSalvo }: { p: Resp['equipe'][number]; onSalvo: () => unknown }) {
  const [v, setV] = useState(p.proprio ? String(p.pct).replace('.', ',') : '');
  const [estado, setEstado] = useState('');
  return (
    <tr>
      <td>{p.nome}</td>
      <td>
        <input className="input com-pct" inputMode="decimal" value={v} disabled={p.podeMudar === false} onChange={(e) => setV(e.target.value)} placeholder={`padrão ${pctBr(p.pct)}`} aria-label={`Comissão de ${p.nome}`} />
      </td>
      <td>
        {p.podeMudar === false ? (
          <small className="ng-nota">quem define é quem está acima</small>
        ) : (
        <button
          type="button"
          className="btn btn-quieto"
          onClick={async () => {
            try {
              await chamar(`/api/comissoes/pessoa/${p.id}`, { method: 'PUT', body: { pct: v.trim() === '' ? null : v } });
              setEstado('salvo');
              await onSalvo();
            } catch (e) {
              setEstado(msg(e, 'não salvou'));
            }
          }}
        >
          Salvar
        </button>
        )}
        {estado && <small className="ng-nota"> {estado}</small>}
      </td>
    </tr>
  );
}

export function ComissoesPainel() {
  const [r, setR] = useState<Resp | null>(null);
  const [vendedor, setVendedor] = useState('');
  const [status, setStatus] = useState<'a_pagar' | 'paga' | ''>('a_pagar');
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [cancelando, setCancelando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [verPct, setVerPct] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const carregar = useCallback(async () => {
    try {
      setR(await chamar<Resp>(`/api/comissoes?${new URLSearchParams({ ...(vendedor ? { vendedor } : {}), ...(status ? { status } : {}) })}`));
      setErro('');
    } catch (e) {
      setErro(msg(e, 'Não carregou as comissões.'));
    }
  }, [vendedor, status]);
  useEffect(() => {
    void carregar();
    setMarcados(new Set());
  }, [carregar]);
  const selecionados = useMemo(() => (r?.itens || []).filter((i) => marcados.has(i.id)), [r, marcados]);
  if (!r) return <p className="cab-vazio">{erro || 'Carregando as comissões…'}</p>;
  const umaPessoa = new Set(selecionados.map((i) => i.vendedorId)).size === 1;
  const totalSel = selecionados.reduce((s, i) => s + i.valorCents, 0);
  return (
    <div className="com">
      {!r.gestor && r.meuPct && <p className="ng-nota">Sua comissão: {pctBr(r.meuPct.pct)} sobre o que o cliente paga dos contratos que você fechou.</p>}
      {r.porVendedor.length > 0 && (
        <section className="gst-nums">
          {r.porVendedor.map((v) => (
            <button key={v.id} type="button" className={`gst-num ${vendedor === v.id ? 'on' : ''}`} onClick={() => r.gestor && setVendedor(vendedor === v.id ? '' : v.id)}>
              <strong>{reais(v.aPagarCents)}</strong>
              <span>{r.gestor ? `${v.nome} · a pagar` : 'a receber de comissão'}{v.pagoCents ? ` · já pago ${reais(v.pagoCents)}` : ''}</span>
            </button>
          ))}
        </section>
      )}
      <div className="ctr-filtros">
        <div className="segmentado" role="tablist" aria-label="Situação da comissão">
          {(['a_pagar', 'paga', ''] as const).map((s) => (
            <button key={s || 'todas'} type="button" role="tab" aria-selected={status === s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>
              {s ? STATUS[s] : 'todas'}
            </button>
          ))}
        </div>
        {r.gestor && (
          <div className="pv-form-botoes">
            {vendedor && <button type="button" className="btn btn-quieto" onClick={() => setVendedor('')}>Todos os vendedores</button>}
            <button type="button" className="btn btn-quieto" onClick={() => setVerPct(!verPct)}><BadgePercent size={14} /> {verPct ? 'Fechar percentuais' : 'Percentual de cada um'}</button>
          </div>
        )}
      </div>
      {verPct && r.gestor && (
        <section className="cab-bloco">
          <p className="ng-nota">Padrão da empresa: {pctBr(r.pctPadrao)} (muda em Configurações › Ajustes). Deixe em branco para usar o padrão. Mudar o % vale para as próximas comissões.</p>
          <table className="gst-tabela">
            <thead><tr><th>Pessoa</th><th>Comissão</th><th /></tr></thead>
            <tbody>{r.equipe.map((p) => <PctPessoa key={p.id} p={p} onSalvo={carregar} />)}</tbody>
          </table>
        </section>
      )}
      {r.gestor && selecionados.length > 0 && (
        <div className="com-barra" role="status">
          <span>{selecionados.length} selecionada(s) · {reais(totalSel)}</span>
          {umaPessoa ? (
            <button
              type="button"
              className="btn btn-acao"
              disabled={totalSel < 0}
              onClick={async () => {
                try {
                  const x = await chamar<{ pagas: number; totalCents: number }>('/api/comissoes/pagar', { method: 'POST', body: { ids: [...marcados] } });
                  setAviso(`${x.pagas} comissão(ões) paga(s): ${reais(x.totalCents)}. A despesa foi lançada no Financeiro.`);
                  setMarcados(new Set());
                  await carregar();
                } catch (e) {
                  setErro(msg(e, 'Não pagou.'));
                }
              }}
            >
              <Check size={14} /> Marcar como paga e lançar a despesa
            </button>
          ) : (
            <small className="ng-nota">Pague uma pessoa de cada vez.</small>
          )}
        </div>
      )}
      {aviso && <p className="pv-aviso" role="status">{aviso}</p>}
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {r.itens.length ? (
        <table className="gst-tabela">
          <thead>
            <tr>
              {r.gestor && <th aria-label="Selecionar" />}
              <th>Mês</th>
              {r.gestor && <th>Vendedor</th>}
              <th>Contrato</th>
              <th>Recebido</th>
              <th>%</th>
              <th>Comissão</th>
              <th>Situação</th>
            </tr>
          </thead>
          <tbody>
            {r.itens.map((i) => (
              <React.Fragment key={i.id}>
                <tr className={i.status === 'cancelada' ? 'com-cancelada' : ''}>
                  {r.gestor && (
                    <td>
                      {i.status === 'a_pagar' && (
                        <input type="checkbox" aria-label="Selecionar comissão" checked={marcados.has(i.id)} onChange={(e) => setMarcados((m) => { const n = new Set(m); if (e.target.checked) n.add(i.id); else n.delete(i.id); return n; })} />
                      )}
                    </td>
                  )}
                  <td>{mesBr(i.competencia)}</td>
                  {r.gestor && <td>{i.vendedor}</td>}
                  <td>{i.contrato ? `${i.contrato.numero || ''} ${i.contrato.titulo}`.trim() : '—'}<small className="ctr-sub">{i.cliente}</small></td>
                  <td>{reais(i.baseCents)}</td>
                  <td>{pctBr(i.pct)}</td>
                  <td className={i.valorCents < 0 ? 'gst-alerta' : ''}>{reais(i.valorCents)}{i.valorCents < 0 && <small className="ctr-sub">estorno do cliente</small>}</td>
                  <td>
                    {STATUS[i.status]}
                    {i.pagoEm && <small className="ctr-sub">em {dataBr(i.pagoEm.slice(0, 10))}</small>}
                    {i.canceladoMotivo && <small className="ctr-sub">{i.canceladoMotivo}</small>}
                    {r.gestor && i.status === 'a_pagar' && cancelando !== i.id && (
                      <button type="button" className="btn pp-icone" aria-label="Cancelar comissão" title="Cancelar comissão" onClick={() => (setCancelando(i.id), setMotivo(''))}><X size={12} /></button>
                    )}
                  </td>
                </tr>
                {cancelando === i.id && (
                  <tr>
                    <td colSpan={8}>
                      <div className="pv-form pv-form-linha">
                        <input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Motivo (fica guardado)" autoFocus />
                        <button type="button" className="btn btn-perigo" disabled={!motivo.trim()} onClick={async () => { try { await chamar(`/api/comissoes/${i.id}/cancelar`, { method: 'POST', body: { motivo } }); setCancelando(null); await carregar(); } catch (e) { setErro(msg(e, 'Não cancelou.')); } }}>Cancelar comissão</button>
                        <button type="button" className="btn" onClick={() => setCancelando(null)}>Voltar</button>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="cab-vazio">{status === 'a_pagar' ? 'Nenhuma comissão a pagar.' : 'Nenhuma comissão.'} Elas nascem quando o cliente paga uma parcela de contrato com vendedor e percentual.</p>
      )}
    </div>
  );
}
