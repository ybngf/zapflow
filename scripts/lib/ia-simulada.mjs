// IA simulada no formato da API da Anthropic: nada sai da máquina. Guarda o que a IA recebeu.
import { setSetting } from '../../server/db.mjs';

export function ligarIaSimulada({ resposta = 'Oi! Posso te ajudar com isso.' } = {}) {
  const chamadas = [];
  const original = globalThis.fetch;
  setSetting('ai_config', { provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'sk-ant-teste-local', autoReply: true });
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return original(url, init);
    const body = JSON.parse(init.body);
    chamadas.push(body);
    return new Response(
      JSON.stringify({ id: `msg_teste_${chamadas.length}`, model: body.model, content: [{ type: 'text', text: typeof resposta === 'function' ? resposta(body) : resposta }], usage: { input_tokens: 10, output_tokens: 5 } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  return { chamadas, desligar: () => { globalThis.fetch = original; } };
}
