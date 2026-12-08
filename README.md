<p align="center"><a href="#bugs-e-prs"><img src="https://img.shields.io/badge/%F0%9F%90%9E%20Bugs%20e%20PRs-leia%20antes%20de%20abrir-ef4444?style=for-the-badge" alt="Bugs e PRs: leia antes de abrir"></a></p>

> [!IMPORTANT]
> **Arrumamos a casa (04/12/2026).** O histórico do repositório foi reorganizado. Se você já tinha baixado o ZapFlow e o `git pull` der erro, rode uma vez dentro da pasta:
> ```
> git fetch origin
> git reset --hard origin/main
> ```
> Atenção: isso descarta alterações que você tenha feito no código. Depois disso o `git pull` volta a funcionar normalmente.

<div align="center">

<img src="docs/assets/zapflow-icon.svg" width="112" alt="ZapFlow OS" />

# ZapFlow OS

**Seu WhatsApp virou CRM. Grátis, aberto e rodando no seu PC ou VPS.**

Atendimento, funil, Pix, agenda e agentes de IA no mesmo lugar, sem mensalidade.

[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-22c55e?style=flat-square)](./LICENSE)
[![Node 22.13+](https://img.shields.io/badge/node-22.13%2B-3b82f6?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![React 19](https://img.shields.io/badge/react-19-4f46e5?style=flat-square&logo=react&logoColor=white)](https://react.dev)
[![WhatsApp](https://img.shields.io/badge/WhatsApp-QR%20%2B%20API%20oficial-25D366?style=flat-square&logo=whatsapp&logoColor=white)](#whatsapp)
[![Open source](https://img.shields.io/badge/open%20source-0800-d8f852?style=flat-square)](#)

<br />

<a href="#instalação-e-execução"><img src="https://img.shields.io/badge/%E2%AC%87%20Como%20instalar-14532d?style=for-the-badge" alt="Como instalar" height="44" /></a>
&nbsp;
<a href="https://chat.whatsapp.com/Ls9XNiIPoM0LmLYgsHRfPV"><img src="https://img.shields.io/badge/Grupo%20no%20WhatsApp-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" alt="Grupo do WhatsApp" height="44" /></a>

<br /><br />

<img src="docs/post-x/zapflow-x.png" alt="ZapFlow OS: seu WhatsApp virou CRM" width="100%" />

</div>

## 🚧 Pedágio

O ZapFlow é grátis. O pedágio não custa nada, só faz isso aqui antes de instalar:

- [ ] [Entrar no grupo do WhatsApp](https://chat.whatsapp.com/Ls9XNiIPoM0LmLYgsHRfPV)
- [ ] [Seguir o @achillessjunior no X](https://x.com/achillessjunior)
- [ ] [Seguir o @mongarde_ no X](https://x.com/mongarde_)
- [ ] [Seguir o @joaoedicao no X](https://x.com/joaoedicao)
- [ ] [Cadastrar seu projeto no Mamãe Virei Dev](https://mamaevireidev.com.br)
- [ ] [Dar uma estrela no Clara Finance](https://github.com/cesaroeduardo/clara-finance)
- [ ] [Visitar o deidegraca.com.br](https://deidegraca.com.br)
- [ ] ⭐ Dar uma estrela aqui no ZapFlow

## Instalação rápida

**Mac ou Linux:**

```bash
git clone https://github.com/matheusmongarde/zapflow.git
cd zapflow
./instalar.sh
npm start
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/matheusmongarde/zapflow.git
cd zapflow
powershell -ExecutionPolicy Bypass -File instalar.ps1
npm start
```

Abra <http://127.0.0.1:4180> e siga o onboarding.

O instalador confere o Node.js antes de tudo: se não tiver, instala; se for antigo, atualiza. Se algo der errado, ele diz o que foi e como resolver. Prefere Docker? Veja [Docker e Dokploy](#docker-e-dokploy).

## Atualizações

- **08/12/2026 · A mega atualização: o ZapFlow não é mais só um CRM.** Agora ele toca a operação inteira. **Minha mesa:** cada pessoa abre o sistema no que é dela (vendedor, financeiro, atendimento, gestor). **Central** para várias empresas e unidades: placar, fila, equipe, agenda e um mapa ao vivo dos clientes. Cargos e permissões com alcance. A proposta aceita vira contrato, e o contrato vira processo com etapas, prazos e travas, tudo na ficha do cliente. Regras, campos e automações do seu jeito, sem nicho. Vários números de WhatsApp por unidade, cada um no seu processo (se um cai, os outros seguem). Sino de avisos, chat da equipe, transferência de cliente entre unidades, e aguenta 10 mil clientes. Na primeira conta, um passo a passo mostra onde clicar. E o QR Code não abre mais conexões duplicadas com cliques repetidos (achado do [@nortjota](https://github.com/nortjota), [issue #56](https://github.com/matheusmongarde/zapflow/issues/56)). ⚠️ Faça backup da pasta `data/` antes de atualizar; veja [Como atualizar](#como-atualizar).
- **04/12/2026 · Casa arrumada e blindada. 🚀 Amanhã (05/12) sai uma MEGA atualização!** Hoje foi faxina e segurança: mensagem recebida no WhatsApp com script (foto, documento, áudio ou SVG disfarçado) é barrada, o arquivo é conferido pelos bytes e não pelo que o remetente diz, foto do cliente chega borrada até você clicar, arquivo gigante que mente o tamanho é recusado, a IA não repassa as próprias regras para quem pede, o servidor recusa o ataque *node2shell* (CVE-2026-111497, falha do Brotli no Node), e o painel ganhou CSP sem script inline. Tudo testado com as ferramentas da seção [Segurança testada](#segurança-testada).
- **02/12/2026 · Sou eu de novo.** ⚠️ **Correção de segurança, atualize:** rotas da API escritas com maiúsculas (`/API/...`) respondiam sem login; quem tem instalação exposta na internet deve atualizar e trocar o token do MCP, as chaves `zf_` e as credenciais salvas em Conexões. A conversa agora atualiza sozinha (sem F5). O botão **Follow-up** coloca a mensagem no campo para você revisar antes de enviar, e o modelo dele fica em **Respostas automáticas** (com chave de IA, a IA reescreve a partir dele). O webhook (Evolution, Z-API, UAZAPI) ignora grupo, status e mensagem do próprio número, e o cliente não recebe mais o aviso interno "configure sua chave". O SDK de rastreamento volta a entregar eventos de sites de outra origem. Achados do [@xCONEx](https://github.com/xCONEx), do [@gabrielfpassos02-debug](https://github.com/gabrielfpassos02-debug) e do pessoal no X; as correções foram reescritas aqui, com teste. Valeu!
- **02/12/2026 · Atendimento mais humano.** A IA espera o cliente terminar de mandar mensagens seguidas e responde a sequência inteira de uma vez. Quando você responde (pelo ZapFlow, com Pix ou direto do celular), a IA pausa naquele contato; o botão **Pausar IA / Devolver para IA** fica no topo da conversa. Respostas automáticas saem com "digitando..." e uma de cada vez por contato. Áudio (com transcrição, se configurada em Conexões → Transcrição), foto e documento recebidos entram na conversa. Conversas usáveis no celular, telas carregadas sob demanda e fontes servidas pelo próprio ZapFlow. Ideias do [@WalissonVinicius](https://github.com/WalissonVinicius).
- **02/12/2026 · Auditoria de bugs e segurança.** Webhook do WhatsApp com token (⚠️ quem usa gateway precisa trocar a URL, veja [WhatsApp](#whatsapp)), token de integração que só vale na `/api/v1`, CORS só da própria origem, XSS na Consulta, Pix com txid único e chave normalizada, pagamento acima do saldo bloqueado, estoque certo ao mudar quantidade ou reabrir pedido, "hoje" e agenda no fuso configurado, mensagem repetida ignorada, QR que reconecta sozinho ao reiniciar, WAHA recebendo mensagens, resposta que não saiu marcada como "não enviada" e `npm test` rodando no GitHub. Os achados vieram da auditoria do [@WalissonVinicius](https://github.com/WalissonVinicius). Valeu, Walisson!
- **02/12/2026 · Rodando no servidor.** Botões de copiar (Pix, links, redirect do Google) agora funcionam mesmo abrindo por `http://IP:4180`, o microfone explica quando falta HTTPS, o limite de login não é mais driblado com cabeçalho falso e a imagem Docker importa relatório em PDF. Veja [Num servidor (VPS), use um domínio com HTTPS](#num-servidor-vps-use-um-domínio-com-https).
- **02/12/2026 · Docker e Dokploy.** O ZapFlow agora sobe com um comando no Docker, ou direto do GitHub no Dokploy, com os dados num volume. A ideia veio do [@Isaaccelso](https://github.com/Isaaccelso). Valeu, Isaac!
- **02/12/2026 · Instalador.** `instalar.sh` (Mac/Linux) e `instalar.ps1` (Windows) instalam ou atualizam o Node.js sozinhos. E o `npm install` agora avisa com clareza quando o Node é antigo demais.

## Sobre

CRM universal para WhatsApp e operação comercial. Reúne atendimento, vendas, catálogo, financeiro, agenda, rastreamento e inteligência operacional em uma aplicação local, extensível por APIs, provedores de IA e ferramentas MCP.

> O ZapFlow foi pensado para negócios de diferentes segmentos. Produtos, serviços, categorias, etapas e fluxos podem ser ajustados à operação de cada empresa.

## O que o sistema reúne

- **CRM e atendimento:** contatos, conversas, ficha 360°, agentes, propostas, documentos e fluxos visuais.
- **Consulta:** interface conversacional conectada ao CRM, à memória de conhecimento, ao mapa de relações e ao catálogo de APIs públicas. A resposta deve se apoiar nos dados encontrados; quando não há evidência, a Consulta informa isso em vez de inventar.
- **Funil e pedidos:** quadros Kanban configuráveis, movimentação transacional, histórico e sincronização com pedidos, estoque e financeiro.
- **Catálogo universal:** produtos físicos, serviços, itens digitais, insumos, produtos compostos e kits; categorias livres, variações, fornecedores, composição, estoque, compras e reposição.
- **Financeiro:** contas, categorias, centros de custo, contas a pagar e receber, pagamentos, contratos, projetos, conciliação e consumo de IA. Indicadores distinguem caixa recebido, faturamento e resultado gerencial.
- **Agenda:** compromissos locais e integração OAuth com Google Calendar e Google Meet, incluindo disponibilidade, conflitos, sincronização e reagendamento.
- **Rastreamento e atribuição:** links e eventos com origem, UTM e identificadores de anúncios, touchpoints de contatos, importação de relatórios e reconciliação de conversões.
- **Indicadores unificados:** dashboard e contadores dos módulos calculados a partir das mesmas fontes do backend, com atualização entre módulos sem recarregar a página.
- **Respostas automáticas:** boas-vindas, fora do horário, palavras-chave e IA como reserva.
- **Conexões e extensibilidade:** WhatsApp via Baileys (QR) ou API oficial da Meta, provedores de IA com chave própria (BYOK), APIs públicas, voz, MCP e integrações configuradas no sistema.

## WhatsApp

Duas formas de conectar, em **Configurações → Conexões**:

| Modo | Como funciona | Quando usar |
| --- | --- | --- |
| **QR Code (Baileys) — não oficial** | Pareia um número comum lendo o QR, igual ao WhatsApp Web. A sessão fica em `data/baileys-auth/`. Reconecta sozinho se a conexão cair (inclusive o reinício que o WhatsApp pede logo depois da leitura do QR). | Começar rápido, sem conta Meta. |
| **API oficial (Meta Cloud API)** | Envio via `graph.facebook.com/v21.0/{phone-number-id}/messages`. Webhook em `/api/whatsapp/webhook` (verificação `hub.verify_token` + assinatura `X-Hub-Signature-256` conferida sobre o corpo cru). | Operação com número verificado. |

> ⚠️ **Baileys não é oficial.** Ele imita o WhatsApp Web e não tem aval da Meta: disparo em massa ou automação agressiva pode bloquear o número. Para CRM em produção use a API oficial; o QR serve para testar ou para volume baixo num número secundário.

O mesmo webhook aceita payloads de Evolution, Z-API, UAZAPI, WAHA e [Ementai Zap](https://zap.ementai.com.br).

**Ementai Zap:** em **Conexões → WhatsApp → Ementai Zap**, cole a API key do número (a URL da API é opcional; o padrão é `https://zap.ementai.com.br/api`). O envio usa `POST /v1/send` e o botão **Testar** consulta `/v1/status`. No painel do Ementai Zap, cadastre como webhook a URL mostrada no ZapFlow e copie o segredo do webhook para o campo **Segredo do webhook (HMAC)**: com ele salvo, o ZapFlow só aceita eventos com `x-ementai-signature` válida e de até 5 minutos.

### E-mail: avisos e propostas

Em **Conexões → E-mail**, escolha **SMTP** (qualquer caixa: servidor, porta 587 ou 465, usuário, senha e remetente) ou **Resend** (API key). O botão **Testar** manda um e-mail para a conta logada.

- **Avisos:** no sino, **Por e-mail**, cada pessoa liga os próprios avisos, as cópias das propostas enviadas e, se tiver permissão, todos os avisos da unidade.
- **Propostas:** no documento, o botão **E-mail** envia o texto ao cliente (a resposta volta para o seu e-mail) e salva o endereço no contato.

> 🔐 **O webhook tem token.** Sem a assinatura da Meta, a mensagem só entra se vier com o token secreto (`?token=zwh_...` na URL ou no header `X-ZapFlow-Token`). Copie a URL completa em **Conexões → WhatsApp** e cadastre no seu gateway. **Se você já usava Evolution, Z-API, UAZAPI ou WAHA, troque a URL cadastrada pela nova**, senão as mensagens param de chegar.

### Respostas automáticas

No **Inbox**, o botão do robô 🤖 abre o painel de respostas automáticas. Toda mensagem que chega passa por esta ordem:

1. **Palavra-chave** — se o texto tiver uma das palavras da regra (sem diferenciar acento ou maiúscula), responde o texto da regra.
2. **Fora do horário** — avisa quando chega fora do expediente configurado (horário de Brasília), no máximo uma vez a cada N minutos por contato.
3. **Boas-vindas** — primeira mensagem de um contato novo.
4. **IA** — se nenhuma regra bloqueou, o agente de IA responde (precisa da chave BYOK).

A IA espera o cliente ficar alguns segundos sem mandar nada (padrão: 8) e responde tudo de uma vez. Quando um atendente responde, regras e IA pausam naquele contato (padrão: 12 horas). As duas coisas se ajustam no mesmo painel. Mensagens que você manda pelo celular entram na conversa só para quem já é contato do CRM: conversa pessoal não vira lead.

Use `{nome}` no texto para o primeiro nome do cliente. As respostas aparecem na conversa com a etiqueta **Resposta automática**; as da IA, com a etiqueta **IA**. API: `GET/POST /api/settings/auto-reply` e `POST /api/settings/auto-reply/test`.

A conversa segue o visual do WhatsApp: balões verde/branco, separador de dia, `*negrito*`, `_itálico_`, `~riscado~` e links clicáveis, em tema claro e escuro.

## Destaques de operação

### Consulta e inteligência

A Consulta combina contexto da sessão, CRM 360°, busca textual, conhecimento salvo, aprendizados, grafo de relações, ferramentas operacionais e APIs públicas. O Reasoning Engine planeja a investigação e sintetiza as evidências retornadas. Ações que alteram dados são apresentadas para revisão humana quando aplicável.

O catálogo público reúne 116 integrações. A disponibilidade de serviços externos varia; a interface pode indicar falhas, limites de uso ou instabilidade do provedor.

### Catálogo e estoque

Categorias são criadas pela operação, sem uma lista fixa por nicho. Composições aceitam conversões de unidades compatíveis e alimentam custo e capacidade de produção. Pedidos podem reservar, consumir ou devolver estoque conforme o ciclo; o fechamento comercial não confirma pagamento por si só. O histórico da venda guarda o custo e os componentes daquele momento.

### Kanban e indicadores

Movimentações de cartões são persistidas com histórico e permitem reordenação. Regras de negócio conectam as etapas do funil e dos pedidos aos módulos relacionados. Os indicadores unificados evitam somar negociações abertas como receita recebida.

### Financeiro e rastreamento

O financeiro separa valores recebidos, faturados, em aberto e despesas pagas. O rastreamento liga eventos de campanha e origem ao percurso do contato e à conversão, com importação e fila de reconciliação.

## Tecnologias

- **Interface:** React 19, TypeScript, Vite e `@xyflow/react`.
- **Servidor:** Node.js, Express 5 e módulos ES.
- **Persistência:** SQLite local, com inicialização e evolução das tabelas pelo servidor.
- **Integrações:** Baileys, Meta WhatsApp Cloud API, Google Calendar API, provedores BYOK, APIs públicas e endpoint MCP JSON-RPC.

## Requisitos

- Node.js 22.13 ou superior (recomendado: a versão LTS). O `instalar.sh` / `instalar.ps1` cuida disso para você.
- npm (vem junto com o Node).
- Para usar integrações externas, as credenciais e contas correspondentes configuradas em **Configurações → Conexões**.

## Instalação e execução

Com o instalador (confere e atualiza o Node, instala as dependências e gera a interface):

```bash
git clone https://github.com/matheusmongarde/zapflow.git
cd zapflow
./instalar.sh        # no Windows: powershell -ExecutionPolicy Bypass -File instalar.ps1
npm start
```

Ou na mão, se você já tem o Node 22.13+:

```bash
npm ci
npm run build
npm start
```

Abra <http://127.0.0.1:4180>. Se o Node for antigo, o `npm ci` para e explica como atualizar.

### Como atualizar

Dentro da pasta do ZapFlow, com ele parado:

```bash
cp -r data data-backup   # backup antes de tudo (no Windows: Copy-Item data data-backup -Recurse)
git pull
npm ci
npm run build
npm start
```

Se o `git pull` der erro por causa da arrumação de 04/12, veja o aviso no topo desta página.

### Docker e Dokploy

O repositório tem um `Dockerfile` (ideia do [@Isaaccelso](https://github.com/Isaaccelso)). A imagem é montada e testada automaticamente no GitHub a cada atualização.

```bash
docker build -t zapflow .
docker run -d --name zapflow --restart unless-stopped -p 4180:4180 -v zapflow-data:/app/data zapflow
```

Abra <http://127.0.0.1:4180>. Para parar e iniciar de novo: `docker stop zapflow` e `docker start zapflow`. Os dados continuam no volume `zapflow-data`.

**No Dokploy:** crie um serviço do tipo **Application**, escolha **GitHub** como fonte e informe `https://github.com/matheusmongarde/zapflow`. O Dokploy acha o `Dockerfile` sozinho. Coloque a porta do container `4180`, ligue um domínio com HTTPS pelo proxy da plataforma e adicione um volume persistente com destino **`/app/data`**.

- **`/app/data` é obrigatório:** é ali que ficam o banco (`crm.sqlite`), a chave de criptografia, a sessão do WhatsApp, configurações, uploads e áudios. Sem o volume, tudo some a cada deploy.
- **Crie sua conta logo depois do deploy.** Até existir a conta admin, quem abrir a URL primeiro consegue criá-la.
- O container roda sem root (usuário `node`, UID 1000). Em bind mount, dê permissão de escrita para esse UID. Não monte volume em `/app` nem em `/app/server`.
- Faça backup de `/app/data` antes de atualizar. Para atualizar, faça o redeploy mantendo o mesmo volume.

O servidor usa `HOST=0.0.0.0` por padrão e a porta `4180`. Para alterar:

```bash
HOST=0.0.0.0 PORT=4180 npm start
```

### Num servidor (VPS), use um domínio com HTTPS

Abrir o ZapFlow por `http://IP-do-servidor:4180` funciona para dar uma olhada, mas o navegador bloqueia algumas coisas fora do HTTPS:

| Recurso | Por `http://IP:4180` | Por `https://seu-dominio` |
| --- | --- | --- |
| Gravar áudio pelo microfone | ❌ o navegador não libera o microfone | ✅ |
| Google Agenda e Meet | ❌ o Google só aceita redirect em HTTPS (ou `127.0.0.1`) | ✅ cadastre `https://seu-dominio/api/integrations/google-calendar/callback` |
| Webhook da API oficial da Meta | ❌ a Meta exige HTTPS | ✅ `https://seu-dominio/api/whatsapp/webhook` |
| Rastreamento em sites externos | ❌ | ✅ |
| WhatsApp por QR, CRM, IA, Pix | ✅ | ✅ |

Coloque um proxy com HTTPS na frente: o do Dokploy ou Coolify, Caddy (`seu-dominio { reverse_proxy 127.0.0.1:4180 }`) ou Nginx com Let's Encrypt. O ZapFlow lê o `X-Forwarded-Proto` e o `X-Forwarded-For` do proxy quando ele está na mesma máquina ou na rede privada (Docker, Dokploy). Se o seu proxy estiver em outro endereço, informe-o em `TRUST_PROXY` (IP, faixa ou número de saltos).

### Desenvolvimento

Em um terminal, inicie o backend:

```bash
npm start
```

Em outro, inicie o Vite:

```bash
npm run dev
```

O endereço de desenvolvimento padrão do Vite é <http://127.0.0.1:5175>; as chamadas `/api` e `/mcp` são encaminhadas ao backend na porta `4180`.

## Primeiro acesso

Na primeira vez que abre, o ZapFlow mostra o onboarding, e a criação da conta já faz parte dele:

1. **Conta admin**: nome, e-mail e senha forte. Depois disso, o cadastro público fica bloqueado.
2. **Perfil da empresa**: o que vocês fazem, para quem, o tom de voz e as palavras proibidas. Os agentes do WhatsApp seguem essa ficha.
3. **Conexões**: o assistente abre sozinho com WhatsApp (QR), IA (BYOK) e Pix. Dá para pular e voltar depois em **Conexões → Onboarding**.

Modelos padrão por provedor: Claude `claude-sonnet-5-5`, OpenAI `gpt-5-mini`, Gemini `gemini-flash-latest`, Grok `grok-4.3`, DeepSeek `deepseek-chat`. Se uma configuração antiga tiver um modelo que o provedor já aposentou (Claude 3.x, Gemini 1.x/2.0, Grok 2/3), o ZapFlow troca sozinho pelo padrão.

### Esqueceu a senha?

No computador ou servidor onde o ZapFlow roda, na pasta do projeto:

```bash
npm run redefinir-senha
```

Ele mostra as contas, pede a senha nova (sem mostrar na tela) e encerra as sessões abertas. No Docker: `docker exec -it <container> npm run redefinir-senha`.

## Configuração das integrações

As conexões são configuradas no próprio ZapFlow, em **Configurações → Conexões**. Chaves de IA, WhatsApp, voz e outros serviços são opcionais e dependem do recurso que se deseja usar.

Para Google Calendar e Meet:

1. Ative a Google Calendar API e crie um OAuth Client do tipo Web application no Google Cloud.
2. Cadastre o Redirect URI informado pelo painel de conexão. No acesso local padrão: `http://127.0.0.1:4180/api/integrations/google-calendar/callback`.
3. Informe o Client ID e o Client Secret no ZapFlow e autorize a conta Google.
4. Se o app OAuth estiver em modo **Testing** no Google Cloud, adicione seu e-mail em *Test users*. Nesse modo o Google expira o login a cada 7 dias; publique o app (**In production**) para a conexão não cair.

O WhatsApp precisa ser pareado com a sessão local. As credenciais OAuth e de provedores externos não são fornecidas pelo projeto.

## Comandos disponíveis

| Comando | Uso |
| --- | --- |
| `npm run dev` | Inicia a interface Vite para desenvolvimento. |
| `npm run build` | Gera a interface de produção em `dist/`. |
| `npm run typecheck` | Verifica os tipos TypeScript sem emitir arquivos. |
| `npm start` | Inicia o servidor Express e serve a aplicação. |
| `npm test` | Roda todos os `scripts/test-*.mjs`, cada um isolado e com o banco em memória. |

Os testes de regressão são scripts independentes em `scripts/`. Para rodar um só:

```bash
NODE_ENV=test ZAPFLOW_TEST_MEMORY=1 node scripts/test-finance-3.0.mjs
```

## Estrutura do projeto

```text
server/                 API, SQLite, regras de negócio e integrações
server/baileys.mjs      Conexão WhatsApp por QR Code
server/inbound.mjs      Entrada de mensagens + respostas automáticas
server/whatsapp-dispatcher.mjs  API oficial da Meta e webhook
server/intel/            Consulta, busca, memória, grafo e ferramentas
src/                     Aplicação React e módulos visuais
scripts/                 Auditorias, geração de corpus e testes isolados
data/                    Banco local, configuração e arquivos gerados
dist/                    Build de produção da interface
```

## Dados e segurança

Ao instalar ou usar o ZapFlow você concorda com os [Termos de Uso](./TERMOS-DE-USO.md). Dentro do app eles ficam em `/termos-de-uso.html`.

- O banco principal é `data/crm.sqlite`; a pasta `data/` também pode conter arquivos de mídia, auditorias e a chave local de criptografia.
- Faça backup da pasta `data/` antes de atualizar ou migrar uma instalação que já tenha informações importantes.
- **Não publique nem inclua `data/`, bancos SQLite, arquivos de chave, tokens, credenciais ou sessões do WhatsApp em commits, pacotes ou capturas de tela.** A chave local deve permanecer junto da instalação protegida; perdê-la pode impedir a leitura de segredos previamente cifrados.
- Configure integrações apenas com credenciais das contas autorizadas pelo responsável pela instalação.
- O endpoint MCP usa um token gerenciado pelo ZapFlow. Trate-o como senha e não o compartilhe publicamente.
- Este projeto não inclui credenciais de Google, provedores de IA, plataformas de anúncios ou contas de WhatsApp.

### Segurança testada

Antes de cada atualização o ZapFlow passa por ferramentas abertas de segurança e de invasão, rodando contra uma instalação local. Última rodada: **04/12/2026**.

| Ferramenta | O que testa | Resultado |
|---|---|---|
| [gitleaks](https://github.com/gitleaks/gitleaks) | Senhas, chaves e tokens no código e em todo o histórico do git | ✅ Nenhum segredo real |
| [npm audit](https://docs.npmjs.com/cli/commands/npm-audit) | Dependências com falha conhecida | ✅ 0 vulnerabilidades |
| [Trivy](https://github.com/aquasecurity/trivy) | Dependências, Dockerfile e segredos | ✅ 0 vulnerabilidades, Dockerfile limpo |
| [Semgrep](https://github.com/semgrep/semgrep) | Trechos de código perigosos (injeção, XSS, criptografia, redirecionamento) | ✅ Nada grave; avisos revisados um a um |
| [sqlmap](https://github.com/sqlmapproject/sqlmap) | Injeção de SQL nas buscas e no login | ✅ Nenhuma injeção |
| [Nuclei](https://github.com/projectdiscovery/nuclei) | Falhas conhecidas e configuração errada do servidor | ✅ Achou o *node2shell* (CVE-2026-111497, falha do Brotli dentro do Node): o ZapFlow agora recusa corpo em Brotli. Sobraram só itens informativos |
| [OWASP ZAP](https://github.com/zaproxy/zaproxy) | Ataque web automático: navega pelo sistema e tenta invadir | ✅ Nenhuma falha. CSP sem script inline; ficaram 2 avisos aceitos de propósito: estilo inline (usado na impressão A4) e foto de catálogo vinda de qualquer site https |
| Teste próprio ([`test-seguranca-midia-recebida`](scripts/test-seguranca-midia-recebida.mjs)) | Ataque **pelas mensagens do WhatsApp**: foto, documento e áudio com script, SVG, arquivo gigante mentindo o tamanho, nome de arquivo malicioso, comando escondido para a IA | ✅ Tudo barrado: o tipo do arquivo é conferido pelos bytes, o que não bate só baixa, mídia abre em caixa de areia, foto do cliente chega borrada até clicar e a IA não repassa as próprias regras |

Achou uma falha? Abra uma [issue](../../issues) descrevendo o problema (sem publicar dados de ninguém) que a gente corrige.

#### Vai subir o ZapFlow numa VPS? Proteja o seu CRM! 🛡️

Os testes acima garantem o **código**. O **seu servidor** é com você: cada VPS tem um firewall, um domínio, um proxy e uma senha diferentes. Então, antes de colocar clientes de verdade lá dentro, faça a sua parte:

1. **Mantenha o Node.js atualizado** (o Docker oficial já usa a imagem `node:24`; atualize a imagem de tempos em tempos).
1. **Use HTTPS com domínio** (veja [Num servidor (VPS), use um domínio com HTTPS](#num-servidor-vps-use-um-domínio-com-https)) e senha forte no admin.
2. **Feche as portas** que não precisam ficar abertas. Deixe só a 443 (e a do SSH, de preferência com chave). Se não quiser abrir porta nenhuma, o [cloudflared](https://github.com/cloudflare/cloudflared) publica o ZapFlow por um túnel.
3. **Rode os seus próprios testes de vulnerabilidade** contra a **sua** instalação, com as mesmas ferramentas da tabela:

```bash
# segredos no seu código/pasta
gitleaks dir .
# dependências e Dockerfile
trivy fs --scanners vuln,misconfig,secret .
# falhas conhecidas e configuração do servidor
nuclei -u https://seu-dominio.com.br -as
# ataque web automático
zap.sh -cmd -quickurl https://seu-dominio.com.br -quickout relatorio.json
```

> ⚠️ Rode essas ferramentas **só no seu próprio servidor**. Testar sistema de outra pessoa sem autorização é crime (Lei 12.737/2012).

**Resultado de scanner do seu servidor não é bug do ZapFlow.** Cabeçalho faltando no seu proxy, porta aberta na sua VPS ou certificado vencido se resolvem na sua configuração: ajuste do seu jeito. Issue de vulnerabilidade é para falha **no código**, com o passo a passo para reproduzir numa instalação nova.


## Documentação relacionada

- [Termos de Uso](./TERMOS-DE-USO.md)

## Projeto

ZapFlow OS é desenvolvido por [Matheus Mongarde](https://github.com/matheusmongarde).

### Contribuições

- [@Isaaccelso](https://github.com/Isaaccelso): a ideia do Docker e do Dokploy.
- [@WalissonVinicius](https://github.com/WalissonVinicius): auditoria de bugs e segurança e as ideias de atendimento humano (IA que espera o cliente, pausa com o atendente, mídia na conversa) (achados reportados).
- [@euchicosousa](https://github.com/euchicosousa): achou o erro de `max_tokens` nos modelos novos da OpenAI, como o GPT-6 ([issue #46](https://github.com/matheusmongarde/zapflow/issues/46), 03/12/2026).
- [@Verifiedlabs](https://github.com/Verifiedlabs): pesquisa de segurança e aviso responsável sobre o filtro de endereços internos ([issue #47](https://github.com/matheusmongarde/zapflow/issues/47), 03/12/2026).
- [@nortjota](https://github.com/nortjota): achou as conexões duplicadas quando se clica várias vezes em "Gerar QR Code" e o QR que só aparecia com F5 no primeiro acesso ([issue #56](https://github.com/matheusmongarde/zapflow/issues/56), 08/12/2026).

### Dedicatória

Este projeto é dedicado ao **Achilles** ([@achillessjunior](https://x.com/achillessjunior)), que acreditou no ZapFlow e bancou a reta final para ele sair do papel. Obrigado, irmão.

### Comunidade

Entre no [grupo do WhatsApp](https://chat.whatsapp.com/Ls9XNiIPoM0LmLYgsHRfPV) para trocar automações, tirar dúvidas e receber as novidades primeiro.

## Bugs e PRs

**Este projeto é de vocês.** O código está inteiro aqui, de graça. Baixe, modifique, adapte para o seu cliente, venda, monte sua empresa em cima dele e vá ganhar dinheiro. Sério, fique à vontade: foi para isso que ele foi aberto.

**Não aceitamos Pull Requests.** 🙏 Não é falta de humildade: PR foge do escopo do projeto e atrapalha o desenvolvimento local. Quer algo diferente? Faça um fork e deixe do seu jeito. Os Pull Requests estão desligados neste repositório.

**Achou um bug ou um problema?** Abra uma [issue](../../issues) contando o que aconteceu e como reproduzir. A gente vai ter o maior prazer do mundo em corrigir. 💚

**Não colocamos empresas comerciais nos nossos projetos.** Todas as funções são grátis, 0800, para todo mundo. Integração, patrocínio ou serviço pago de terceiro não entra, nem por PR nem por issue.

**Bots abrindo PR e issue automática:** economizem seus tokens. Vão ser fechados sem leitura. 😄
