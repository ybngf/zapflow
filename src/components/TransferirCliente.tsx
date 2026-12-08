// Transferir a demanda do cliente para outra unidade (a mais perto aparece primeiro).
import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, Check, MapPin, Store, X } from 'lucide-react';
import { chamar } from '../lib/processos';

type Opcoes = {
  permitido: boolean;
  copiaConversa: boolean;
  jaTransferido: { unidade: string; em: string; motivo: string } | null;
  cliente: { nome: string; cidade: string | null; uf: string | null; precisao: string | null };
  origem: { nome: string; distanciaKm: number | null };
  maisPerto: string | null;
  unidades: { id: string; nome: string; empresa: string; mesmaEmpresa: boolean; cidade: string; uf: string; distanciaKm: number | null; dentroDoRaio: boolean }[];
  pendencias: { processosAbertos: number; contratosAtivos: number };
};

const iniciais = (nome: string) =>
  nome
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

export function TransferirCliente({ clienteId, onFechar, onFeito }: { clienteId: string; onFechar: () => void; onFeito: (msg: string) => void }) {
  const [op, setOp] = useState<Opcoes | null>(null);
  const [destino, setDestino] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  // A cena: o cartão do cliente viaja da unidade de origem até a de destino.
  const [cena, setCena] = useState<null | { destino: string; chegou: boolean }>(null);

  useEffect(() => {
    chamar<Opcoes>(`/api/contacts/${clienteId}/transferir`)
      .then((r) => {
        setOp(r);
        setDestino(r.maisPerto || r.unidades.find((u) => u.mesmaEmpresa)?.id || '');
      })
      .catch((e) => setErro(e instanceof Error ? e.message : 'Falha ao carregar.'));
  }, [clienteId]);

  const de = (u: Opcoes['unidades'][number]) => [u.cidade && `${u.cidade}${u.uf ? `/${u.uf}` : ''}`, u.distanciaKm !== null && `≈ ${u.distanciaKm} km do cliente`, !u.mesmaEmpresa && `outra empresa: ${u.empresa}`].filter(Boolean).join(' · ');

  return (
    <div className="pn-modal-fundo" role="presentation" onClick={() => !cena && onFechar()}>
      <form
        className="pn-modal trf"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trf-titulo"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault();
          setOcupado(true);
          setErro('');
          const semMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          const nomeDestino = op?.unidades.find((u) => u.id === destino)?.nome || '';
          setCena({ destino: nomeDestino, chegou: false });
          const espera = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
          try {
            const [r] = await Promise.all([
              chamar<{ destino: { nome: string }; juntou: boolean }>(`/api/contacts/${clienteId}/transferir`, { method: 'POST', body: { unidade_id: destino, motivo } }),
              espera(semMovimento ? 0 : 1250),
            ]);
            setCena({ destino: r.destino.nome, chegou: true });
            await espera(semMovimento ? 400 : 850);
            onFeito(r.juntou ? `A unidade ${r.destino.nome} já tinha este cliente: o histórico foi juntado lá.` : `Cliente transferido para ${r.destino.nome}.`);
          } catch (err) {
            setCena(null);
            setErro(err instanceof Error ? err.message : 'Não foi possível transferir.');
          } finally {
            setOcupado(false);
          }
        }}
      >
        <div className="pn-modal-topo">
          <h3 id="trf-titulo">Transferir para outra unidade</h3>
          <button type="button" className="btn pn-icone" aria-label="Fechar" onClick={onFechar}><X size={16} /></button>
        </div>
        {cena && op ? (
          <div className={`trf-cena${cena.chegou ? ' chegou' : ''}`} role="status" aria-live="polite">
            <div className="trf-palco" aria-hidden>
              <span className="trf-ponto origem"><Store size={18} /></span>
              <span className="trf-trilha">
                <i className="trf-linha" />
                <span className="trf-pista">
                  <span className="trf-viajante">{iniciais(op.cliente.nome)}</span>
                </span>
              </span>
              <span className="trf-ponto destino">{cena.chegou ? <Check size={20} strokeWidth={3} /> : <Store size={18} />}</span>
            </div>
            <div className="trf-rotulos" aria-hidden>
              <small>{op.origem.nome}</small>
              <small>{cena.destino}</small>
            </div>
            <p className="trf-status">{cena.chegou ? `${op.cliente.nome} chegou em ${cena.destino}.` : `Levando dados, notas${op.copiaConversa ? ' e conversa' : ''}…`}</p>
          </div>
        ) : !op ? (
          <p className="pn-modal-texto">{erro || 'Carregando…'}</p>
        ) : op.jaTransferido ? (
          <p className="pn-modal-texto">Este cliente já foi transferido para <strong>{op.jaTransferido.unidade}</strong>. Motivo: {op.jaTransferido.motivo}</p>
        ) : !op.permitido ? (
          <p className="pn-modal-texto">Esta unidade não transfere clientes. Quem decide é o ajuste “transferência” em Configurações › Regras de trabalho.</p>
        ) : !op.unidades.length ? (
          <p className="pn-modal-texto">Não há outra unidade ativa para receber o cliente.</p>
        ) : (
          <>
            <p className="pn-modal-texto">
              <MapPin size={13} /> {op.cliente.nome}
              {op.cliente.cidade ? ` está em ${op.cliente.cidade}${op.cliente.uf ? `/${op.cliente.uf}` : ''}` : op.cliente.uf ? ` está em ${op.cliente.uf}` : ': sem endereço, a distância não aparece'}
              {op.origem.distanciaKm !== null ? `, ≈ ${op.origem.distanciaKm} km daqui (${op.origem.nome}).` : '.'}
            </p>
            <div className="trf-lista" role="radiogroup" aria-label="Unidade de destino">
              {op.unidades.map((u) => (
                <label key={u.id} className={`trf-opcao${destino === u.id ? ' ativo' : ''}`}>
                  <input type="radio" name="destino" value={u.id} checked={destino === u.id} onChange={() => setDestino(u.id)} />
                  <span>
                    <strong>{u.nome}{u.id === op.maisPerto && <em className="pp-flag ok">mais perto</em>}</strong>
                    <small>{de(u) || 'sem endereço cadastrado'}</small>
                  </span>
                </label>
              ))}
            </div>
            <label className="pn-campo">
              <span>Motivo</span>
              <textarea className="input" rows={2} required value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: mora perto da outra unidade" />
            </label>
            <p className="trf-nota">
              Vão juntos: dados, notas internas{op.copiaConversa ? ' e a conversa' : ''}. Aqui o cliente fica marcado como transferido, com o histórico.
              {(op.pendencias.processosAbertos > 0 || op.pendencias.contratosAtivos > 0) && (
                <> Os {op.pendencias.contratosAtivos} contrato(s) e {op.pendencias.processosAbertos} processo(s) abertos continuam nesta unidade.</>
              )}
            </p>
          </>
        )}
        {erro && op && <p className="proposal-error" role="alert">{erro}</p>}
        <div className="pn-acoes" hidden={Boolean(cena)}>
          <button type="button" className="btn" onClick={onFechar}>Voltar</button>
          {op?.permitido && !op.jaTransferido && op.unidades.length > 0 && (
            <button type="submit" className="btn btn-acao" disabled={ocupado || !destino || !motivo.trim()}><ArrowRightLeft size={14} /> Transferir</button>
          )}
        </div>
      </form>
    </div>
  );
}
