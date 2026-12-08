// Configurações › Esta unidade (R5): o gestor da unidade cuida do endereço, da área atendida e da
// meta do mês. O nome só o dono muda. Quem não gerencia a equipe vê, sem poder mudar (e sem a meta).
import { useEffect, useState } from 'react';
import { CalendarClock, MapPin, MessageSquare, Plug, Scale, Target } from 'lucide-react';
import { chamar } from '../lib/processos';
import { buscarCep, digitosDoCep, mascaraCep } from '../lib/cep';

type Unidade = { id: string; nome: string; cep: string; endereco: string; cidade: string; uf: string; raioKm: number; metaMes: number | null; principal: boolean };
type Resposta = { unidade: Unidade; empresa: string; podeEditar: boolean; podeRenomear: boolean };
type Form = { nome: string; cep: string; endereco: string; cidade: string; uf: string; raioKm: string; metaMes: string };

const paraForm = (u: Unidade): Form => ({
  nome: u.nome,
  cep: mascaraCep(u.cep || ''),
  endereco: u.endereco || '',
  cidade: u.cidade || '',
  uf: u.uf || '',
  raioKm: String(u.raioKm ?? 10),
  metaMes: u.metaMes ? String(u.metaMes) : '',
});

export function AjustesDaUnidade({ onToast, irPara }: { onToast: (m: string) => void; irPara: (aba: 'provedores' | 'travas' | 'regras', grupo?: string) => void }) {
  const [r, setR] = useState<Resposta | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    chamar<Resposta>('/api/rede/unidade-atual/ajustes').then(
      (x) => {
        setR(x);
        setF(paraForm(x.unidade));
      },
      (e) => setErro(e instanceof Error ? e.message : 'Falha ao carregar.')
    );
  }, []);

  if (!r || !f) return <p className="cab-vazio">{erro || 'Carregando…'}</p>;
  const pode = r.podeEditar;
  const mudou = JSON.stringify(f) !== JSON.stringify(paraForm(r.unidade));
  const campo = (k: keyof Form) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value }), disabled: !pode || ocupado });

  const completarPeloCep = async () => {
    if (digitosDoCep(f.cep).length !== 8) return;
    try {
      const e = await buscarCep(f.cep);
      setF((v) => (v ? { ...v, endereco: v.endereco || e.endereco, cidade: e.cidade || v.cidade, uf: e.uf || v.uf } : v));
    } catch {
      /* CEP não achado: a pessoa preenche */
    }
  };

  const salvar = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setOcupado(true);
    setErro('');
    try {
      const corpo: Record<string, unknown> = {
        cep: digitosDoCep(f.cep),
        endereco: f.endereco,
        cidade: f.cidade,
        uf: f.uf,
        raioKm: Number(f.raioKm) || 10,
        metaMes: Number(String(f.metaMes).replace(/\./g, '').replace(',', '.')) || 0,
      };
      if (r.podeRenomear) corpo.nome = f.nome;
      const x = await chamar<Resposta>('/api/rede/unidade-atual/ajustes', { method: 'PATCH', body: corpo });
      setR(x);
      setF(paraForm(x.unidade));
      onToast('Ajustes da unidade salvos');
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não deu para salvar.');
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="au">
      <form className="au-card" onSubmit={salvar}>
        <header className="au-cab">
          <div>
            <span className="au-kicker">{r.empresa || 'Unidade'}</span>
            <h2>{r.unidade.nome}</h2>
          </div>
          {!pode && <span className="au-so-ver">Só o dono ou o gestor desta unidade muda estes dados.</span>}
        </header>

        <fieldset className="au-grade" disabled={!pode || ocupado}>
          <label className="au-largo">
            <span>Nome da unidade</span>
            <input className="input" {...campo('nome')} disabled={!r.podeRenomear || ocupado} title={r.podeRenomear ? undefined : 'Só o dono muda o nome'} />
          </label>
          <label>
            <span>CEP</span>
            <input className="input" inputMode="numeric" {...campo('cep')} onChange={(e) => setF({ ...f, cep: mascaraCep(e.target.value) })} onBlur={completarPeloCep} placeholder="00000-000" />
          </label>
          <label className="au-largo">
            <span>Endereço</span>
            <input className="input" {...campo('endereco')} placeholder="Rua, número, bairro" />
          </label>
          <label>
            <span>Cidade</span>
            <input className="input" {...campo('cidade')} />
          </label>
          <label className="au-curto">
            <span>UF</span>
            <input className="input" maxLength={2} {...campo('uf')} onChange={(e) => setF({ ...f, uf: e.target.value.toUpperCase() })} />
          </label>
          <label>
            <span>
              <MapPin size={13} aria-hidden /> Área atendida (raio em km)
            </span>
            <input className="input num" inputMode="decimal" {...campo('raioKm')} />
          </label>
          {r.unidade.metaMes !== null && (
            <label>
              <span>
                <Target size={13} aria-hidden /> Meta do mês (R$)
              </span>
              <input className="input num" inputMode="decimal" {...campo('metaMes')} placeholder="sem meta" />
            </label>
          )}
        </fieldset>

        {erro && <p className="proposal-error" role="alert">{erro}</p>}
        {pode && (
          <div className="pg-form-acoes">
            <button className="pg-btn" type="button" disabled={!mudou || ocupado} onClick={() => setF(paraForm(r.unidade))}>
              Desfazer
            </button>
            <button className="pg-btn is-primario" type="submit" disabled={!mudou || ocupado}>
              Salvar
            </button>
          </div>
        )}
      </form>

      <section className="au-atalhos" aria-label="Outros ajustes desta unidade">
        <h3>Também é desta unidade</h3>
        <button type="button" onClick={() => irPara('provedores', 'whatsapp')}>
          <MessageSquare size={16} aria-hidden />
          <span>
            <strong>Números de WhatsApp</strong>
            <small>Cada unidade conecta os seus.</small>
          </span>
        </button>
        <button type="button" onClick={() => irPara('provedores', 'ia')}>
          <Plug size={16} aria-hidden />
          <span>
            <strong>Conexões</strong>
            <small>IA, voz, Pix e e-mail: usa o padrão da empresa ou o da unidade.</small>
          </span>
        </button>
        <button type="button" onClick={() => irPara('travas')}>
          <CalendarClock size={16} aria-hidden />
          <span>
            <strong>Horário e limites de envio</strong>
            <small>Quando a unidade responde e quanto manda por dia.</small>
          </span>
        </button>
        <button type="button" onClick={() => irPara('regras')}>
          <Scale size={16} aria-hidden />
          <span>
            <strong>Regras de trabalho</strong>
            <small>O que a empresa liberou para a unidade ajustar.</small>
          </span>
        </button>
      </section>
    </div>
  );
}
