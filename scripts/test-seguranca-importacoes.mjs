/**
 * Segurança: importações não travam o servidor.
 *  - Extrato .xlsx do Financeiro: lido em JS (antes, Python síncrono a cada arquivo, até 10 s
 *    com o servidor parado para todo mundo). Continua funcionando.
 *  - Zip-bomba (.xlsx que vira centenas de MB) não trava nem derruba: o servidor responde.
 *  - Modelo .docx com DOCTYPE/ENTITY é recusado (o Python não expande entidade).
 *   node scripts/test-seguranca-importacoes.mjs
 */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { startTestServer } from './lib/servidor-de-teste.mjs';

// Zip mínimo (deflate), o bastante para o .xlsx e o .docx.
function zip(arquivos) {
  const locais = [];
  const centrais = [];
  let pos = 0;
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const dados = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo);
    const comp = zlib.deflateRawSync(dados);
    const n = Buffer.from(nome);
    const crc = zlib.crc32 ? zlib.crc32(dados) : 0;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(crc >>> 0, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc >>> 0, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    locais.push(l, n, comp);
    centrais.push(c, n);
    pos += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(centrais.length / 2, 8); fim.writeUInt16LE(centrais.length / 2, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, cd, fim]);
}
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const planilha = (linhas) =>
  zip({
    'xl/sharedStrings.xml': `<sst ${NS}>${linhas.flat().filter((v) => typeof v === 'string').map((v) => `<si><t>${v}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': (() => {
      let i = 0;
      return `<worksheet ${NS}><sheetData>${linhas.map((l, r) => `<row r="${r + 1}">${l.map((v, c) => (typeof v === 'string' ? `<c r="${'ABCD'[c]}${r + 1}" t="s"><v>${i++}</v></c>` : `<c r="${'ABCD'[c]}${r + 1}"><v>${v}</v></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`;
    })(),
  });

const { api, stop } = await startTestServer();
try {
  // ── Extrato .xlsx continua funcionando ──
  const xlsx = planilha([['Data', 'Descrição', 'Valor'], ['2026-11-03', 'Venda balcão', 150.5], ['2026-11-04', 'Aluguel', -900]]);
  const r = await api('/api/finance/v3/imports/preview', { method: 'POST', body: { filename: 'extrato.xlsx', contentBase64: xlsx.toString('base64') } });
  assert.ok(r.status < 300, r.text);
  assert.equal(r.json.stats?.totalRows, 2, `duas linhas lidas (${r.text.slice(0, 300)})`);
  assert.deepEqual(r.json.headers, ['Data', 'Descrição', 'Valor']);

  // ── Zip-bomba: responde e o servidor segue de pé ──
  const bomba = zip({ 'xl/worksheets/sheet1.xml': Buffer.alloc(200 * 1024 * 1024, 0x20) });
  assert.ok(bomba.length < 1024 * 1024, 'bomba pequena no fio');
  const t0 = performance.now();
  const rb = await api('/api/finance/v3/imports/preview', { method: 'POST', body: { filename: 'bomba.xlsx', contentBase64: bomba.toString('base64') } });
  assert.ok(rb.status === 400 || rb.status === 200, `bomba: resposta controlada (${rb.status})`);
  assert.ok(performance.now() - t0 < 8000, 'sem travar');
  assert.equal((await api('/api/health')).status, 200, 'servidor de pé');

  // ── docx com DOCTYPE ──
  const docx = zip({ 'word/document.xml': '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>&b;</w:t></w:r></w:p></w:body></w:document>' });
  const rd = await api('/api/doc-templates/import', { method: 'POST', body: { filename: 'modelo.docx', contentBase64: docx.toString('base64') } });
  assert.equal(rd.status, 400, `docx com DOCTYPE recusado (${rd.status} ${rd.text.slice(0, 200)})`);
  const bom = zip({ 'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Proposta simples</w:t></w:r></w:p></w:body></w:document>' });
  const rok = await api('/api/doc-templates/import', { method: 'POST', body: { filename: 'modelo.docx', contentBase64: bom.toString('base64') } });
  assert.ok(rok.status < 300, `docx normal importa (${rok.status} ${rok.text.slice(0, 200)})`);

  console.log('ok: extrato xlsx sem Python, zip-bomba não trava, docx com DOCTYPE recusado');
} finally {
  await stop();
}
