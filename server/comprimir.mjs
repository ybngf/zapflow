// gzip nas respostas grandes da API. Com base grande, o bootstrap passa de 15 MB em JSON e cai
// para ~1 MB comprimido. Sem dependência nova: zlib do próprio Node, nível 4 (rápido).
// Só comprime texto (JSON/HTML/CSS/JS) acima de 16 KB e quando o navegador aceita gzip.
import zlib from 'node:zlib';

const MINIMO = 16 * 1024;
const TEXTO = /json|text|javascript|xml|svg/i;

export function comprimirMiddleware(req, res, next) {
  if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return next();
  const enviar = res.send.bind(res);
  res.send = (corpo) => {
    const tipo = String(res.get('Content-Type') || '');
    const texto = typeof corpo === 'string' ? corpo : null;
    if (texto === null || texto.length < MINIMO || res.get('Content-Encoding') || (tipo && !TEXTO.test(tipo)) || req.method === 'HEAD') return enviar(corpo);
    const zip = zlib.gzipSync(texto, { level: 4 });
    res.set('Content-Encoding', 'gzip');
    res.vary('Accept-Encoding');
    if (!tipo) res.type('json');
    res.removeHeader('Content-Length');
    return enviar(zip);
  };
  next();
}
