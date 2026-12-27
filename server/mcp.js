// Servidor MCP do MyCoin em /mcp (transporte Streamable HTTP, sem estado).
//
// Cada chamada é um POST com JSON-RPC 2.0 e resposta JSON direta: não há sessão
// nem conexão aberta, o que funciona igual numa função da Vercel. As ferramentas
// saem do mesmo catálogo da API REST (operacoes.js), com as mesmas regras e
// permissões; uma ferramenta que o acesso não pode usar nem aparece na lista.
const express = require('express');
const { exigirToken } = require('./tokens');
const { OPERACOES, rodar, podeUsar } = require('./operacoes');

const VERSOES = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCOES = 'MyCoin é um app de finanças pessoais em reais (BRL). Há uma conta única de onde tudo entra e sai, '
  + 'reservas (dinheiro guardado), provisões (contas e dívidas previstas, que só movem dinheiro ao pagar) e projetos '
  + '(investimentos com caixa próprio). Valores em reais com ponto decimal (150.5). Datas AAAA-MM-DD; ciclos AAAA-MM. '
  + 'Use ver_resumo para começar e os listar_* para achar ids. Antes de excluir, confira ver_acesso: '
  + 'a exclusão depende do módulo.';

const ferramenta = op => ({
  name: op.nome,
  description: op.descricao,
  inputSchema: op.campos,
  annotations: {
    readOnlyHint: op.permissao === 'ler',
    destructiveHint: op.permissao === 'excluir',
    idempotentHint: op.permissao === 'ler',
  },
});

const resultado = (id, result) => ({ jsonrpc: '2.0', id, result });
const erroRpc = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

async function responder(msg, req) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return erroRpc(msg?.id, -32600, 'Requisição inválida');
  const ehNotificacao = msg.id === undefined;
  const { method, params = {} } = msg;

  if (method === 'initialize') {
    const versao = VERSOES.includes(params.protocolVersion) ? params.protocolVersion : VERSOES[0];
    return resultado(msg.id, {
      protocolVersion: versao,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'mycoin', version: '1.0.0' },
      instructions: INSTRUCOES,
    });
  }
  if (ehNotificacao) return null; // notifications/initialized e afins: só reconhecer
  if (method === 'ping') return resultado(msg.id, {});

  if (method === 'tools/list') {
    return resultado(msg.id, { tools: OPERACOES.filter(op => podeUsar(req.acesso, op)).map(ferramenta) });
  }

  if (method === 'tools/call') {
    const op = OPERACOES.find(o => o.nome === params.name);
    if (!op || !podeUsar(req.acesso, op)) return erroRpc(msg.id, -32602, `Ferramenta indisponível para este acesso: ${params.name}`);
    try {
      const saida = await rodar(op, req.acesso, req, params.arguments || {});
      return resultado(msg.id, { content: [{ type: 'text', text: JSON.stringify(saida, null, 2) }] });
    } catch (e) {
      // Recusa de regra ou validação é resultado da ferramenta, para o agente ler e corrigir.
      if (e.status) return resultado(msg.id, { isError: true, content: [{ type: 'text', text: e.message }] });
      console.error('Erro no MCP:', e);
      return resultado(msg.id, { isError: true, content: [{ type: 'text', text: 'Erro interno ao executar a ferramenta.' }] });
    }
  }

  return erroRpc(msg.id, -32601, `Método não suportado: ${method}`);
}

const router = express.Router();

// Contra DNS rebinding (recomendação do protocolo): página de outro site aberta no
// navegador não entra. Os clientes do Claude (site, desktop e celular) podem mandar
// Origin de claude.ai; o token continua obrigatório em toda chamada.
const ORIGENS_CLAUDE = /^(?:[a-z0-9-]+\.)?claude\.(?:ai|com)$/;
router.use((req, res, next) => {
  const origem = req.get('origin');
  if (!origem) return next();
  let host;
  try { host = new URL(origem).host; } catch { return res.status(403).json({ erro: 'Origem não permitida' }); }
  if (host !== req.get('host') && !ORIGENS_CLAUDE.test(host)) return res.status(403).json({ erro: 'Origem não permitida' });
  next();
});

router.use(exigirToken());

router.post('/', async (req, res, next) => {
  try {
    const corpo = req.body;
    const lote = Array.isArray(corpo);
    if (lote && corpo.length > 20) return res.status(400).json(erroRpc(null, -32600, 'Lote grande demais'));
    const respostas = (await Promise.all((lote ? corpo : [corpo]).map(m => responder(m, req)))).filter(Boolean);
    if (!respostas.length) return res.status(202).end();
    res.json(lote ? respostas : respostas[0]);
  } catch (e) { next(e); }
});

// Sem sessão nem fluxo de eventos: GET e DELETE não se aplicam.
router.all('/', (req, res) => res.status(405).set('Allow', 'POST').json({ erro: 'Use POST' }));

module.exports = router;
