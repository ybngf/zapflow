// Sobe o servidor de verdade numa porta livre, com banco em memória, e devolve
// um `api()` já autenticado como admin. Para testar rotas HTTP.
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

// `perfilDaEmpresa`: vai junto na criação da conta, como na instalação de verdade.
export async function startTestServer({ guardarTerminal = false, env = {}, perfilDaEmpresa } = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, NODE_ENV: 'test', ZAPFLOW_TEST_MEMORY: '1', PORT: String(port), HOST: '127.0.0.1', ...env },
    stdio: ['ignore', 'ignore', guardarTerminal ? 'pipe' : 'inherit'],
  });
  const stop = () => child.kill();
  // Com guardarTerminal, o que o servidor escreve no stderr fica em `terminal()` (e continua aparecendo).
  let saida = '';
  if (guardarTerminal) {
    child.stderr.on('data', (b) => {
      saida += b;
      process.stderr.write(b);
    });
  }
  const terminal = () => saida;

  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    if (i > 100) {
      stop();
      throw new Error('Servidor de teste não subiu.');
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  // Um "navegador": guarda os próprios cookies (sessão e unidade escolhida).
  const novoCliente = () => {
    const jar = new Map();
    const cliente = async (p, { method = 'GET', body, headers = {}, signal } = {}) => {
      const res = await fetch(`${base}${p}`, {
        method,
        signal,
        headers: { 'Content-Type': 'application/json', Origin: base, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie?.() || []) {
        const [par] = c.split(';');
        const i = par.indexOf('=');
        jar.set(par.slice(0, i), par.slice(i + 1));
      }
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json, text };
    };
    cliente.entrar = (email, password) => cliente('/api/auth/login', { method: 'POST', body: { email, password } });
    cliente.cookies = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    return cliente;
  };
  const api = novoCliente();

  const admin = { name: 'Admin Teste', email: 'admin@teste.local', password: 'SenhaForte123' };
  await api('/api/auth/setup', { method: 'POST', body: perfilDaEmpresa ? { ...admin, companyProfile: perfilDaEmpresa } : admin });
  if ((await api('/api/auth/status')).json?.authenticated !== true) await api.entrar(admin.email, admin.password);

  // Resposta HTTP crua (para conferir cabeçalhos), com a sessão do admin.
  const raw = (p) => fetch(`${base}${p}`, { headers: { Cookie: api.cookies(), Origin: base } });

  return { api, raw, base, stop, novoCliente, terminal };
}
