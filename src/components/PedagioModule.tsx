import React from 'react';
import { ExternalLink } from 'lucide-react';
import { ZapFlowLogo } from './ZapFlowLogo';

// Era o "pedágio" (seguir no X e passar no site). Virou um obrigado, escrito pelo Matheus.
const PARAGRAFOS = [
  'Todos vocês sabem que eu sou péssimo com texto! Mas esse é necessário... Oi para você que não me conhece, hahaha, tudo isso é para você!! Você quem acreditou no projeto, você quem interagiu comigo no X, você quem me apresentou suas críticas (ahsua) e exigências. Você quem abriu PR igual doido, ahsuahsuh (tá vendo por que eu não aceito PR? 😉). Você quem mandou um cafezinho no meu site. Você quem está lendo. Enfim, você!!!',
  'Cara, o mundo é gigante, vai desbravar esse mundo! O ZapFlow não é nada na sua vida, irmão, você é capaz de muitas coisas, não espere o seu futuro depender de alguém. Não sou melhor que você e nem você é melhor do que eu, o que te falta é coragiii!!! E isso ninguém pode te dar, irmão, só você quem precisa destravar isso! O que você precisa está dentro de você, meu brother. Seja o seu super-herói... a vida é curta demais... pense nisso!!!',
  'Repita comigo, Salmos 23: “O Senhor é meu pastor e nada me faltará!” Amém e amém!! Tenha um ótimo fim de ano, e que Jesus possa te encorajar a descobrir o seu potencial.',
  'O ZapFlow? Não é nada perto do que a vida tem para você. Um abraço do Matheusão para você, meu querido, Deus te abençoe! E se você gostou de mim ou do meu projeto, me siga no X ou visita meu site, lá ele KKKKKK',
];

const LINKS = [
  { id: 'x', rotulo: 'Me seguir no X', detalhe: '@mongarde_', link: 'https://x.com/mongarde_' },
  { id: 'site', rotulo: 'Visitar o site', detalhe: 'deidegraca.com.br', link: 'https://deidegraca.com.br' },
];

export const PedagioModule: React.FC = () => (
  <div className="miolo">
    <section className="obg-palco">
      <article className="obg-carta">
        <div className="obg-topo">
          <span className="obg-logo">
            <ZapFlowLogo size={40} />
          </span>
          <h1 className="obg-titulo">Obrigado!!</h1>
        </div>

        <div className="obg-texto">
          {PARAGRAFOS.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          <p className="obg-assinatura">tmjjj 🫡🫡</p>
        </div>

        <div className="obg-links">
          {LINKS.map((l) => (
            <a key={l.id} href={l.link} target="_blank" rel="noreferrer" className={`btn ${l.id === 'x' ? 'btn-acao' : ''} obg-link`}>
              <span>{l.rotulo}</span>
              <small>{l.detalhe}</small>
              <ExternalLink size={13} />
            </a>
          ))}
        </div>

        <p className="pedagio-terms">
          Ao usar o ZapFlow você concorda com os{' '}
          <a href="/termos-de-uso.html" target="_blank" rel="noreferrer">
            Termos de Uso
          </a>
          .
        </p>
      </article>
    </section>
  </div>
);
