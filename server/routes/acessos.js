// Gestão dos acessos de API pela aba API do app. Só com a sessão do navegador
// (cookie): um token de API nunca cria, lista ou revoga tokens.
const express = require('express');
const { exigirLogin } = require('../auth');
const t = require('../tokens');

const router = express.Router();
router.use(exigirLogin);

router.get('/', async (req, res, next) => {
  try { res.json({ acessos: await t.listarAcessos(req.userId), modulos: t.MODULOS }); } catch (e) { next(e); }
});

router.post('/', async (req, res, next) => {
  try {
    const r = await t.criarAcesso(req.userId, req.body);
    if (r.erro) return res.status(400).json({ erro: r.erro });
    res.status(201).json(r);
  } catch (e) { next(e); }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const r = await t.editarAcesso(req.userId, req.params.id, req.body);
    if (!r) return res.status(404).json({ erro: 'Acesso não encontrado' });
    if (r.erro) return res.status(400).json({ erro: r.erro });
    res.json(r);
  } catch (e) { next(e); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (!(await t.revogarAcesso(req.userId, req.params.id))) return res.status(404).json({ erro: 'Acesso não encontrado' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/:id/usos', async (req, res, next) => {
  try { res.json({ usos: await t.usosDe(req.userId, req.params.id) }); } catch (e) { next(e); }
});

module.exports = router;
