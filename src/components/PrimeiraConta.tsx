import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as EventoPonteiro, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Building2, Check, MessageCircle, MousePointerClick, Network, Sparkles, Store, Wallet } from 'lucide-react';
import { Mascote, type PoseMascote } from './Mascote';
import { abrirCortina, fecharCortina, useBoasVindas } from '../lib/animacoes';

/**
 * Primeira conta: depois de criar a conta (e do "Olá, Nome"), uma tela inteira antes do painel.
 * Pergunta se a operação é uma empresa só ou várias e mostra, numa foto da tela de verdade, onde
 * fica o próximo passo. No fim o App leva a pessoa até o botão de verdade (Destaque.tsx).
 *
 * Fotos em public/primeira-conta, tiradas da demo com as animações desligadas: refazer quando a
 * tela mudar.
 */

export type Escolha = 'uma' | 'varias';
/** O que a pessoa pediu no fim. O App escuta 'zapflow:primeira-conta' e faz. */
export type FimPrimeiraConta = { escolha: Escolha; depois: 'painel' | 'whatsapp' | 'cadastrar' };

const chave = (usuarioId: string) => `zapflow-primeira-conta:${usuarioId}`;

/** Marca na criação da conta: a tela aparece até a pessoa terminar (mesmo se recarregar a página). */
export function marcarPrimeiraConta(usuarioId: string | number) {
  try {
    localStorage.setItem(chave(String(usuarioId)), 'pendente');
  } catch {}
}
export function primeiraContaPendente(usuarioId: string | number): boolean {
  try {
    return localStorage.getItem(chave(String(usuarioId))) === 'pendente';
  } catch {
    return false;
  }
}
function concluir(usuarioId: string) {
  try {
    localStorage.removeItem(chave(usuarioId));
  } catch {}
}

let nomeDaPessoa = '';
let soVendo = false;
/** Abre a tela (o painel monta por baixo e espera). `visualizar`: não marca nada como feito. */
export function abrirPrimeiraConta(usuarioId: string | number, nome: string, visualizar = false) {
  nomeDaPessoa = String(nome || '').trim().split(/\s+/)[0] || '';
  soVendo = visualizar;
  fecharCortina(String(usuarioId), 'primeira-conta');
}

type Passo = 'pergunta' | Escolha;
type Foto = { src: string; marca: [number, number]; rotulo: string; lado: 'direita' | 'esquerda' | 'baixo'; alt: string };

// Onde clicar, em % da foto (1440×900): na beirada do botão, para o ponto não cobrir o texto.
const FOTO_UMA: Foto = { src: '/primeira-conta/conexoes.jpg', marca: [86.6, 69.8], rotulo: 'Novo número', lado: 'esquerda', alt: 'Configurações › Conexões com o botão Novo número marcado' };
const FOTO_VARIAS: Foto = { src: '/primeira-conta/empresas.jpg', marca: [89.8, 29.8], rotulo: 'Unidade', lado: 'esquerda', alt: 'Tela Abrir outra unidade com o botão Unidade marcado' };

const SAIDA_MS = 520;

export function PrimeiraConta() {
  const { fase, cortina: cortinaGeral, cortinaTela } = useBoasVindas();
  const cortina = cortinaTela === 'primeira-conta' ? cortinaGeral : null;
  const [saindo, setSaindo] = useState(false);
  const [passo, setPasso] = useState<Passo>('pergunta');
  const [escolha, setEscolha] = useState<Escolha | null>(null);
  const palco = useRef<HTMLDivElement | null>(null);
  const usuario = useRef<string | null>(null);
  if (cortina) usuario.current = cortina;

  const visivel = Boolean(cortina) || saindo;
  const conteudo = visivel && fase !== 'mostrando';

  useEffect(() => {
    if (cortina) {
      setPasso('pergunta');
      setEscolha(null);
      setSaindo(false);
    }
  }, [cortina]);

  const terminar = useCallback((fim: FimPrimeiraConta) => {
    const id = usuario.current;
    if (!id) return;
    if (!soVendo) {
      concluir(id);
      fetch('/api/system/onboarding/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skipped: false }),
      }).catch(() => {});
    }
    setSaindo(true);
    abrirCortina(); // o painel começa a entrar por baixo enquanto esta tela sai
    window.setTimeout(() => {
      setSaindo(false);
      window.dispatchEvent(new CustomEvent<FimPrimeiraConta>('zapflow:primeira-conta', { detail: fim }));
    }, SAIDA_MS);
  }, []);

  const pular = useCallback(() => terminar({ escolha: escolha || 'uma', depois: 'painel' }), [terminar, escolha]);
  const voltar = useCallback(() => setPasso('pergunta'), []);

  useEffect(() => {
    if (!conteudo || saindo) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') pular();
      else if (e.key === 'ArrowLeft' && passo !== 'pergunta') voltar();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [conteudo, saindo, passo, pular, voltar]);

  const mover = (e: EventoPonteiro) => {
    const el = palco.current;
    if (!el || e.pointerType !== 'mouse') return;
    el.style.setProperty('--px', ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
    el.style.setProperty('--py', ((e.clientY / window.innerHeight) * 2 - 1).toFixed(3));
  };

  if (!visivel) return null;
  const nome = nomeDaPessoa;
  const indice = passo === 'pergunta' ? 0 : 1;

  return (
    <div
      ref={palco}
      className={`nv pc ${conteudo ? 'is-aberta' : ''} ${saindo ? 'is-saindo' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pc-titulo"
      onPointerMove={mover}
    >
      <div className="bv-aurora" aria-hidden="true">
        <i className="bv-mancha bv-mancha-1" />
        <i className="bv-mancha bv-mancha-2" />
        <i className="bv-mancha bv-mancha-3" />
      </div>
      <div className="bv-pontos" aria-hidden="true" />

      {conteudo && (
        <div className="nv-tudo" tabIndex={-1} ref={(el) => el?.focus({ preventScroll: true })}>
          <header className="nv-topo">
            <span className="nv-marca">
              <Mascote pose="normal" tamanho={26} seguirMouse={false} />
              <b>ZapFlow</b>
              <span>Primeiros passos</span>
            </span>
            <button type="button" className="nv-pular" onClick={pular}>
              Pular
            </button>
          </header>

          {passo === 'pergunta' && (
            <>
              <div className="nv-cabeca">
                <h1 id="pc-titulo" key="t-pergunta" className="nv-titulo">
                  {nome ? `${nome}, como é a sua operação?` : 'Como é a sua operação?'}
                </h1>
                <p key="p-pergunta" className="nv-desc">
                  Assim o ZapFlow já abre do jeito certo. Dá para mudar quando quiser.
                </p>
              </div>
              <div className="pc-cena">
                <div className="pc-fundo" aria-hidden="true">
                  <img src="/primeira-conta/fundo.jpg" alt="" draggable={false} />
                </div>
                <div className="pc-escolhas" role="radiogroup" aria-label="Quantas empresas">
                  <div className="nv-boneco pc-boneco">
                    <Mascote key="pensa" pose="pensa" tamanho={96} className="entra" />
                    <span className="nv-fala">Me conta rapidinho?</span>
                  </div>
                  <Opcao
                    marcada={escolha === 'uma'}
                    onEscolher={() => {
                      setEscolha('uma');
                      setPasso('uma');
                    }}
                    icone={<Store size={20} />}
                    titulo="Uma empresa"
                    texto="Um lugar, uma equipe. Conversas, vendas e financeiro ficam no painel."
                    desenho={<DesenhoUma />}
                  />
                  <Opcao
                    marcada={escolha === 'varias'}
                    onEscolher={() => {
                      setEscolha('varias');
                      setPasso('varias');
                    }}
                    icone={<Network size={20} />}
                    titulo="Mais de uma"
                    texto="Filiais ou empresas diferentes. Você ganha a Central, que junta todas num lugar só."
                    desenho={<DesenhoVarias />}
                  />
                </div>
              </div>
            </>
          )}

          {passo === 'uma' && (
            <>
              <div className="nv-cabeca">
                <h1 id="pc-titulo" key="t-uma" className="nv-titulo">
                  Agora é ligar o WhatsApp
                </h1>
                <p key="p-uma" className="nv-desc">
                  As conversas chegam quando o número estiver conectado. IA e Pix ficam no mesmo lugar, para quando você quiser.
                </p>
              </div>
              <Cena pose="aponta" fala="Fica aqui, ó!" foto={FOTO_UMA}>
                <div className="nv-peca-pos nv-pos-esq pc-pos-esq">
                  <div className="nv-peca nv-peca-clara nv-peca-lista pc-lista">
                    <span>
                      <MessageCircle size={15} /> WhatsApp <small>o primeiro</small>
                    </span>
                    <span>
                      <Sparkles size={15} /> IA <small>quando quiser</small>
                    </span>
                    <span>
                      <Wallet size={15} /> Pix <small>quando quiser</small>
                    </span>
                  </div>
                </div>
                <div className="nv-peca-pos nv-pos-chip">
                  <span className="nv-chip-flut">
                    <Check size={13} /> Leva 2 minutos
                  </span>
                </div>
              </Cena>
            </>
          )}

          {passo === 'varias' && (
            <>
              <div className="nv-cabeca">
                <h1 id="pc-titulo" key="t-varias" className="nv-titulo">
                  A segunda você cadastra aqui
                </h1>
                <p key="p-varias" className="nv-desc">
                  Quando houver duas, a Central liga sozinha. Cada unidade tem o próprio banco: o que é de uma nunca aparece na outra.
                </p>
              </div>
              <Cena pose="aponta" fala="É só clicar aqui!" foto={FOTO_VARIAS}>
                <div className="nv-peca-pos nv-pos-esq pc-pos-esq">
                  <div className="nv-peca nv-peca-clara nv-peca-lista pc-lista">
                    <span>
                      <Store size={15} /> Filial da mesma empresa <small>Unidade</small>
                    </span>
                    <span>
                      <Building2 size={15} /> Outra empresa <small>Nova empresa</small>
                    </span>
                  </div>
                </div>
                <div className="nv-peca-pos nv-pos-chip">
                  <span className="nv-chip-flut">
                    <Network size={13} /> Central com 2 ou mais
                  </span>
                </div>
              </Cena>
            </>
          )}

          <footer className="nv-pe">
            <div className="nv-pe-lado">
              {passo !== 'pergunta' && (
                <button type="button" className="nv-btn nv-btn-ghost" onClick={voltar}>
                  <ArrowLeft size={16} /> Voltar
                </button>
              )}
            </div>
            <div className="nv-passos" aria-hidden="true">
              {[0, 1].map((k) => (
                <span key={k} className={k < indice ? 'feito' : k === indice ? 'atual' : ''}>
                  <i />
                </span>
              ))}
            </div>
            <div className="nv-pe-lado nv-pe-dir pc-pe-dir">
              {passo === 'uma' && (
                <>
                  <button type="button" className="nv-btn nv-btn-ghost" onClick={() => terminar({ escolha: 'uma', depois: 'whatsapp' })}>
                    Conectar agora
                  </button>
                  <button type="button" className="nv-btn nv-btn-acao" onClick={() => terminar({ escolha: 'uma', depois: 'painel' })}>
                    Abrir meu painel <ArrowRight size={16} />
                  </button>
                </>
              )}
              {passo === 'varias' && (
                <>
                  <button type="button" className="nv-btn nv-btn-ghost" onClick={() => terminar({ escolha: 'varias', depois: 'painel' })}>
                    Faço depois
                  </button>
                  <button type="button" className="nv-btn nv-btn-acao" onClick={() => terminar({ escolha: 'varias', depois: 'cadastrar' })}>
                    Me leva lá <ArrowRight size={16} />
                  </button>
                </>
              )}
            </div>
          </footer>
        </div>
      )}
    </div>
  );
}

function Opcao({
  marcada,
  onEscolher,
  icone,
  titulo,
  texto,
  desenho,
}: {
  marcada: boolean;
  onEscolher: () => void;
  icone: ReactNode;
  titulo: string;
  texto: string;
  desenho: ReactNode;
}) {
  return (
    <button type="button" role="radio" aria-checked={marcada} className={`pc-opcao ${marcada ? 'is-marcada' : ''}`} onClick={onEscolher}>
      <span className="pc-desenho" aria-hidden="true">
        {desenho}
      </span>
      <span className="pc-opcao-topo">
        <span className="pc-opcao-ico">{icone}</span>
        <strong>{titulo}</strong>
        <ArrowRight size={18} className="pc-opcao-seta" aria-hidden="true" />
      </span>
      <span className="pc-opcao-txt">{texto}</span>
    </button>
  );
}

/** Uma loja só, com a equipe dentro. */
function DesenhoUma() {
  return (
    <span className="pc-mapa pc-mapa-uma">
      <span className="pc-loja is-principal">
        <Store size={18} />
      </span>
      <span className="pc-gente">
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

/** A Central no meio, ligada a três unidades. */
function DesenhoVarias() {
  return (
    <span className="pc-mapa pc-mapa-varias">
      <svg viewBox="0 0 220 100" className="pc-linhas" preserveAspectRatio="none">
        <path d="M110 50 L36 22" />
        <path d="M110 50 L184 22" />
        <path d="M110 50 L110 88" />
      </svg>
      <span className="pc-loja pc-loja-a">
        <Store size={14} />
      </span>
      <span className="pc-loja pc-loja-b">
        <Store size={14} />
      </span>
      <span className="pc-loja pc-loja-c">
        <Building2 size={14} />
      </span>
      <span className="pc-central">
        <Network size={16} />
      </span>
    </span>
  );
}

/** Janela com a foto da tela de verdade e o lugar do clique, com o bonequinho sentado em cima. */
function Cena({ pose, fala, foto, children }: { pose: PoseMascote; fala: string; foto: Foto; children?: ReactNode }) {
  return (
    <div className="nv-cena">
      <div className="nv-boneco">
        <Mascote key={pose + foto.src} pose={pose} tamanho={104} className="entra" />
        <span key={`f-${foto.src}`} className="nv-fala">
          {fala}
        </span>
      </div>
      <JanelaComFoto foto={foto} />
      <div key={`pc-${foto.src}`} className="nv-pecas" aria-hidden="true">
        {children}
      </div>
    </div>
  );
}

function JanelaComFoto({ foto }: { foto: Foto }) {
  const caixa = useRef<HTMLDivElement | null>(null);
  const [desce, setDesce] = useState(0);

  // A janela mostra o alto da tela; se o clique fica mais embaixo, a foto sobe até ele aparecer.
  useLayoutEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const medir = () => {
      const alturaFoto = (el.clientWidth * 900) / 1440;
      const y = (foto.marca[1] / 100) * alturaFoto;
      setDesce(Math.max(0, Math.min(alturaFoto - el.clientHeight, y - el.clientHeight * 0.6)));
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [foto]);

  return (
    <div className="nv-janela">
      <div className="nv-janela-barra" aria-hidden="true">
        <i />
        <i />
        <i />
        <span>zapflow</span>
      </div>
      <div className="nv-tela" ref={caixa}>
        <div className="nv-foto" style={{ transform: `translateY(${-desce}px)` }}>
          <img
            key={foto.src}
            src={foto.src}
            alt={foto.alt}
            className="is-atual"
            style={{ transformOrigin: `${foto.marca[0]}% ${foto.marca[1]}%` }}
            draggable={false}
          />
          <span key={`m-${foto.src}`} className={`nv-alvo rotulo-${foto.lado}`} style={{ left: `${foto.marca[0]}%`, top: `${foto.marca[1]}%` }}>
            <i className="nv-alvo-onda" />
            <i className="nv-alvo-onda nv-alvo-onda-2" />
            <i className="nv-alvo-ponto" />
            <span className="nv-alvo-rotulo">
              <MousePointerClick size={14} /> {foto.rotulo}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
