// Itens, escopo e condições da proposta (V2, Fase 0) e o aceite que gera o contrato.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, FileCheck2, GitBranch, Package, Plus, Save, Trash2, X } from 'lucide-react';
import type { ProductItem } from '../types';

type Item = {
  id?: string;
  _k: string;
  product_id: string | null;
  nome: string;
  descricao: string;
  quantidade: number;
  preco_unit_cents: number;
  desconto_cents: number;
  total_cents?: number;
};

type Detalhe = {
  id: string;
  status: string;
  title: string;
  itens: Item[];
  total_cents: number;
  escopo_incluido: string;
  escopo_excluido: string;
  limite_ajustes: number | null;
  validade: string;
  cond_parcelas: number;
  cond_periodicidade: string;
  cond_dia_vencimento: number | null;
  prazo_entrega: string;
  vencida: boolean;
  aceite: { canal: string; quem: string; registradoPor: string; em: string } | null;
  contrato: { id: string; numero: string; title: string; status: string } | null;
};

type Contrato = {
  id: string;
  numero: string;
  total_cents: number;
  recebido_cents: number;
  parcelas: { id: string; title: string; status: string; amount_cents: number; paid_cents: number; due_date: string }[];
  escopos: { versao: number; incluido: string; excluido: string; limite_ajustes: number | null; prazo_comprometido: string }[];
  rastro: { veioDe: { tipo: string; tipoNome: string; rotulo: string; relacao: string }[]; gerou: { tipo: string; tipoNome: string; rotulo: string }[] };
};

const chave = () => Math.random().toString(36).slice(2, 10);
const reais = (c: number) => (Number(c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const paraCentavos = (txt: string) => {
  const limpo = String(txt || '').replace(/[^\d,.-]/g, '');
  const n = Number(limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const comoTexto = (c: number) => (Number(c || 0) / 100).toFixed(2).replace('.', ',');
const dataBr = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');

const CANAIS: { id: string; nome: string }[] = [
  { id: 'presencial', nome: 'Presencial' },
  { id: 'whatsapp', nome: 'WhatsApp' },
  { id: 'telefone', nome: 'Telefone' },
  { id: 'email', nome: 'E-mail' },
];
const PERIODOS: { id: string; nome: string }[] = [
  { id: 'once', nome: 'Venda única' },
  { id: 'monthly', nome: 'Mensal' },
  { id: 'quarterly', nome: 'Trimestral' },
  { id: 'yearly', nome: 'Anual' },
];
const STATUS_PARCELA: Record<string, string> = { pending: 'A receber', overdue: 'Vencida', partial: 'Parcial', paid: 'Paga', planned: 'Prevista' };

async function chamar<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || 'Não foi possível concluir.');
  return out as T;
}

export function PropostaNegocio({
  propostaId,
  status,
  products,
  aceiteAberto,
  abrirAceite,
  fecharAceite,
  onMudou,
}: {
  propostaId: string;
  status: string;
  products: ProductItem[];
  aceiteAberto: boolean;
  abrirAceite: () => void;
  fecharAceite: () => void;
  onMudou: () => Promise<void>;
}) {
  const [det, setDet] = useState<Detalhe | null>(null);
  const [itens, setItens] = useState<Item[]>([]);
  const [cond, setCond] = useState({ escopo_incluido: '', escopo_excluido: '', limite_ajustes: '', validade: '', cond_parcelas: '1', cond_periodicidade: 'once', cond_dia_vencimento: '', prazo_entrega: '' });
  const [sujo, setSujo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [contrato, setContrato] = useState<Contrato | null>(null);
  const [aceite, setAceite] = useState({ canal: status === 'sent' ? 'whatsapp' : 'presencial', quem: '', observacao: '' });
  const editavel = status === 'draft';

  const carregar = useCallback(async () => {
    try {
      const d = await chamar<Detalhe>(`/api/proposals/${propostaId}/detalhe`);
      setDet(d);
      setItens(d.itens.map((i) => ({ ...i, _k: i.id || chave(), product_id: i.product_id || null })));
      setCond({
        escopo_incluido: d.escopo_incluido || '',
        escopo_excluido: d.escopo_excluido || '',
        limite_ajustes: d.limite_ajustes === null || d.limite_ajustes === undefined ? '' : String(d.limite_ajustes),
        validade: d.validade || '',
        cond_parcelas: String(d.cond_parcelas || 1),
        cond_periodicidade: d.cond_periodicidade || 'once',
        cond_dia_vencimento: d.cond_dia_vencimento ? String(d.cond_dia_vencimento) : '',
        prazo_entrega: d.prazo_entrega || '',
      });
      setSujo(false);
      if (d.contrato) setContrato(await chamar<Contrato>(`/api/contratos/${d.contrato.id}`).catch(() => null));
      else setContrato(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao carregar.');
    }
  }, [propostaId]);

  useEffect(() => {
    void carregar();
  }, [carregar, status]);

  const total = useMemo(() => itens.reduce((s, i) => s + Math.max(0, Math.round(i.preco_unit_cents * i.quantidade) - i.desconto_cents), 0), [itens]);
  const mudarItem = (n: number, patch: Partial<Item>) => {
    setItens((lista) => lista.map((i, k) => (k === n ? { ...i, ...patch } : i)));
    setSujo(true);
  };
  const mudarCond = (patch: Partial<typeof cond>) => {
    setCond((c) => ({ ...c, ...patch }));
    setSujo(true);
  };
  const addCatalogo = (productId: string) => {
    const p = products.find((x) => x.id === productId);
    if (!p) return;
    setItens((l) => [...l, { _k: chave(), product_id: p.id, nome: p.name, descricao: '', quantidade: 1, preco_unit_cents: Math.round(Number(p.price || 0) * 100), desconto_cents: 0 }]);
    setSujo(true);
  };
  const addAvulso = () => {
    setItens((l) => [...l, { _k: chave(), product_id: null, nome: '', descricao: '', quantidade: 1, preco_unit_cents: 0, desconto_cents: 0 }]);
    setSujo(true);
  };

  const salvar = async () => {
    setOcupado(true);
    setErro('');
    setOk('');
    try {
      await chamar(`/api/proposals/${propostaId}/itens`, {
        method: 'PUT',
        body: JSON.stringify({ itens: itens.map(({ product_id, nome, descricao, quantidade, preco_unit_cents, desconto_cents }) => ({ product_id, nome, descricao, quantidade, preco_unit_cents, desconto_cents })) }),
      });
      await chamar(`/api/proposals/${propostaId}/condicoes`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...cond,
          limite_ajustes: cond.limite_ajustes === '' ? null : Number(cond.limite_ajustes),
          cond_parcelas: Number(cond.cond_parcelas || 1),
          cond_dia_vencimento: cond.cond_dia_vencimento === '' ? null : Number(cond.cond_dia_vencimento),
        }),
      });
      await carregar();
      await onMudou();
      setOk('Salvo.');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao salvar.');
    } finally {
      setOcupado(false);
    }
  };

  const aceitar = async () => {
    setOcupado(true);
    setErro('');
    try {
      if (sujo && editavel) await salvar();
      await chamar(`/api/proposals/${propostaId}/aceitar`, { method: 'POST', body: JSON.stringify(aceite) });
      fecharAceite();
      setOk('');
      await onMudou();
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao registrar o aceite.');
    } finally {
      setOcupado(false);
    }
  };

  if (!det) return erro ? <p className="proposal-error" role="alert">{erro}</p> : null;

  return (
    <section className="pn" aria-label="Itens, escopo e condições">
      {contrato && det.contrato && (
        <div className="pn-contrato">
          <div className="pn-contrato-topo">
            <span className="pn-contrato-icone"><FileCheck2 size={18} /></span>
            <div>
              <strong>Contrato {contrato.numero} gerado</strong>
              <small>
                Aceito {det.aceite?.quem ? `por ${det.aceite.quem} ` : ''}({CANAIS.find((c) => c.id === det.aceite?.canal)?.nome || det.aceite?.canal || 'manual'})
                {det.aceite?.em ? ` em ${new Date(det.aceite.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                {det.aceite?.registradoPor ? ` · registrado por ${det.aceite.registradoPor}` : ''}
              </small>
            </div>
            <span className="pn-contrato-total">{reais(contrato.total_cents)}<small>{reais(contrato.recebido_cents)} recebido</small></span>
          </div>
          <ol className="pn-parcelas">
            {contrato.parcelas.map((p) => (
              <li key={p.id} className={`pn-parcela ${p.status}`}>
                <span>{dataBr(p.due_date)}</span>
                <strong>{reais(p.amount_cents)}</strong>
                <em>{STATUS_PARCELA[p.status] || p.status}</em>
              </li>
            ))}
          </ol>
          {contrato.escopos[0]?.prazo_comprometido && <p className="pn-prazo">Prazo prometido ao cliente: <strong>{dataBr(contrato.escopos[0].prazo_comprometido)}</strong></p>}
          <p className="pn-rastro">
            <GitBranch size={13} />
            {contrato.rastro.veioDe.filter((r) => r.tipo === 'proposta').map((r) => <span key={r.rotulo}>Proposta “{r.rotulo}”</span>)}
            <span>→ {contrato.numero}</span>
            <span>→ {contrato.rastro.gerou.filter((g) => g.tipo === 'parcela').length} parcela(s) no Financeiro</span>
            {contrato.rastro.veioDe.some((r) => r.tipo === 'produto') && (
              <span className="pn-rastro-cat">Do catálogo: {contrato.rastro.veioDe.filter((r) => r.tipo === 'produto').map((r) => r.rotulo).join(', ')}</span>
            )}
          </p>
        </div>
      )}

      <div className="pn-cabeca">
        <h3><Package size={16} /> Itens</h3>
        <strong className="mono">{reais(editavel ? total : det.total_cents)}</strong>
      </div>

      {itens.length === 0 && !editavel && <p className="pn-vazio">Sem itens: o contrato usa o título e o valor da proposta.</p>}
      {itens.length > 0 && (
        <div className="pn-tabela" role="table">
          <div className="pn-linha pn-linha-titulo" role="row">
            <span>Item</span><span>Qtd.</span><span>Preço</span><span>Desconto</span><span>Total</span><span />
          </div>
          {itens.map((i, n) => (
            <div className="pn-linha" role="row" key={i._k}>
              <span className="pn-item">
                {editavel ? (
                  <>
                    <input className="input" value={i.nome} placeholder="Nome do item" aria-label="Nome do item" onChange={(e) => mudarItem(n, { nome: e.target.value })} />
                    <input value={i.descricao} placeholder="Descrição (opcional)" aria-label="Descrição" className="pn-desc" onChange={(e) => mudarItem(n, { descricao: e.target.value })} />
                  </>
                ) : (
                  <>
                    <strong>{i.nome}</strong>
                    {i.descricao && <small>{i.descricao}</small>}
                  </>
                )}
                {i.product_id && <em className="pn-tag">catálogo</em>}
              </span>
              <span>{editavel ? <input className="input" type="number" min={0.01} step="any" aria-label="Quantidade" value={i.quantidade} onChange={(e) => mudarItem(n, { quantidade: Number(e.target.value) })} /> : i.quantidade}</span>
              <span>{editavel ? <input className="input" inputMode="decimal" aria-label="Preço unitário" defaultValue={comoTexto(i.preco_unit_cents)} onBlur={(e) => mudarItem(n, { preco_unit_cents: paraCentavos(e.target.value) })} /> : reais(i.preco_unit_cents)}</span>
              <span>{editavel ? <input className="input" inputMode="decimal" aria-label="Desconto" defaultValue={comoTexto(i.desconto_cents)} onBlur={(e) => mudarItem(n, { desconto_cents: paraCentavos(e.target.value) })} /> : i.desconto_cents ? reais(i.desconto_cents) : '—'}</span>
              <span className="mono">{reais(Math.max(0, Math.round(i.preco_unit_cents * i.quantidade) - i.desconto_cents))}</span>
              <span>
                {editavel && (
                  <button type="button" className="btn pn-icone" aria-label="Tirar item" onClick={() => { setItens((l) => l.filter((_, k) => k !== n)); setSujo(true); }}>
                    <Trash2 size={14} />
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {editavel && (
        <div className="pn-add">
          <select className="input" value="" aria-label="Adicionar item do catálogo" onChange={(e) => addCatalogo(e.target.value)}>
            <option value="">+ Item do catálogo…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {Number(p.price || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</option>
            ))}
          </select>
          <button type="button" className="btn" onClick={addAvulso}><Plus size={14} /> Item avulso</button>
        </div>
      )}

      <div className="pn-grade">
        <label className="pn-campo pn-largo">
          <span>O que está incluído</span>
          <textarea className="input" rows={3} disabled={!editavel} value={cond.escopo_incluido} onChange={(e) => mudarCond({ escopo_incluido: e.target.value })} placeholder="Ex.: logo, manual da marca, site com até 5 páginas" />
        </label>
        <label className="pn-campo pn-largo">
          <span>O que não está incluído</span>
          <textarea className="input" rows={2} disabled={!editavel} value={cond.escopo_excluido} onChange={(e) => mudarCond({ escopo_excluido: e.target.value })} placeholder="Ex.: fotos, textos, impressão" />
        </label>
        <label className="pn-campo">
          <span>Rodadas de ajuste</span>
          <input className="input" type="number" min={0} max={100} disabled={!editavel} value={cond.limite_ajustes} onChange={(e) => mudarCond({ limite_ajustes: e.target.value })} placeholder="Sem limite" />
        </label>
        <label className="pn-campo">
          <span>Prazo prometido</span>
          <input className="input" type="date" disabled={!editavel} value={cond.prazo_entrega} onChange={(e) => mudarCond({ prazo_entrega: e.target.value })} />
        </label>
        <label className="pn-campo">
          <span>Pagamento</span>
          <select className="input" disabled={!editavel} value={cond.cond_periodicidade} onChange={(e) => mudarCond({ cond_periodicidade: e.target.value })}>
            {PERIODOS.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </label>
        <label className="pn-campo">
          <span>{cond.cond_periodicidade === 'once' ? 'Parcelas' : 'Quantos períodos'}</span>
          <input className="input" type="number" min={1} max={60} disabled={!editavel} value={cond.cond_parcelas} onChange={(e) => mudarCond({ cond_parcelas: e.target.value })} />
        </label>
        <label className="pn-campo">
          <span>Dia do vencimento</span>
          <input className="input" type="number" min={1} max={28} disabled={!editavel} value={cond.cond_dia_vencimento} onChange={(e) => mudarCond({ cond_dia_vencimento: e.target.value })} placeholder="Padrão" />
        </label>
        <label className="pn-campo">
          <span>Validade da proposta</span>
          <input className="input" type="date" disabled={!editavel} value={cond.validade} onChange={(e) => mudarCond({ validade: e.target.value })} />
          {!cond.validade && editavel && <small>Vazio: conta a partir do envio.</small>}
          {det.vencida && <small className="pn-alerta">Vencida: renove antes de aceitar.</small>}
        </label>
      </div>

      {(erro || ok) && <p className={erro ? 'proposal-error' : 'pn-ok'} role={erro ? 'alert' : 'status'}>{erro || ok}</p>}

      <div className="pn-acoes">
        {editavel && (
          <button type="button" className="btn" disabled={ocupado || !sujo} onClick={salvar}>
            <Save size={14} /> {sujo ? 'Salvar itens e condições' : 'Tudo salvo'}
          </button>
        )}
        {editavel && (
          <button type="button" className="btn btn-acao" disabled={ocupado} onClick={abrirAceite}>
            <Check size={14} /> Cliente aceitou
          </button>
        )}
      </div>

      {aceiteAberto && (
        <div className="pn-modal-fundo" role="presentation" onClick={fecharAceite}>
          <div className="pn-modal" role="dialog" aria-modal="true" aria-labelledby="pn-aceite-titulo" onClick={(e) => e.stopPropagation()}>
            <div className="pn-modal-topo">
              <h3 id="pn-aceite-titulo">Registrar o aceite</h3>
              <button type="button" className="btn pn-icone" aria-label="Fechar" onClick={fecharAceite}><X size={16} /></button>
            </div>
            <p className="pn-modal-texto">
              Vai criar o contrato com a fotografia dos itens, o escopo e {cond.cond_parcelas || 1} parcela(s) no Financeiro. O cliente vai para <strong>Fechado</strong> no funil.
            </p>
            <label className="pn-campo">
              <span>Como o cliente aceitou</span>
              <select className="input" value={aceite.canal} onChange={(e) => setAceite((a) => ({ ...a, canal: e.target.value }))}>
                {CANAIS.filter((c) => status === 'sent' || c.id !== 'whatsapp').map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </label>
            <label className="pn-campo">
              <span>Quem aceitou</span>
              <input className="input" value={aceite.quem} onChange={(e) => setAceite((a) => ({ ...a, quem: e.target.value }))} placeholder="Ex.: Carla, sócia" />
            </label>
            <label className="pn-campo">
              <span>Observação (opcional)</span>
              <input className="input" value={aceite.observacao} onChange={(e) => setAceite((a) => ({ ...a, observacao: e.target.value }))} />
            </label>
            {erro && <p className="proposal-error" role="alert">{erro}</p>}
            <div className="pn-acoes">
              <button type="button" className="btn" onClick={fecharAceite}>Cancelar</button>
              <button type="button" className="btn btn-acao" disabled={ocupado} onClick={aceitar}>
                <FileCheck2 size={14} /> Aceitar e gerar contrato <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
