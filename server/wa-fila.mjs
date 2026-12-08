// Fila de envio do WhatsApp: sai uma mensagem por vez, com um intervalo
// variável entre uma e outra. Sem banco: é usada dentro do processo de cada número.
const SEND_GAP_MS = 1200; // intervalo mínimo entre duas mensagens
const SEND_GAP_JITTER_MS = 800; // + até isso, aleatório
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Executa as tarefas uma de cada vez, esperando gap() depois de cada uma. Uma falha não trava a fila. */
export function createSendQueue(gap = () => SEND_GAP_MS + Math.random() * SEND_GAP_JITTER_MS) {
  let tail = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.catch(() => {}).then(() => sleep(gap()));
    return run;
  };
}

/** Uma fila por conversa: o mesmo contato recebe uma de cada vez, mas um cliente não espera a fila de outro. */
export function filaPorConversa() {
  const filas = new Map();
  return (jid, tarefa) => {
    if (!filas.has(jid)) {
      if (filas.size > 500) filas.delete(filas.keys().next().value);
      filas.set(jid, createSendQueue());
    }
    return filas.get(jid)(tarefa);
  };
}
