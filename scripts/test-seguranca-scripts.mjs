/**
 * Script injetado (XSS) e arquivo disfarçado.
 * - O CSP não aceita script inline (um onerror= que escapar de algum filtro não roda).
 * - Foto da conversa: SVG/HTML com nome de .png é recusado (confere o conteúdo, não o nome).
 * - Áudio: arquivo que não é áudio gravado é recusado.
 * - Foto de perfil: idem.
 * - O editor de proposta limpa o HTML (src/lib/sanitizar-html.ts): conferido no código.
 *   node scripts/test-seguranca-scripts.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, base } = await startTestServer();
try {
  const r = await fetch(`${base}/api/health`);
  const csp = r.headers.get('content-security-policy') || '';
  const script = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src')) || '';
  assert.ok(script && !script.includes('unsafe-inline'), `script-src sem unsafe-inline: ${script}`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');

  const cli = (await api('/api/contacts', { method: 'POST', body: { name: 'Cliente', phone: '5531900002222' } })).json;
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>').toString('base64');
  const html = Buffer.from('<html><body><img src=x onerror=alert(1)></body></html>').toString('base64');
  for (const [nome, b64, tipo] of [['svg como png', svg, 'image/png'], ['svg declarado', svg, 'image/svg+xml'], ['html como jpeg', html, 'image/jpeg']]) {
    const res = await api(`/api/contacts/${cli.id}/image-upload`, { method: 'POST', body: { dataUrl: `data:${tipo};base64,${b64}`, mode: 'human' } });
    assert.equal(res.status, 400, `${nome}: ${res.status} ${res.text}`);
  }
  // PNG de verdade (1×1) passa.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const ok = await api(`/api/contacts/${cli.id}/image-upload`, { method: 'POST', body: { dataUrl: `data:image/png;base64,${png}`, mode: 'human' } });
  assert.ok(ok.status < 300, `png de verdade: ${ok.status} ${ok.text}`);

  const audioFalso = await api(`/api/contacts/${cli.id}/audio-upload`, { method: 'POST', body: { dataUrl: `data:audio/webm;base64,${html}` } });
  assert.equal(audioFalso.status, 400, 'áudio que é HTML');

  const fotoFalsa = await api('/api/perfil/foto', { method: 'POST', body: { dataUrl: `data:image/png;base64,${svg}` } });
  assert.equal(fotoFalsa.status, 400, 'foto de perfil que é SVG');

  // O editor de proposta passa pelo filtro antes de pôr HTML na tela e na impressão.
  const editor = fs.readFileSync(new URL('../src/components/ProposalA4Editor.tsx', import.meta.url), 'utf8');
  assert.equal((editor.match(/dangerouslySetInnerHTML=\{\{ __html: rendered(Header|Body|Footer) \}\}/g) || []).length, 3);
  assert.equal((editor.match(/sanitizarHtml\(/g) || []).length, 3, 'os três pedaços passam pelo filtro');
  const impressao = fs.readFileSync(new URL('../src/lib/proposal-a4.ts', import.meta.url), 'utf8');
  assert.ok(!/<script>/.test(impressao), 'a página de impressão não leva script');
  assert.equal((impressao.match(/sanitizarHtml\(sections\./g) || []).length, 3);
  // Nenhum outro HTML cru na tela fora dos lugares conferidos.
  const crus = [];
  const varrer = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = `${d}/${f.name}`;
      if (f.isDirectory()) varrer(p);
      else if (/\.tsx?$/.test(f.name) && /dangerouslySetInnerHTML|\.innerHTML\s*=/.test(fs.readFileSync(p, 'utf8'))) crus.push(p.replace(/^.*\/src\//, 'src/'));
    }
  };
  varrer(new URL('../src', import.meta.url).pathname);
  assert.deepEqual(crus.sort(), ['src/components/ConsultChat.tsx', 'src/components/ProposalA4Editor.tsx'], 'HTML cru só onde já é filtrado');
  console.log('ok — segurança contra script: CSP sem inline, upload conferido pelo conteúdo, HTML da proposta filtrado');
} finally {
  await stop();
}
