// A IA dentro da V2 (Fase 6), na tela:
// - ResumoDoProcesso: onde está, o que trava e o próximo passo (só para a equipe).
// - MontarComIA: "descreva sua empresa" → a IA sugere modelos; a pessoa revisa e cria (P10).
import React, { useState } from 'react';
import { Check, Sparkles, Wand2, X } from 'lucide-react';
import { chamar } from '../lib/processos';

const msg = (e: unknown, p: string) => (e instanceof Error ? e.message : p);

export function ResumoDoProcesso({ processoId }: { processoId: string }) {
  const [r, setR] = useState<{ resumo: string; fonte: string; aviso: string | null } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const pedir = async () => {
    setOcupado(true);
    setErro('');
    try {
      setR(await chamar(`/api/processos/${processoId}/resumo-ia`, { method: 'POST' }));
    } catch (e) {
      setErro(msg(e, 'Não foi possível resumir.'));
    } finally {
      setOcupado(false);
    }
  };
  if (!r)
    return (
      <div className="ia-resumo-botao">
        <button type="button" className="btn btn-quieto" disabled={ocupado} onClick={pedir}>
          <Sparkles size={14} /> {ocupado ? 'Resumindo…' : 'Resumo e próximo passo'}
        </button>
        {erro && <span className="proposal-error" role="alert">{erro}</span>}
      </div>
    );
  return (
    <div className="ia-resumo" role="status">
      <div className="ia-resumo-cabeca">
        <strong><Sparkles size={14} /> Resumo {r.fonte === 'ia' ? 'da IA' : 'automático'}</strong>
        <button type="button" className="btn pp-icone" aria-label="Fechar resumo" onClick={() => setR(null)}><X size={14} /></button>
      </div>
      {r.resumo.split('\n').map((l, i) => <p key={i}>{l}</p>)}
      {r.aviso && <small>{r.aviso}</small>}
    </div>
  );
}

type Sugestao = {
  nome: string;
  descricao: string;
  dias_uteis: boolean;
  etapas: { nome: string; duracao_dias: number; entregaveis: { nome: string }[] }[];
  pos_venda: { tipo: string; titulo: string; dias: number; mensagem: string }[];
};

export function MontarComIA({ onCriou, onFechar }: { onCriou: () => unknown; onFechar: () => void }) {
  const [desc, setDesc] = useState('');
  const [sug, setSug] = useState<Sugestao[] | null>(null);
  const [criados, setCriados] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  const pedir = async () => {
    setOcupado(true);
    setErro('');
    setSug(null);
    setCriados({});
    try {
      setSug((await chamar<{ modelos: Sugestao[] }>('/api/construtor/ia-modelos', { method: 'POST', body: { descricao: desc } })).modelos);
    } catch (e) {
      setErro(msg(e, 'A IA não conseguiu montar.'));
    } finally {
      setOcupado(false);
    }
  };
  const criar = async (i: number) => {
    const m = sug![i];
    setOcupado(true);
    setErro('');
    try {
      const novo = await chamar<{ id: string }>('/api/processos/modelos', { method: 'POST', body: { nome: m.nome, descricao: m.descricao, dias_uteis: m.dias_uteis, etapas: m.etapas } });
      if (m.pos_venda.length) await chamar(`/api/processos/modelos/${novo.id}/pos-venda`, { method: 'PUT', body: { itens: m.pos_venda } });
      setCriados((c) => ({ ...c, [i]: novo.id }));
      await onCriou();
    } catch (e) {
      setErro(msg(e, 'Não foi possível criar o modelo.'));
    } finally {
      setOcupado(false);
    }
  };

  return (
    <section className="cab-bloco ia-montar" aria-label="Montar modelos com IA">
      <div className="cab-cabeca">
        <h3><Wand2 size={16} /> Montar modelos com IA</h3>
        <button type="button" className="btn pp-icone" aria-label="Fechar" onClick={onFechar}><X size={14} /></button>
      </div>
      <p className="ng-nota">Conte o que a empresa vende e como o trabalho anda, do fechamento à entrega. A IA sugere; você revisa e cria só o que quiser. Depois dá para editar tudo.</p>
      <textarea className="input" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={2000} placeholder="Ex.: Somos uma marcenaria. Fazemos móveis planejados: visita para medir, projeto 3D com até 2 ajustes, aprovação, produção de 15 dias e montagem. Damos 1 ano de garantia." />
      <div className="pv-form-botoes">
        <button type="button" className="btn btn-acao" disabled={ocupado || desc.trim().length < 15} onClick={pedir}>
          <Sparkles size={14} /> {ocupado && !sug ? 'Montando…' : sug ? 'Montar de novo' : 'Montar'}
        </button>
      </div>
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {sug && (
        <div className="ia-sugestoes">
          {sug.map((m, i) => (
            <article key={i} className="ia-sugestao">
              <div className="cab-cabeca">
                <div>
                  <strong>{m.nome}</strong>
                  {m.descricao && <small> · {m.descricao}</small>}
                </div>
                {criados[i] ? (
                  <span className="pc-saude ok"><Check size={12} /> criado</span>
                ) : (
                  <button type="button" className="btn btn-acao" disabled={ocupado} onClick={() => criar(i)}>Criar este modelo</button>
                )}
              </div>
              <ol className="ia-etapas">
                {m.etapas.map((e, k) => (
                  <li key={k}>
                    <strong>{e.nome}</strong> · {e.duracao_dias} dia(s){m.dias_uteis ? ' úteis' : ''}
                    {e.entregaveis.length > 0 && <small> · entrega: {e.entregaveis.map((x) => x.nome).join(', ')}</small>}
                  </li>
                ))}
              </ol>
              {m.pos_venda.length > 0 && <p className="ng-nota">Pós-venda: {m.pos_venda.map((p) => `${p.titulo} (${p.dias} dias)`).join(' · ')}</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
