/**
 * Célula de planilha (CSV) segura.
 * Texto que começa com = + - @ (ou tab / retorno) vira fórmula quando a planilha abre: um
 * cliente que se chama "=HYPERLINK(...)" no WhatsApp viraria um link clicável no Excel de quem
 * exportou. Esses textos ganham um apóstrofo na frente. Número puro (telefone +55…, valor -12,50)
 * fica como está: número não é fórmula.
 */
const NUMERO = /^[+-]?\d[\d.,\s]*$/;
export function celulaCsv(v, separador = ';') {
  const s = v === null || v === undefined ? '' : String(v);
  const seguro = /^[=+\-@\t\r]/.test(s) && !NUMERO.test(s) ? `'${s}` : s;
  const precisaAspas = seguro.includes('"') || seguro.includes('\n') || seguro.includes('\r') || seguro.includes(separador) || seguro.includes(',');
  return precisaAspas ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}
