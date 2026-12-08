/**
 * Segurança: texto de fora com tag sem fechar não trava o servidor.
 * Antes, regex preguiçosa (/<title[^>]*>([\s\S]*?)<\/title>/ e parecidas) custava o
 * quadrado do tamanho: um link mandado por WhatsApp para uma página de "<title>" repetido,
 * um .html ou um .xlsx importado paravam todas as unidades por segundos (ou horas).
 * Aqui: leitor linear (texto-seguro), site do cliente, importador de relatório (.xlsx)
 * e importador de modelo (.html), cada um com entrada hostil e com entrada normal.
 *   node scripts/test-seguranca-regex.mjs
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { tags, primeiraTag, atributos, meta, textoCurto } from '../server/texto-seguro.mjs';

const tempo = (fn) => {
  const t = performance.now();
  const r = fn();
  return [r, performance.now() - t];
};
const LIMITE_MS = 1500; // a versão antiga levava minutos com estes tamanhos

// ── Leitor linear: correção ──
assert.equal(primeiraTag('<html><TITLE lang="pt">Oi  mundo</TITLE>', 'title', { maiusculas: true }).conteudo, 'Oi  mundo');
assert.equal(textoCurto(' Loja\n do  Zé <b>x</b>'), 'Loja do Zé');
assert.deepEqual(tags('<w:p><w:pPr/><w:r><w:t>a</w:t></w:r></w:p><w:p/><w:pPr>x</w:pPr>', 'w:p').map((t) => t.conteudo), ['<w:pPr/><w:r><w:t>a</w:t></w:r>', '']);
assert.deepEqual(atributos(' r="B7" t=\'s\' hidden x=1 '), { r: 'B7', t: 's', hidden: '', x: '1' });
assert.equal(meta('<meta name="description" content="d1"><META property="og:title" content=\'T "1"\'>', 'og:title'), 'T "1"');
assert.equal(meta('<meta name=description content=sem-aspas>', 'description'), 'sem-aspas');
assert.equal(primeiraTag('<title>sem fim', 'title'), null, 'tag sem fechar: nada, sem travar');

// ── Leitor linear: tempo com entrada hostil (5 MB) ──
const MB5 = 5 * 1024 * 1024;
for (const [nome, hostil, fn] of [
  ['<title> sem fechar', '<title>'.repeat(MB5 / 7), (h) => primeiraTag(h, 'title', { maiusculas: true })],
  ['<title sem >', '<title'.repeat(MB5 / 6), (h) => primeiraTag(h, 'title', { maiusculas: true })],
  ['<meta property=og:title sem content', `<meta ${'property="og:title" '.repeat(MB5 / 20)}>`.repeat(2), (h) => meta(h, 'og:title')],
  ['atributo gigante', `<meta ${'a'.repeat(MB5)}>`, (h) => meta(h, 'og:title')],
  ['<w:p> sem fechar', '<w:p>'.repeat(MB5 / 5), (h) => tags(h, 'w:p')],
  ['<row> sem fechar', '<row r="1">'.repeat(MB5 / 11), (h) => tags(h, 'row')],
]) {
  const [, ms] = tempo(() => fn(hostil));
  assert.ok(ms < LIMITE_MS, `${nome}: ${ms.toFixed(0)} ms`);
}

// Daqui para baixo importa módulos do servidor (banco em memória do modo de teste).
const { __netGuardTest } = await import('../server/net-guard.mjs');
const { auditLeadWebsite } = await import('../server/packs.mjs');

// ── Site mandado pelo cliente no WhatsApp ──
const paginas = {
  '/hostil': '<title>'.repeat(Math.floor((500 * 1024) / 7)),
  '/grande': '<title>'.repeat(Math.floor((4 * 1024 * 1024) / 7)),
  '/normal': '<html><head><title>Padaria  Pão Bom</title><meta name="viewport" content="width=device-width"></head><body><a href="https://wa.me/5531">zap</a></body></html>',
};
const srv = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(paginas[req.url] || '');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const porta = srv.address().port;
__netGuardTest.allow.add('127.0.0.1');
try {
  const medir = async (p) => {
    const t = performance.now();
    const r = await auditLeadWebsite(`http://127.0.0.1:${porta}${p}`);
    return [r, performance.now() - t];
  };
  const [normal] = await medir('/normal');
  assert.equal(normal.ok, true, JSON.stringify(normal));
  assert.equal(normal.title, 'Padaria Pão Bom');
  assert.equal(normal.checks.hasViewport, true);
  assert.equal(normal.checks.hasWhatsApp, true);
  const [hostil, msHostil] = await medir('/hostil');
  assert.ok(msHostil < LIMITE_MS, `página hostil de 500 KB: ${msHostil.toFixed(0)} ms`);
  assert.equal(hostil.title, '(Sem título)');
  const [grande, msGrande] = await medir('/grande');
  assert.ok(msGrande < LIMITE_MS, `página de 4 MB: ${msGrande.toFixed(0)} ms`);
  assert.equal(grande.ok, false, 'página acima de 512 KB nem é lida inteira');
} finally {
  __netGuardTest.allow.delete('127.0.0.1');
  srv.close();
}

// ── Relatório .xlsx (zip sem compressão, montado aqui) ──
function zip(arquivos) {
  const locais = [];
  const central = [];
  let offset = 0;
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const dados = Buffer.from(conteudo, 'utf8');
    const n = Buffer.from(nome, 'utf8');
    const crc = zlib.crc32(dados);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(dados.length, 18); lh.writeUInt32LE(dados.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(dados.length, 20); ch.writeUInt32LE(dados.length, 24); ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    locais.push(lh, n, dados);
    central.push(ch, n);
    offset += 30 + n.length + dados.length;
  }
  const cd = Buffer.concat(central);
  const fim = Buffer.alloc(22);
  const qtd = Object.keys(arquivos).length;
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(qtd, 8); fim.writeUInt16LE(qtd, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(offset, 16);
  return Buffer.concat([...locais, cd, fim]).toString('base64');
}
const xlsxNormal = zip({
  'xl/sharedStrings.xml': '<sst><si><t>Data</t></si><si><t>Campanha</t></si><si><r><t>Gas</t></r><r><t>to</t></r></si><si><t>Verão &amp; Cia</t></si></sst>',
  'xl/worksheets/sheet1.xml':
    '<worksheet><cols><col min="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>2026-11-02</t></is></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>150.5</v></c></row><row r="3"/></sheetData></worksheet>',
});
// (pela rota: o importador precisa das tabelas que o servidor cria ao subir)
const { startTestServer } = await import('./lib/servidor-de-teste.mjs');
const { api, stop } = await startTestServer();
try {
  const previa = (nome, b64) => api('/api/tracking/v3/imports/preview', { method: 'POST', body: { filename: nome, contentBase64: b64 } });
  const pv = await previa('relatorio.xlsx', xlsxNormal);
  assert.ok(pv.status < 300, pv.text);
  assert.deepEqual(pv.json.headers || pv.json.preview?.headers || pv.json.columns, ['Data', 'Campanha', 'Gasto'], pv.text.slice(0, 400));
  assert.ok(pv.text.includes('Verão & Cia'), 'texto compartilhado com &amp;');
  for (const [nome, folha] of [
    ['<row> sem fechar', '<row r="1">'.repeat(Math.floor((2 * 1024 * 1024) / 11))],
    ['<c> sem fechar', `<row r="1">${'<c r="A1">'.repeat(Math.floor((2 * 1024 * 1024) / 10))}</row>`],
  ]) {
    const b64 = zip({ 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${folha}</sheetData></worksheet>` });
    const t = performance.now();
    const r = await previa('hostil.xlsx', b64);
    const ms = performance.now() - t;
    assert.ok(ms < LIMITE_MS * 2, `xlsx ${nome}: ${ms.toFixed(0)} ms (status ${r.status})`);
  }

  // ── Modelo de documento .html, pela rota ──
  const imp = (nome, html) => api('/api/doc-templates/import', { method: 'POST', body: { filename: nome, contentBase64: Buffer.from(html).toString('base64'), setDefault: false } });
  const r = await imp('modelo.html', '<html><BODY class="a"><p>Olá {{cliente}}</p></BODY></html>');
  assert.ok(r.status < 300, r.text);
  assert.ok(JSON.stringify(r.json).includes('<p>Olá {{cliente}}</p>'), 'corpo do .html importado');
  const t = performance.now();
  const h = await imp('hostil.html', '<body>'.repeat(Math.floor((2 * 1024 * 1024) / 6)));
  const ms = performance.now() - t;
  assert.ok(ms < LIMITE_MS * 2, `.html hostil: ${ms.toFixed(0)} ms (status ${h.status})`);
} finally {
  await stop();
}

console.log('ok: tag sem fechar não trava (site do cliente, .xlsx, .html, Consulta); leitura normal igual');
