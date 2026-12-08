// Cargos 2.0: quem não vê valores em R$ vê "R$ •••" no lugar.
// O servidor já manda os valores zerados (a proteção de verdade é lá); isto aqui só evita
// mostrar um "R$ 0,00" que parece real. Vale para toda formatação em moeda da tela,
// inclusive os formatadores próprios de cada módulo, sem precisar mexer em cada um.
export const MASCARA_DE_VALOR = 'R$ •••';
let ocultar = false;

export function valoresOcultos() {
  return ocultar;
}

const originalNumero = Number.prototype.toLocaleString;
const OriginalNumberFormat = Intl.NumberFormat;
let instalado = false;

function instalar() {
  if (instalado) return;
  instalado = true;
  // eslint-disable-next-line no-extend-native
  Number.prototype.toLocaleString = function (this: number, locales?: string | string[], opcoes?: Intl.NumberFormatOptions) {
    if (ocultar && opcoes?.style === 'currency') return MASCARA_DE_VALOR;
    return originalNumero.call(this, locales, opcoes);
  } as typeof Number.prototype.toLocaleString;
  const Mascarado = function (this: unknown, locales?: string | string[], opcoes?: Intl.NumberFormatOptions) {
    const f = new OriginalNumberFormat(locales, opcoes);
    if (!(ocultar && opcoes?.style === 'currency')) return f;
    return Object.assign(Object.create(f), { format: () => MASCARA_DE_VALOR, formatToParts: () => [{ type: 'literal', value: MASCARA_DE_VALOR }] });
  } as unknown as typeof Intl.NumberFormat;
  Mascarado.supportedLocalesOf = OriginalNumberFormat.supportedLocalesOf;
  Intl.NumberFormat = Mascarado;
}

export function definirValoresOcultos(v: boolean) {
  if (v) instalar();
  ocultar = v;
}
