/**
 * Leitura de tags em texto que veio de fora (site do cliente, .docx, .xlsx, .html importado)
 * sem regex que volta atrás.
 *
 * Regex do tipo /<x[^>]*>([\s\S]*?)<\/x>/ fica quadrática quando a tag não fecha: uma página
 * só com "<title>" repetido, de 128 KB, parava o servidor inteiro (todas as unidades) por
 * quase 3 segundos; no limite de 5 MB, perto de uma hora. Aqui cada busca anda só para a
 * frente (indexOf) e, quando falta o fechamento, para: o custo é linear no tamanho do texto.
 */

const ESPACO = new Set([' ', '\t', '\n', '\r', '\f']);
const minusculaAscii = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase()); // mesmo tamanho

/**
 * Tags <nome ...>conteúdo</nome> em ordem, sem aninhar (como a regex preguiçosa fazia).
 * <nome .../> conta como tag vazia. Para no primeiro "<nome" que não fecha.
 * @param {string} texto
 * @param {string} nome ex.: 'title', 'w:p', 'row'
 * @param {{ maiusculas?: boolean, limite?: number, vazia?: boolean }} [opcoes] maiusculas: ignora caixa (HTML);
 *   vazia: tag sem fechamento (<meta>, <link>), só os atributos
 * @returns {{ attrs: string, conteudo: string }[]}
 */
export function tags(texto, nome, { maiusculas = false, limite = 500000, vazia = false } = {}) {
  const t = String(texto || '');
  const fonte = maiusculas ? minusculaAscii(t) : t;
  const n = maiusculas ? nome.toLowerCase() : nome;
  const abre = `<${n}`;
  const fecha = `</${n}>`;
  const out = [];
  let pos = 0;
  while (out.length < limite) {
    const i = fonte.indexOf(abre, pos);
    if (i < 0) break;
    const aposNome = i + abre.length;
    const c = fonte[aposNome];
    // <w:p> sim, <w:pPr> não: depois do nome vem espaço, ">" ou "/".
    if (c !== undefined && c !== '>' && c !== '/' && !ESPACO.has(c)) {
      pos = aposNome;
      continue;
    }
    const fimAbre = fonte.indexOf('>', aposNome);
    if (fimAbre < 0) break;
    if (vazia || fonte[fimAbre - 1] === '/') {
      out.push({ attrs: t.slice(aposNome, fonte[fimAbre - 1] === '/' ? fimAbre - 1 : fimAbre), conteudo: '' });
      pos = fimAbre + 1;
      continue;
    }
    const f = fonte.indexOf(fecha, fimAbre + 1);
    if (f < 0) break;
    out.push({ attrs: t.slice(aposNome, fimAbre), conteudo: t.slice(fimAbre + 1, f) });
    pos = f + fecha.length;
  }
  return out;
}

/** A primeira tag <nome>, ou null. */
export function primeiraTag(texto, nome, opcoes = {}) {
  return tags(texto, nome, { ...opcoes, limite: 1 })[0] || null;
}

/**
 * Atributos de uma tag (o que fica entre o nome e o ">"): { nome: valor }, nomes em minúscula.
 * Leitura caractere a caractere, sem regex.
 */
export function atributos(attrs) {
  const s = String(attrs || '');
  const n = s.length;
  const out = {};
  let i = 0;
  while (i < n) {
    const inicio = i;
    while (i < n && (ESPACO.has(s[i]) || s[i] === '/')) i++;
    let j = i;
    while (j < n && !ESPACO.has(s[j]) && s[j] !== '=' && s[j] !== '/') j++;
    const nome = s.slice(i, j).toLowerCase();
    i = j;
    while (i < n && ESPACO.has(s[i])) i++;
    let valor = '';
    if (s[i] === '=') {
      i++;
      while (i < n && ESPACO.has(s[i])) i++;
      const q = s[i];
      if (q === '"' || q === "'") {
        const f = s.indexOf(q, i + 1);
        const fim = f < 0 ? n : f;
        valor = s.slice(i + 1, fim);
        i = fim + 1;
      } else {
        j = i;
        while (j < n && !ESPACO.has(s[j])) j++;
        valor = s.slice(i, j);
        i = j;
      }
    }
    if (nome && !Object.hasOwn(out, nome)) out[nome] = valor;
    if (i === inicio) i++;
  }
  return out;
}

/** Texto curto de uma tag de página (título): corta no primeiro "<", junta espaços, limita. */
export function textoCurto(conteudo, max = 300) {
  const c = String(conteudo || '');
  const lt = c.indexOf('<');
  return (lt >= 0 ? c.slice(0, lt) : c).slice(0, max * 4).replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Conteúdo de <meta property|name="chave" content="..."> (o primeiro que tiver). */
export function meta(html, chave, { limite = 2000 } = {}) {
  const k = chave.toLowerCase();
  for (const { attrs } of tags(html, 'meta', { maiusculas: true, limite, vazia: true })) {
    const a = atributos(attrs);
    if ((a.property || a.name || '').toLowerCase() === k && a.content) return a.content;
  }
  return '';
}
