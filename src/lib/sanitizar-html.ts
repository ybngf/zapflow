// Limpa HTML que veio de fora (proposta salva, colada, gerada pela IA com dado de cliente)
// antes de ir para a tela ou para a impressão. Só passam tags de texto e tabela, e atributos
// de aparência. Sai tudo que roda código: <script>, <iframe>, <object>, on*=, javascript:,
// <style> e url()/expression() no style, <form>, <svg>, <math> etc.
const TAGS = new Set([
  'a', 'b', 'strong', 'i', 'em', 'u', 's', 'small', 'sub', 'sup', 'mark', 'span', 'div', 'p', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'img', 'figure', 'figcaption', 'font',
]);
// Tags que saem com tudo dentro (o conteúdo delas não é texto da página).
const FORA_COM_CONTEUDO = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'form', 'textarea', 'select', 'button', 'link', 'meta', 'base', 'frame', 'frameset', 'applet', 'audio', 'video', 'canvas']);
const ATRIBUTOS = new Set(['style', 'class', 'href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'color', 'size', 'face', 'target', 'rel', 'data-var']);
const URL_SEGURA = /^(https?:|mailto:|tel:|#|\/(?!\/))/i;
const IMG_SEGURA = /^(https?:|\/(?!\/)|data:image\/(png|jpe?g|gif|webp);base64,)/i;
const STYLE_PERIGOSO = /expression\s*\(|url\s*\(|javascript:|behavior\s*:|-moz-binding|@import/i;

function limparNo(no: Element) {
  for (const filho of Array.from(no.children)) {
    const tag = filho.tagName.toLowerCase();
    if (FORA_COM_CONTEUDO.has(tag)) {
      filho.remove();
      continue;
    }
    if (!TAGS.has(tag)) {
      // Tag desconhecida: fica só o conteúdo dela (limpo).
      limparNo(filho);
      filho.replaceWith(...Array.from(filho.childNodes));
      continue;
    }
    for (const at of Array.from(filho.attributes)) {
      const nome = at.name.toLowerCase();
      const valor = at.value.replace(/[\u0000-\u001f\s]+/g, '');
      const fora =
        !ATRIBUTOS.has(nome) ||
        (nome === 'href' && !URL_SEGURA.test(valor)) ||
        (nome === 'src' && !(tag === 'img' && IMG_SEGURA.test(valor))) ||
        (nome === 'style' && STYLE_PERIGOSO.test(at.value));
      if (fora) filho.removeAttribute(at.name);
    }
    if (tag === 'a' && filho.getAttribute('target')) filho.setAttribute('rel', 'noopener noreferrer');
    limparNo(filho);
  }
  // Comentários saem (podem esconder <!--[if]--> de navegador antigo).
  for (const n of Array.from(no.childNodes)) if (n.nodeType === 8) n.remove();
}

/** HTML seguro para pôr na tela. Sem DOM (servidor/teste), escapa tudo. */
export function sanitizarHtml(html: string): string {
  const bruto = String(html || '');
  if (!bruto) return '';
  if (typeof DOMParser === 'undefined') return bruto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const doc = new DOMParser().parseFromString(`<body>${bruto}</body>`, 'text/html');
  limparNo(doc.body);
  return doc.body.innerHTML;
}
