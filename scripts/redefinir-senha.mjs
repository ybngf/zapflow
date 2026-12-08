// Redefine a senha de um admin do ZapFlow direto no banco desta máquina.
// Para quem esqueceu a senha: só funciona com acesso ao computador/servidor onde o ZapFlow roda.
// Uso: npm run redefinir-senha            (pergunta a conta e a senha nova, sem mostrar na tela)
//      npm run redefinir-senha -- email@exemplo.com
// Todas as sessões abertas são encerradas: é preciso entrar de novo em todos os aparelhos.
import readline from 'node:readline';
import { uid } from '../server/db.mjs';
import { redeDb, migrarLoginParaRede } from '../server/rede.mjs';
import { hashPassword, validatePasswordStrength } from '../server/auth-security.mjs';

// Um leitor só para o script inteiro (vários leitores perdem linhas quando a entrada vem por pipe).
const tty = Boolean(process.stdin.isTTY);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: tty });
const lines = rl[Symbol.asyncIterator]();
let muted = false;
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = (s) => {
  if (!muted) write(s);
};

async function ask(question, { hidden = false } = {}) {
  process.stdout.write(question);
  muted = hidden && tty; // não mostra a senha digitada
  const { value, done } = await lines.next();
  muted = false;
  if (hidden && tty) process.stdout.write('\n');
  return done ? '' : String(value).trim();
}

function finish(code = 0) {
  rl.close();
  process.exit(code);
}

// As contas moram no banco da rede (data/rede.sqlite), o mesmo que o login lê.
// Numa instalação antiga que ainda não subiu o servidor, copia as contas para lá primeiro.
migrarLoginParaRede();
const users = redeDb.prepare('SELECT id, name, email FROM auth_users ORDER BY created_at').all();
if (!users.length) {
  console.log('Ainda não existe conta neste ZapFlow. Abra o painel no navegador para criar a primeira.');
  finish(0);
}

console.log('Contas deste ZapFlow:');
users.forEach((u, i) => console.log(`  ${i + 1}. ${u.email} (${u.name})`));

let user = null;
const wanted = String(process.argv[2] || '').trim().toLowerCase();
if (wanted) {
  user = users.find((u) => u.email.toLowerCase() === wanted);
  if (!user) {
    console.error(`Não achei a conta ${wanted}.`);
    finish(1);
  }
} else if (users.length === 1) {
  user = users[0];
} else {
  const n = Number(await ask('Número da conta: '));
  user = users[n - 1];
  if (!user) {
    console.error('Número inválido.');
    finish(1);
  }
}

console.log(`\nNova senha para ${user.email} (pelo menos 8 caracteres, com letra e número).`);
const password = await ask('Senha nova: ', { hidden: true });
const err = validatePasswordStrength(password);
if (err) {
  console.error(err);
  finish(1);
}
const again = await ask('Repita a senha: ', { hidden: true });
if (again !== password) {
  console.error('As senhas não são iguais. Nada foi alterado.');
  finish(1);
}

const now = new Date().toISOString();
redeDb.prepare('UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(password), now, user.id);
const { changes } = redeDb.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(user.id);
redeDb.prepare('INSERT INTO auth_audit_log (id, event, email, ip, user_agent, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
  uid('aud'),
  'password_reset_local',
  user.email,
  'local',
  'scripts/redefinir-senha.mjs',
  `Senha redefinida no terminal; ${changes} sessão(ões) encerrada(s)`,
  now
);

console.log(`\n✅ Senha de ${user.email} alterada. Entre de novo com ela (no computador e no celular).`);
finish(0);
