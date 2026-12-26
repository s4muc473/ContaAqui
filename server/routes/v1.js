// API REST /api/v1, gerada do catálogo de operações (server/operacoes.js).
// Toda rota exige o token de um acesso (Authorization: Bearer myc_...).
const express = require('express');
const { exigirToken } = require('../tokens');
const { OPERACOES, rodar, podeUsar } = require('../operacoes');

const router = express.Router();
router.use(exigirToken());

// Índice: o que a API faz e o que este acesso pode usar. Serve de documentação
// para agentes que chamam a REST direto, sem MCP.
router.get('/', (req, res) => {
  res.json({
    api: 'MyCoin v1',
    operacoes: OPERACOES.map(op => ({
      nome: op.nome, metodo: op.metodo, caminho: '/api/v1' + op.caminho,
      descricao: op.descricao, campos: op.campos, permitido: podeUsar(req.acesso, op),
    })),
  });
});

for (const op of OPERACOES) {
  router[op.metodo.toLowerCase()](op.caminho, async (req, res, next) => {
    try {
      const base = op.metodo === 'GET' || op.metodo === 'DELETE' ? req.query : req.body;
      const resultado = await rodar(op, req.acesso, req, { ...(base || {}), ...req.params });
      res.status(op.metodo === 'POST' && !op.ler ? 201 : 200).json(resultado);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ erro: e.message });
      next(e);
    }
  });
}

router.use((req, res) => res.status(404).json({ erro: 'Rota não encontrada. GET /api/v1 lista as operações.' }));

module.exports = router;
