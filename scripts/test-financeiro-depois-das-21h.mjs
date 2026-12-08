/**
 * Das 21h à meia-noite de Brasília o ISO em UTC já é o dia seguinte. O financeiro tem que usar o dia da operação.
 *   NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-financeiro-depois-das-21h.mjs
 */
import assert from 'node:assert/strict';
import { localDay, operationTimezone } from '../server/db.mjs';

assert.equal(operationTimezone(), 'America/Sao_Paulo');
// 21h14 de 04/12 em Brasília = 00h14 de 05/12 em UTC.
assert.equal(localDay('2026-12-05T00:14:00.000Z'), '2026-12-04', 'pedido das 21h14 é de hoje, não de amanhã');
assert.equal(localDay('2026-12-05T02:59:59.999Z'), '2026-12-04');
assert.equal(localDay('2026-12-05T03:00:00.000Z'), '2026-12-05', 'meia-noite em Brasília vira o dia');
// Data que já vem pronta não é convertida de novo (senão voltaria um dia).
assert.equal(localDay('2026-12-04'), '2026-12-04');
assert.equal(localDay('2026-01-01'), '2026-01-01');

// Nenhum trecho do financeiro corta a data em UTC.
const fs = await import('node:fs');
for (const f of ['server/finance-v3.mjs', 'server/catalog-v3.mjs']) {
  const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(src, /(created_at|paid_at|\bnow)\b[^;\n]*\)?\.slice\(0, 10\)/, `${f} não corta data em UTC`);
}
console.log('OK: financeiro usa o dia de Brasília também depois das 21h.');
