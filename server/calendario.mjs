// Calendário de prazos: dias corridos ou úteis (sem sábado, domingo e feriados nacionais).
//
// Os feriados nacionais são calculados aqui mesmo (inclusive os que dependem da
// Páscoa), sem depender de internet. O calendário da empresa (dias de trabalho,
// recessos) e o da unidade (feriados da cidade) entram por definirFonteDoCalendario:
// quem chama somarDias/diasEntre não muda.
//
// Datas são sempre texto AAAA-MM-DD, contadas ao meio-dia UTC para não sofrer
// com horário de verão nem fuso.

const FIXOS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'];

function pascoa(ano) {
  // Algoritmo de Meeus/Jones/Butcher.
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

const cacheFeriados = new Map();
export function feriadosNacionais(ano) {
  if (cacheFeriados.has(ano)) return cacheFeriados.get(ano);
  const set = new Set(FIXOS.map((md) => `${ano}-${md}`));
  set.add(somarCorridos(pascoa(ano), -2)); // Sexta-feira Santa
  cacheFeriados.set(ano, set);
  return set;
}

const emData = (iso) => new Date(`${iso}T12:00:00Z`);
const paraIso = (d) => d.toISOString().slice(0, 10);

export function dataValida(iso) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) && !Number.isNaN(emData(iso).getTime()) && paraIso(emData(iso)) === iso;
}

export function somarCorridos(iso, dias) {
  const d = emData(iso);
  d.setUTCDate(d.getUTCDate() + dias);
  return paraIso(d);
}

/**
 * Fonte do calendário da unidade atual: () => { semana: Set(0..6 que trabalha), nacionais: bool, folgas: Set(AAAA-MM-DD) } ou null.
 * Sem fonte (ou fonte devolvendo null): segunda a sexta, sem feriados nacionais.
 */
let fonte = null;
export function definirFonteDoCalendario(fn) {
  fonte = typeof fn === 'function' ? fn : null;
}

const PADRAO = { semana: new Set([1, 2, 3, 4, 5]), nacionais: true, folgas: new Set() };

export function ehDiaUtil(iso) {
  const cal = (fonte && fonte()) || PADRAO;
  if (!cal.semana.has(emData(iso).getUTCDay())) return false;
  if (cal.folgas.has(iso)) return false;
  return !(cal.nacionais && feriadosNacionais(Number(iso.slice(0, 4))).has(iso));
}

/** Próximo dia útil (ou o próprio, se já for). */
export function proximoDiaUtil(iso) {
  let d = iso;
  // Até 1 ano à frente: um recesso longo ou uma semana sem dia de trabalho não travam o laço.
  for (let n = 0; n < 366 && !ehDiaUtil(d); n += 1) d = somarCorridos(d, 1);
  return d;
}

/** Soma `dias` (inteiro ≥ 0) a partir de `iso`. Em dias úteis, o resultado cai sempre num dia útil. */
export function somarDias(iso, dias, uteis = false) {
  const n = Math.max(0, Math.round(Number(dias) || 0));
  if (!uteis) return somarCorridos(iso, n);
  let d = proximoDiaUtil(iso);
  for (let k = 0; k < n; k += 1) d = proximoDiaUtil(somarCorridos(d, 1));
  return d;
}

/** Quantos dias de `de` até `ate` (0 se `ate` não é depois). Em úteis, conta só dias úteis. */
export function diasEntre(de, ate, uteis = false) {
  if (!de || !ate || ate <= de) return 0;
  if (!uteis) return Math.round((emData(ate) - emData(de)) / 86400000);
  let n = 0;
  for (let d = somarCorridos(de, 1); d <= ate && n < 10000; d = somarCorridos(d, 1)) if (ehDiaUtil(d)) n += 1;
  return n;
}
