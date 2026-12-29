# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projeto

MyCoin (repo `ContaAqui`): app de controle financeiro pessoal, sem build, sem bundler,
sem dependências locais e sem testes. Interface e textos em pt-BR — mantenha assim.

Dependências vêm de CDN no `<head>`: Chart.js 4.4.0, Font Awesome 6.4.0, Google Fonts.
`Chart` é global (script clássico); os módulos do app são ES modules.

## Executar

O app é servido pelo próprio Express (`app.js`), que entrega o front e a API na mesma
origem — é isso que faz o cookie de sessão funcionar sem CORS.

```bash
npm install
cp .env.example .env    # preencha MONGODB_URI e JWT_SECRET
npm run dev             # http://localhost:3000
```

Para um banco local em vez do Atlas:

```bash
docker run -d --name mycoin-mongo -p 27018:27017 mongo:7
# no .env: MONGODB_URI=mongodb://127.0.0.1:27018
```

Variáveis (as mesmas no `.env` local e no painel da Vercel): `MONGODB_URI`,
`JWT_SECRET` (≥16 caracteres) e `MONGODB_DB` (opcional, padrão `mycoin`).
**Nenhuma credencial entra no repositório** — o `.env` está no `.gitignore`.

`?demo=1` carrega dados de exemplo sem passar pelo servidor nem pelo login,
numa chave de localStorage separada (`financeiro_data_demo`), sem tocar nos dados reais (`financeiro_data`). Um selo no
cabeçalho indica o modo e linka de volta.

Não há lint nem suíte de testes. Validação é manual no navegador — e **sempre também em
largura de celular**, já que o layout é mobile-first (`#app` com `max-width:600px`). A
partir de 1024px, `desktop.css` faz o app ocupar a tela toda, com o menu fixo à esquerda
(`position:fixed`) e um conteúdo por linha, na largura toda; no Início, conta, total
guardado e ações ficam numa faixa alinhada pela base (`.home-topo`), sem virar cartões. O HTML segue a ordem do celular, e o desktop reposiciona: confira as duas larguras.

## Modelo de dados

Uma **conta única** (`state.account`) é de onde tudo entra e sai. Não existem orçamentos:
o schema 3 removeu `budgets` e `entryPool`. Fora da conta existem apenas **reservas**
(dinheiro guardado), cada uma com saldo próprio e meta opcional.

```
state = {
  schemaVersion: 6,
  profile: { name, color },          // color vira --accent em runtime
  account: 0,                        // saldo disponível
  transactions: [],
  reserves: [],                      // { id, name, color, currentBalance, goal }
  categories: [],
  cycleStartDay: 6,
  projecoes: {                       // planejamento, não movimenta saldo
    ciclos:   { 'AAAA-MM': { entradas, saidas } },
    reservas: { reserveId: { 'AAAA-MM': { guardar, resgatar } } },
  },
  provisoes: [],                     // { id, tipo, nome, valor, dia, categoryId, inicio, fim, ativo, ... }
  projetos: [],                      // { id, nome, cor, descricao, inicio, prazo, retornoEsperado, situacao, caixa, encerradoEm, kpisFinais }
}
```

Tipos de transação e o que cada um faz com o dinheiro:

| Tipo | Conta | Reserva |
|---|---|---|
| `ENTRY` | + | — |
| `EXPENSE` | − | — |
| `ALLOCATION` (guardar) | − | + (`toId`) |
| `RESERVE_RESCUE` (resgatar) | + | − (`fromId`) |
| `PROJ_APORTE` | − (ou reserva `reservaId`) | caixa do projeto + |
| `PROJ_RETORNO` | — | caixa do projeto + |
| `PROJ_SAIDA` | — | caixa do projeto − |
| `PROJ_RETIRADA` | + (ou reserva `reservaId`) | caixa do projeto − |

`historicalAdjustment: true` entra em histórico, cards e gráficos, mas **nunca** toca
saldo nenhum. Edição e exclusão ramificam nessa flag — preserve esse comportamento.

### Invariante central: saldos e log são redundantes

Os saldos (`state.account`, `reserve.currentBalance`) **não** são derivados de
`transactions`. Toda operação precisa mutar os dois lados de forma coerente, e toda
reversão (`deleteTransaction`, `updateTransaction`) precisa desfazer os dois. É onde os
bugs aparecem: ao mexer em fluxo de caixa, confira o par mutação-de-saldo +
push-de-transação. `demo-data.js` tem um `replayBalances()` que deriva os saldos do log —
é só para montar o exemplo, não é a fonte da verdade em runtime.

### Migração

Ao mudar a forma do state: incremente `SCHEMA_VERSION` **e** trate a versão antiga em
`migrateState()`, que roda no `loadState()` e na importação de JSON. A migração para v3
soma `entryPool + Σ budget.currentBalance` em `account` e descarta as alocações entre
orçamentos (elas não movem mais nada); o histórico de entradas e saídas é preservado.

`state` é reatribuído na carga e na importação, então outros módulos importam o binding
vivo (`import { state }`) e só `state.js` troca o valor, via `setState()`.

## Estrutura

```
app.js            servidor Express (é o handler da Vercel: module.exports = app)
server/           backend — db, auth e rotas
index.html        markup de todas as telas e modais (nada é criado do zero em runtime)
src/css/          base → layout → components → screens → goals → desktop (a ordem importa: cascata)
src/js/           módulos ES, carregados por src/js/main.js
```

| Módulo | Papel |
|---|---|
| `state.js` | o objeto `state`, localStorage, schema e migração |
| `utils.js` | `$`, formatação, `escapeHtml`, `showToast` |
| `cycle.js` | ciclo financeiro e rótulos de mês |
| `selectors.js` | derivações do state (agregados por ciclo, por categoria, progresso de meta) |
| `provisoes.js` | derivações do provisionamento (agenda, situação de dívida, vencimentos do ciclo) |
| `projetos.js` | derivações dos projetos (movimentos, KPIs, prazo, retorno previsto) |
| `ui-state.js` | seleções de interface (mês, reserva aberta, item em edição) |
| `regras.js` | **todas** as mutações de dinheiro, sem tela: rodam no navegador e no servidor (API) |
| `efeitos.js` | o que `aviso()`/`concluir()` fazem: toast e redesenho no navegador, resposta na API |
| `actions.js` | reexporta `regras.js`, liga os efeitos da tela e guarda o que só existe no front (ajuste histórico) |
| `theme.js` | tema claro/escuro/automático do aparelho |
| `charts.js` | tudo que fala com Chart.js, e a montagem dos dados dos mapas de blocos |
| `treemap.js` | o mapa de blocos (HTML puro, sem Chart.js) |
| `dropdown.js` | o select customizado (nenhum `<select>` nativo na interface) |
| `nav.js` | troca de tela (`showTab`) e os hooks por aba |
| `render.js` | DOM a partir do state |
| `modals.js` | ler/preencher campos de modal e chamar actions |
| `events.js` | wiring de listeners (`wireEvents()`) |
| `demo-data.js` | dados de exemplo do `?demo=1` |
| `api.js` | cliente HTTP da API |
| `auth-ui.js` | tela de login / criação de acesso |
| `api-ui.js` | aba API: acessos de API (criar, permissões, revogar, token mostrado uma vez) |
| `main.js` | `init()` |

## Backend

| Arquivo | Papel |
|---|---|
| `app.js` | Express: monta a API, serve o front e exporta o handler da Vercel |
| `server/env.js` | lê o `.env` local sem depender de pacote (na Vercel as vars já vêm do ambiente) |
| `server/db.js` | conexão Mongo com cache no `global` e criação dos índices |
| `server/auth.js` | bcrypt, JWT em cookie httpOnly e o middleware `exigirLogin` |
| `server/routes/auth.js` | `/api/auth` — status, setup, login, logout, troca de senha |
| `server/routes/state.js` | `/api/state` — lê e grava o state do usuário |
| `server/limites.js` | freio de força bruta e limite por IP, contados no Mongo |

Duas coleções, preparadas para vários usuários desde já:

```
users   { _id, username (único), passwordHash, createdAt, updatedAt }
states  { _id, userId (único), data, version, updatedAt }
```

`states.data` é **o mesmo JSON que o app usa em memória**, gravado sem transformação —
é isso que mantém a fidelidade e deixa o documento pequeno (o histórico real dá ~25 KB,
contra 16 MB por documento e 512 MB do plano gratuito). O servidor valida só a forma
mínima (`transactions` e `reserves` como listas) e o tamanho; ele não conhece as regras
de negócio, que continuam no front.

Com `CODIGO_CONVITE` definida, `/api/auth/register` exige o código e o front mostra o
campo (o `/status` informa `exigeConvite`). Sem a variável, o cadastro fica aberto — é o
comportamento de quem já está no ar. A unicidade do
`username` é garantida pelo índice único — checar antes e inserir depois abriria corrida
entre dois cadastros simultâneos. Conta nova nasce sem documento em `states`, então o
front cai no `defaultState()`.

**Nunca aproveite o localStorage para preencher uma conta recém-criada.** Existiu uma
importação automática assim, para migrar quem usava o app offline, e ela virou vazamento
quando o app passou a ser multiusuário: num aparelho compartilhado, a conta nova herdava
os dados de quem usou antes. Quem precisa trazer dados antigos usa a importação de
arquivo na aba Dados, e o logout chama `limparDadosLocais()` para não deixar resíduo.

### API v1 e MCP (agentes de IA)

| Arquivo | Papel |
|---|---|
| `server/tokens.js` | acessos de API: token `myc_`, hash SHA-256, validade, permissão, registro de uso |
| `server/routes/acessos.js` | `/api/acessos` — gestão dos acessos, **só com a sessão do navegador** |
| `server/operacoes.js` | **catálogo único** das operações: nome, descrição, campos, permissão e regra |
| `server/routes/v1.js` | `/api/v1` — REST gerada do catálogo (`GET /api/v1` lista tudo) |
| `server/mcp.js` | `/mcp` — MCP (JSON-RPC, Streamable HTTP sem estado) gerado do mesmo catálogo |
| `server/nucleo.js` | roda `regras.js` sobre o state do usuário e grava conferindo a `version` |

Operação nova = uma entrada em `OPERACOES`; REST e MCP saem dela. Escritas chamam as
regras do app, nunca mexem em saldo direto. Permissão: `ler`, `escrever` ou `excluir`
com `modulo` (lançamentos, reservas, provisoes, projetos, categorias); ferramenta que o
acesso não pode usar nem aparece no `tools/list`. Token só no `Authorization: Bearer`;
o banco guarda só o hash, e o token em claro aparece uma única vez na aba API. Cookie
não abre `/api/v1` nem `/mcp`, e token não abre `/api/acessos` nem `/api/auth`. A
`/mcp` recusa `Origin` de outro host. `api_usos` guarda as escritas por 90 dias.

Sem OAuth de propósito: o Claude Code (`--header`) e o conector personalizado do
claude.ai (Request headers: `Authorization: Bearer myc_...`) aceitam o token direto,
então o mesmo acesso da aba API serve para os dois. Se um cliente exigir OAuth um dia,
ele entra como mais uma forma de **emitir** um acesso em `api_tokens`, não como outro
caminho de autorização.

### Proteção contra abuso

Os limites ficam na coleção `limites` do Mongo (TTL em `expira`), **não** na memória:
na Vercel cada requisição pode cair numa instância diferente, e um contador em memória
não segurava nada. Login: 5 erros por usuário e 20 por IP em 15 min, com bloqueio que
dobra a cada repetição; cadastro: 5 por IP por dia; troca de senha: 5 erros. O bloqueio
é conferido **antes** do bcrypt, que é a parte cara. Usuário inexistente compara com
`HASH_FALSO`, para o tempo de resposta não revelar quais contas existem. Toda a `/api`
tem 300 chamadas por IP em 5 min (`limitarPorIp`), que falha aberto se o Mongo cair.
Corpo de requisição: 4 MB só em `/api/state`, 64 KB no resto. `/api/health` responde só
`ok`, e os cabeçalhos de segurança saem do Express e do `vercel.json`.

### Gravação e concorrência

O front não faz uma chamada por operação: `saveState()` agenda um PUT do state inteiro
(700 ms de debounce, mais um flush quando a aba é escondida). Cada gravação incrementa
`version`; se outro aparelho gravou no meio, o PUT volta 409 e o cliente recarrega do
servidor em vez de sobrescrever.

Servidor sem documento significa conta nova: o `loadState()` começa do
`defaultState()` e **não** lê o localStorage (ver a regra acima).

### Cuidados na Vercel

- O handler é `module.exports = app` em `app.js`, com `builds`/`routes` no `vercel.json`.
- Os estáticos **não** são servidos pela função: `index.html`, `src/**`, `sw.js`,
  `manifest.webmanifest` e os ícones são builds `@vercel/static`, resolvidos pelo
  `handle: filesystem` antes do fallback. Tentar entregá-los pelo Express (via
  `includeFiles`) já quebrou a produção uma vez: os módulos não entravam no bundle, o
  navegador recebia HTML onde esperava JavaScript e a tela ficava branca. Arquivo público
  novo precisa entrar nos `builds`.
- A conexão do Mongo fica em cache no `global` porque a mesma instância atende várias
  requisições; abrir um pool por invocação estoura o limite de conexões do Atlas.
- O Express **não** serve o diretório inteiro: só `/src` e uma lista fixa de ícones; todo
  o resto cai no `index.html`. É o que impede `.env`, `server/` e `.git/` de vazarem.

Regra que mantém isso navegável: **só `regras.js` muda dinheiro** (o resto importa de
`actions.js`, que a reexporta). `regras.js` não pode importar nada de tela (`render`,
`ui-state`, `$`, `showToast`): o servidor a carrega no Node por `server/nucleo.js`, que
troca o `state` global pelo do usuário com `setState()` e roda a regra **sem await no
meio**, para nenhuma requisição se intercalar. Recusa é `aviso(msg)`, sucesso é
`concluir(msg)`. `src/js/package.json` marca a pasta como ES module para o Node, e o
`TZ` do servidor é `America/Sao_Paulo`, porque ciclo e "hoje" dependem do fuso. `modals.js` lê o DOM e
delega; `render.js` só desenha. Actions validam, mostram toast em erro e retornam
`true`/`false` — o chamador usa o retorno para fechar o modal ou limpar os campos.

Há import circular entre `render.js`, `actions.js` e `modals.js`. É intencional e seguro
(só há chamadas em tempo de execução, nunca na avaliação do módulo). Não adicione código
de topo de módulo que chame funções importadas.

## PWA

`manifest.webmanifest` + `sw.js` na raiz tornam o app instalável. O painel "Aplicativo",
na aba Dados, chama `instalarApp()` (`src/js/pwa.js`), que dispara o prompt guardado do
`beforeinstallprompt`. Quando o prompt não existe (iPhone, ou navegador que não oferece),
o painel mostra o caminho manual e **esconde** o botão, em vez de deixar um botão inerte.

Duas regras do service worker:

1. **`/api` nunca é cacheado.** São dados financeiros, e servir uma resposta velha ali é
   pior do que falhar.
2. **Tudo da própria origem é rede-primeiro**, com o cache só como rede de segurança
   offline. Cache-primeiro para o código do app já quebrou a produção: depois de um
   deploy, o primeiro acesso rodava o JavaScript antigo junto com o HTML novo, e só um
   segundo recarregamento corrigia. CDN é a exceção — versiona na URL, então vai de cache.
   "Rede" precisa ser `fetch(..., { cache: 'no-cache' })`: um `fetch` simples passa pelo
   cache HTTP e, com `max-age` no `express.static`, devolvia JS de até 1 h atrás.

Ao mudar a estratégia de cache, suba o `VERSAO` em `sw.js` — o `activate` apaga os caches
que não começam com a versão atual.

## Projeções

`state.projecoes` guarda planejamento por ciclo: quanto se espera que entre e saia no
fluxo mensal, e quanto se pretende guardar e resgatar em cada reserva. **Não encosta em
saldo nenhum** — nem `account`, nem `currentBalance`. É só desenho de linha.

Nos gráficos, **sólido é o que aconteceu e tracejado é o que se planeja**; verde entra,
vermelho/laranja sai. Ciclo sem dado real recebe `null`, nunca zero: zero desenharia a
linha caindo ao chão no futuro, como se nada tivesse entrado, quando na verdade ainda não
aconteceu. As séries saem de `buildFlowSeries()` e `buildReserveFlowSeries()`, que unem
ciclos reais e projetados.

O editor (`abrirProjecaoFluxo` / `abrirProjecaoReserva`) lista o ciclo atual e os 11
seguintes, mais qualquer ciclo que já tenha projeção fora dessa janela — assim nada fica
sem como editar. Linha com todos os valores zerados é removida do mapa.

A meta da reserva continua separada, no botão Meta, e aparece no gráfico de metas.

## Provisionamento

`state.provisoes` registra o que já se sabe que vai entrar ou sair. Há três tipos:
`ENTRADA` (entrada prevista), `CONTA` (conta fixa) e `DIVIDA`. A dívida tem `modo`
`PARCELAS` (`parcelas`, `pagasAntes`) ou `SALDO` (`saldoInicial`, para cartão, em que o
valor muda). Criar, editar ou excluir uma provisão **não mexe em saldo nenhum**.

O dinheiro só se move em `pagarProvisao()` (`actions.js`), que passa por
`addEntry`/`addExpense` e marca a transação com `provisaoId` e `provisaoCiclo`. Não existe
registro separado de "pago": `provisoes.js` deriva tudo dessas transações (parcelas pagas,
saldo devedor, situação no ciclo). Por isso excluir o lançamento no histórico reabre a
parcela sozinho. Não guarde contador de pagas na provisão, porque ele ficaria fora de
sincronia com o log.

Do ciclo atual em diante, `provisionadoPorCiclo()` entra somado às projeções manuais na
linha prevista do fluxo mensal (`buildFlowSeries()`). O editor de projeções mostra o valor
provisionado de cada ciclo para que nada seja contado duas vezes.

## Projetos

`state.projetos` são investimentos simples com caixa próprio (plantação, criação,
reforma para vender, um CDI controlado à mão), sem taxa nem índice. `projeto.caixa` é
saldo como o da conta: os quatro movimentos `PROJ_*` (tabela acima) mudam os dois lados
junto com o push no log, por `efeitosMov()`/`conferir()` em `actions.js`, e editar ou
excluir um movimento desfaz pelos mesmos efeitos. O movimento de reserva usa `reservaId`,
**não** `toId`/`fromId`, para não entrar nas contas de guardar/resgatar nem ser apagado
por `deleteReserve()`.

Retorno e saída acontecem dentro do caixa: não aparecem no Histórico geral nem no fluxo
mensal pessoal (só `ENTRY`/`EXPENSE` entram lá). Aporte e retirada aparecem no Histórico.
Categorias com `escopo: 'PROJETO'` só existem no módulo; `getCategoriesByType()` as
esconde do resto do app, e os seletores de projeto mostram as duas listas em grupos.

KPIs (`calcularKpis()` em `projetos.js`) são derivados do log. Ao finalizar ou cancelar,
`encerrarProjeto()` retira o que sobrou no caixa para a conta ou uma reserva e congela os
KPIs em `kpisFinais`; projeto encerrado não aceita mudança em lançamento até ser
reaberto. Só se exclui projeto sem lançamentos. O retorno esperado que falta entra no
provisionado do mês do prazo.

## Telas

`tabHome` (saldo da conta + ações rápidas + total guardado + fluxo mensal), `tabHistory`,
`tabReserve` (lista de reservas), `tabProvisao` (vencimentos do ciclo, dívidas e recorrentes), `tabProjetos` e `tabProjetoDetalhe` (fora do menu), `tabReserveDetail` (fora do menu: aberta ao clicar numa
reserva), `tabReports`, `tabApi`, `tabData`, `tabSettings`.

Nova tela = `div.tab-content#tabX` no `index.html` + `<button data-tab="tabX">` no
`.menu-panel` + entrada em `TAB_HOOKS` (`events.js`).

## Convenções ao editar

- Toda string de usuário interpolada em `innerHTML` passa por `escapeHtml()`.
- Nada de `<select>` nativo: use `initDropdown` / `setDropdownOptions` de `dropdown.js`.
  A lista é renderizada em `position:fixed` no `body` para não ser cortada por modais.
- Gráficos vivem dentro de `.chart-box` (altura fixa) e usam `responsive: true` — não
  dimensione canvas na mão nem crie scroll horizontal. Única exceção: o fluxo do Início no
  celular (`renderFluxoRolavel()`), que mostra 4 ciclos de cada lado do atual e rola o resto.
- Valores em tela via `formatCurrency()` (Intl, BRL); datas via `toISODateLocal()`.
- Feedback com `showToast(msg)` — não use `alert`.
- `renderAll()` é o ponto de commit: chama `saveState()` e re-renderiza tudo.
- Cores sempre pelos tokens de `:root` (`src/css/base.css`). `--accent` é definido em
  runtime a partir de `profile.color`, e os tons derivados saem de `color-mix()` — então
  um hex fixo no CSS de componente quebra a personalização do usuário. O usuário escolhe
  qualquer cor num `input[type=color]`, então **nunca** escreva texto sobre `--accent`
  com uma cor fixa: use `--accent-ink`, que `renderProfile()` calcula com `readableInk()`
  para manter contraste.
- **Tema claro/escuro**: `:root[data-tema="escuro"]` em `base.css` só troca tokens, então
  componente nenhum pode ter cor fixa de fundo, texto ou linha — use o token (há
  `--grade` para linhas de gráfico e `--scrim` para o fundo de modal). O tema é do
  aparelho (`localStorage` `mycoin_tema`: `claro`, `escuro` ou `auto`), não da conta, e
  `src/js/theme.js` e o script no `<head>` do `index.html` precisam aplicar a mesma regra.
  Os gráficos leem as cores ao serem criados via `cor('--token')` em `charts.js`, e
  redesenham no evento `mycoin:tema`.
- Visual é **flat**: componentes não têm borda. Agrupamento é por fundo `--sunk` e
  espaçamento; dentro de um card `--sunk`, campos e botões usam `--surface`. Não
  reintroduza `border:1px solid var(--line)` em card, input, botão ou item de lista.
- **Padrão das telas de módulo** (Projetos, Provisionamento e as próximas): o mesmo desenho
  do Início, **sem dividir em cartões**. O número principal fica em destaque, sem caixa
  (`.resumo` com `.account-label` + `.account-balance`), e os secundários em texto
  (`.resumo-itens`). Listas são linhas limpas (`.linha`). Filtro de situação é uma lista
  suspensa compacta no canto (`.lista-topo` + `.dd.dd-compacto`), não uma barra de botões.
  Cadastro auxiliar, como categorias, fica num botão pequeno do topo que abre um modal,
  nunca numa seção da página. Os indicadores do detalhe usam `.resumo-itens.indicadores`.
  As ações do topo são círculos `.icon-btn` de 44px (o principal com `.pri`), na linha do
  rótulo, alinhados à direita na mesma coluna dos ícones do cabeçalho; o valor fica
  sozinho na linha de baixo. Espaçamento em escala fixa: 24px entre blocos do resumo,
  32px antes de cada lista. Lista vazia é `.empty-state` sem caixa, com o botão que
  resolve o vazio (`emptyState(icone, texto, { id, rotulo })`).
- **Texto curto não quebra linha** (rótulo, selo, data, valor, botão), nem em 360px. Em
  linha de lista, nome e valor ficam na primeira linha e data e selos na segunda, com
  `white-space:nowrap`; só o texto digitado pelo usuário (descrição, nome de categoria)
  pode ceder com reticências.
- `#app` não pode ter altura travada (`height:100%` em `html,body` quebrava o painel
  branco no meio da página ao rolar). Só `min-height:100vh` no `body`.
