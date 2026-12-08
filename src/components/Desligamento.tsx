// Desligar uma pessoa (R14). Abre na linha dela em Pessoas: mostra o que está na mão dela em
// cada unidade (carteira, conversas, processos) e pede para quem vai cada coisa. Só desliga
// quando tudo tem destino; o acesso cai na hora e o histórico fica guardado.
import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, MessageCircle, UsersRound } from 'lucide-react';
import { chamarRede } from '../lib/rede';

type Destino = { id: string; nome: string };
type Tipo = 'carteira' | 'conversas' | 'processos';
type Un = { id: string; nome: string; carteira: number; conversas: number; processos: number; podeMexer: boolean; destinos: Record<Tipo, Destino[]> };
type Resumo = { pessoa: { id: string; nome: string }; unidades: Un[]; total: number };
type Escolhas = Record<string, Partial<Record<Tipo, string>>>;

const TIPOS: { id: Tipo; icone: React.ReactNode; um: string; varios: string }[] = [
  { id: 'carteira', icone: <UsersRound size={14} />, um: 'cliente na carteira', varios: 'clientes na carteira' },
  { id: 'conversas', icone: <MessageCircle size={14} />, um: 'conversa em aberto', varios: 'conversas em aberto' },
  { id: 'processos', icone: <ClipboardList size={14} />, um: 'processo ou etapa', varios: 'processos e etapas' },
];

export function Desligamento({ pessoaId, onFeito, onCancelar }: { pessoaId: string; onFeito: (msg: string) => void; onCancelar: () => void }) {
  const [r, setR] = useState<Resumo | null>(null);
  const [erro, setErro] = useState('');
  const [esc, setEsc] = useState<Escolhas>({});
  const [motivo, setMotivo] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    fetch(`/api/rede/pessoas/${pessoaId}/desligamento`)
      .then(async (x) => {
        const j = await x.json();
        if (!x.ok) throw new Error(j.error || 'Falha ao carregar.');
        setR(j);
      })
      .catch((e) => setErro(e instanceof Error ? e.message : 'Falha ao carregar.'));
  }, [pessoaId]);

  // "Passar tudo para": quem pode receber alguma coisa em alguma unidade.
  const todos = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of r?.unidades || []) for (const t of TIPOS) for (const d of u.destinos[t.id]) m.set(d.id, d.nome);
    return [...m].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [r]);
  const passarTudo = (id: string) => {
    if (!r || !id) return;
    const novo: Escolhas = {};
    for (const u of r.unidades) {
      novo[u.id] = {};
      for (const t of TIPOS) if (u[t.id] && u.destinos[t.id].some((d) => d.id === id)) novo[u.id][t.id] = id;
    }
    setEsc(novo);
  };

  if (!r) return <div className="pg-linha-edicao">{erro ? <p className="proposal-error" role="alert">{erro}</p> : <span className="pg-mudo">Vendo o que está com essa pessoa…</span>}</div>;
  const nome = r.pessoa.nome.split(' ')[0];
  const bloqueada = r.unidades.find((u) => !u.podeMexer);
  const faltando = r.unidades.some((u) => TIPOS.some((t) => u[t.id] && !esc[u.id]?.[t.id]));
  const pronto = !bloqueada && !faltando && motivo.trim().length >= 3;

  const desligar = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!pronto) return;
    setOcupado(true);
    setErro('');
    try {
      const out = await chamarRede<{ feito: { carteira: number; conversas: number; processos: number }[] }>(`/api/rede/pessoas/${pessoaId}/desligar`, 'POST', { destinos: esc, motivo: motivo.trim() });
      const soma = (k: Tipo) => out.feito.reduce((s, f) => s + f[k], 0);
      const partes = [soma('carteira') && `${soma('carteira')} cliente(s)`, soma('conversas') && `${soma('conversas')} conversa(s)`, soma('processos') && `${soma('processos')} processo(s)/etapa(s)`].filter(Boolean);
      onFeito(`${r.pessoa.nome} foi desligada${partes.length ? `. Passou: ${partes.join(', ')}` : ''}. O histórico fica guardado.`);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu para desligar.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <form className="pg-linha-edicao dsl" onSubmit={desligar}>
      <div className="dsl-cab">
        <strong>Desligar {r.pessoa.nome}</strong>
        <small>{r.total ? `Antes de o acesso cair, o que está com ${nome} precisa ir para alguém.` : `Nada está na mão de ${nome}. O acesso cai na hora e o histórico fica guardado.`}</small>
      </div>

      {r.unidades.length > 0 && (
        <>
          {todos.length > 1 && (
            <label className="dsl-tudo">
              <span>Passar tudo para</span>
              <select className="input" defaultValue="" onChange={(e) => passarTudo(e.target.value)}>
                <option value="">escolher por item…</option>
                {todos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nome}
                  </option>
                ))}
              </select>
            </label>
          )}
          {r.unidades.map((u) => (
            <section key={u.id} className="dsl-un">
              <h4>{u.nome}</h4>
              {!u.podeMexer ? (
                <p className="dsl-aviso">Você não gerencia esta unidade. Só o dono pode passar o que está aqui.</p>
              ) : (
                TIPOS.filter((t) => u[t.id]).map((t) => (
                  <label key={t.id} className="dsl-item">
                    <span className="dsl-qtd">
                      {t.icone}
                      <b className="num">{u[t.id]}</b> {u[t.id] === 1 ? t.um : t.varios}
                    </span>
                    <select
                      className="input"
                      aria-label={`Para quem vão ${t.varios} em ${u.nome}`}
                      value={esc[u.id]?.[t.id] || ''}
                      onChange={(e) => setEsc({ ...esc, [u.id]: { ...esc[u.id], [t.id]: e.target.value } })}
                    >
                      <option value="">para quem?</option>
                      {t.id === 'conversas' && <option value="fila">Voltar para a fila</option>}
                      {u.destinos[t.id].map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.nome}
                        </option>
                      ))}
                    </select>
                  </label>
                ))
              )}
            </section>
          ))}
        </>
      )}

      <label className="dsl-motivo">
        <span>Motivo</span>
        <input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: pediu demissão" maxLength={500} />
      </label>
      {erro && (
        <p className="proposal-error" role="alert">
          {erro}
        </p>
      )}
      <div className="pg-form-acoes">
        <button className="pg-btn" type="button" onClick={onCancelar}>
          Cancelar
        </button>
        <button className="pg-btn is-perigo" type="submit" disabled={!pronto || ocupado} title={bloqueada ? 'Há coisas numa unidade que você não gerencia' : faltando ? 'Escolha para quem vai cada coisa' : motivo.trim().length < 3 ? 'Diga o motivo' : undefined}>
          Desligar e tirar o acesso
        </button>
      </div>
    </form>
  );
}
