import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { BoasVindas } from './components/BoasVindas';
import { Novidades } from './components/Novidades';
import { PrimeiraConta } from './components/PrimeiraConta';
import { DestaqueNaTela } from './components/Destaque';
import './lib/animacoes';
// Fontes servidas pelo próprio ZapFlow (sem Google Fonts): funciona offline e não manda o IP de quem usa para terceiros.
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/ibm-plex-mono/700.css';
import './styles.css';
import './kit.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <Novidades />
    <PrimeiraConta />
    <BoasVindas />
    <DestaqueNaTela />
  </React.StrictMode>
);
