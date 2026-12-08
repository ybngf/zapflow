// Desenho das automações do Construtor (V2): cada "quando" à esquerda, as regras no meio e o que
// cada uma faz à direita. Quando uma ação "abrir processo" dispara outra regra ("um processo
// começou" naquele modelo), a seta liga as duas: dá para ver a corrente inteira.
// Arrastar os blocos só muda o desenho; clicar numa regra abre a edição.
import React, { useMemo } from 'react';
import { ReactFlow, Background, Controls, MarkerType, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

type Gatilho = { tipo: string; modelo_id?: string; etapa?: string; dias?: number };
type Acao = { tipo: string; para?: string; texto?: string; etapa?: string; modelo_id?: string };
type Regra = { id: string; nome: string; ativa: boolean; gatilho: Gatilho; acoes: Acao[]; execucoes: number };

const COR = {
  gatilho: { borda: 'var(--tinta-1)', fundo: 'var(--pastel-menta-soft)' },
  regra: { borda: '#3b82f6', fundo: 'var(--pastel-azul-soft)' },
  desligada: { borda: 'var(--linha)', fundo: 'var(--rebaixo)' },
  acao: { borda: '#f97316', fundo: 'var(--pastel-coral-soft)' },
};
const caixa = (c: { borda: string; fundo: string }, largura = 230) => ({
  background: c.fundo,
  color: 'var(--tinta-1)',
  border: `1.5px solid ${c.borda}`,
  borderRadius: 14,
  padding: '10px 12px',
  fontSize: 12.5,
  fontWeight: 600,
  width: largura,
  fontFamily: 'var(--fonte-texto)',
  textAlign: 'left' as const,
});

export function RegrasCanvas({
  regras,
  nomeGatilho,
  nomeAcao,
  nomeModelo,
  onAbrir,
  escuro,
}: {
  regras: Regra[];
  nomeGatilho: (g: Gatilho) => string;
  nomeAcao: (a: Acao) => string;
  nomeModelo: (id?: string) => string;
  onAbrir: (id: string) => void;
  escuro: boolean;
}) {
  const { nodes, edges } = useMemo(() => {
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    // Um bloco de "quando" por gatilho igual (mesmo tipo, modelo e etapa).
    const chaveG = (g: Gatilho) => `${g.tipo}|${g.modelo_id || ''}|${g.etapa || ''}|${g.dias ?? ''}`;
    const gatilhos = new Map<string, { id: string; y: number }>();
    let y = 0;
    const ALT = 92;
    regras.forEach((r) => {
      const k = chaveG(r.gatilho);
      if (!gatilhos.has(k)) {
        const id = `g:${k}`;
        gatilhos.set(k, { id, y });
        nodes.push({ id, position: { x: 0, y }, data: { label: `Quando ${nomeGatilho(r.gatilho)}` }, style: caixa(COR.gatilho), sourcePosition: 'right' as never, targetPosition: 'left' as never, type: 'default' });
      }
      const g = gatilhos.get(k)!;
      const rid = `r:${r.id}`;
      const linhas = Math.max(1, r.acoes.length);
      nodes.push({
        id: rid,
        position: { x: 300, y },
        data: { label: `${r.nome}${r.ativa ? '' : ' (desligada)'}${r.execucoes ? ` · rodou ${r.execucoes}x` : ''}`, regraId: r.id },
        style: { ...caixa(r.ativa ? COR.regra : COR.desligada), cursor: 'pointer' },
        sourcePosition: 'right' as never,
        targetPosition: 'left' as never,
      });
      edges.push({ id: `e:${g.id}:${rid}`, source: g.id, target: rid, animated: r.ativa, style: { stroke: r.ativa ? 'var(--tinta-2)' : 'var(--linha)' } });
      r.acoes.forEach((a, i) => {
        const aid = `a:${r.id}:${i}`;
        nodes.push({ id: aid, position: { x: 600, y: y + i * 64 }, data: { label: nomeAcao(a) }, style: caixa(COR.acao, 250), targetPosition: 'left' as never, sourcePosition: 'right' as never });
        edges.push({ id: `e:${rid}:${aid}`, source: rid, target: aid, markerEnd: { type: MarkerType.ArrowClosed } });
      });
      y += Math.max(ALT, linhas * 64 + 28);
    });
    // Corrente: "abrir processo do modelo X" → regras com "um processo começou" em X (ou em qualquer modelo).
    regras.forEach((r) =>
      r.acoes.forEach((a, i) => {
        if (a.tipo !== 'processo') return;
        for (const [k, g] of gatilhos) {
          const [tipo, modelo] = k.split('|');
          if (tipo === 'processo.criado' && (!modelo || modelo === a.modelo_id))
            edges.push({ id: `c:${r.id}:${i}:${g.id}`, source: `a:${r.id}:${i}`, target: g.id, type: 'smoothstep', label: `dispara (${nomeModelo(a.modelo_id)})`, style: { stroke: '#8b5cf6', strokeDasharray: '6 4' }, markerEnd: { type: MarkerType.ArrowClosed, color: '#8b5cf6' } });
        }
      })
    );
    return { nodes, edges };
  }, [regras, nomeGatilho, nomeAcao, nomeModelo]);

  return (
    <div className="rgc" style={{ height: Math.min(720, Math.max(320, nodes.length * 34 + 120)) }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        colorMode={escuro ? 'dark' : 'light'}
        nodesConnectable={false}
        elementsSelectable
        onNodeClick={(_, n) => {
          const id = (n.data as { regraId?: string }).regraId;
          if (id) onAbrir(id);
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
      <p className="ng-nota rgc-legenda">Verde: quando acontece · azul: a automação (clique para editar) · laranja: o que ela faz · roxo tracejado: uma automação que dispara outra.</p>
    </div>
  );
}
