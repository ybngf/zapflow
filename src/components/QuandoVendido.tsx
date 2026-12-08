// "O que acontece quando é vendido" (V2, Fase 4): no editor do item do catálogo.
// Liga o item a um modelo de processo, mostra materiais e fornecedores e marca se é recorrente.
// Fica dentro do formulário do produto, então não usa <form>: cada mudança salva na hora.
import React, { useEffect, useState } from 'react';
import { Repeat, Workflow } from 'lucide-react';
import { chamar, reais } from '../lib/processos';
import { PacoteDoItem } from './Pacotes';

type QV = {
  modelo: { id: string; nome: string } | null;
  modelos: { id: string; nome: string }[];
  materiais: { nome: string; quantidade: number; unidade: string }[];
  fornecedores: { nome: string; precoCents: number; prazoDias: number; preferido: boolean }[];
  controlaEstoque: boolean;
  recorrente: boolean;
  recorrenciaDias: number | null;
};

export function QuandoVendido({ productId }: { productId: string }) {
  const [qv, setQv] = useState<QV | null>(null);
  const [erro, setErro] = useState('');
  const [salvo, setSalvo] = useState('');
  const [dias, setDias] = useState('30');
  useEffect(() => {
    chamar<QV>(`/api/catalog/quando-vendido/${productId}`)
      .then((r) => {
        setQv(r);
        setDias(String(r.recorrenciaDias || 30));
      })
      .catch(() => setQv(null));
  }, [productId]);
  if (!qv) return null;
  const salvar = async (body: Record<string, unknown>, msg: string) => {
    setErro('');
    setSalvo('');
    try {
      const r = await chamar<QV>(`/api/catalog/quando-vendido/${productId}`, { method: 'PUT', body });
      setQv(r);
      setSalvo(msg);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  };
  return (
    <fieldset className="qv" aria-label="Quando é vendido">
      <legend><Workflow size={13} /> Quando é vendido</legend>
      <label className="qv-linha">
        <span>Abre o processo</span>
        <select className="input" value={qv.modelo?.id || ''} onChange={(e) => salvar({ modelo_id: e.target.value || null }, e.target.value ? 'Ao vender, o processo abre sozinho com este modelo.' : 'Ao vender, nenhum processo abre.')}>
          <option value="">Nenhum (só a venda)</option>
          {qv.modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
        </select>
      </label>
      <div className="qv-linha">
        <span>Materiais</span>
        <small>{qv.materiais.length ? `${qv.materiais.map((m) => `${String(m.quantidade).replace('.', ',')} ${m.unidade} ${m.nome}`).join(', ')}: reservados do estoque quando o processo abre.` : qv.controlaEstoque ? 'O próprio item sai do estoque.' : 'Nenhum (monte a composição acima para reservar materiais).'}</small>
      </div>
      <div className="qv-linha">
        <span>Fornecedor</span>
        <small>{qv.fornecedores.length ? qv.fornecedores.map((f) => `${f.nome}${f.preferido ? ' (preferido)' : ''}: ${reais(f.precoCents)}, ${f.prazoDias} dia(s)`).join(' · ') : 'Nenhum ligado a este item.'}</small>
      </div>
      <div className="qv-linha">
        <span><Repeat size={12} /> Recorrente</span>
        <span className="qv-rec">
          <label className="pp-check"><input type="checkbox" checked={qv.recorrente} onChange={(e) => salvar({ recorrente: e.target.checked, recorrencia_dias: Number(dias) }, e.target.checked ? `Recorrente a cada ${dias} dia(s).` : 'Não é recorrente.')} /> o cliente compra de novo</label>
          {qv.recorrente && (
            <>
              a cada
              <input className="input qv-dias" type="number" min={1} max={3650} aria-label="Dias" value={dias} onChange={(e) => setDias(e.target.value)} onBlur={() => Number(dias) !== qv.recorrenciaDias && salvar({ recorrente: true, recorrencia_dias: Number(dias) }, `Recorrente a cada ${dias} dia(s).`)} />
              dia(s)
            </>
          )}
        </span>
      </div>
      <PacoteDoItem productId={productId} />
      {erro && <p className="proposal-error" role="alert">{erro}</p>}
      {salvo && <p className="pp-ok" role="status">{salvo}</p>}
    </fieldset>
  );
}
