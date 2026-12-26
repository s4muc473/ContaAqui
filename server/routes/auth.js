const express = require('express');
const { ObjectId } = require('mongodb');
const { users } = require('../db');
const {
  hashSenha,
  conferirSenha,
  darToken,
  limparToken,
  lerToken,
  exigirLogin,
  HASH_FALSO,
} = require('../auth');
const { estaBloqueado, registrarFalha, limparFalhas, MIN } = require('../limites');

// Por usuário: 5 erros em 15 min. Por IP: 20 erros em 15 min (quem testa vários
// usuários). Cadastro: 5 contas por IP por dia. O bloqueio dobra a cada repetição.
const LOGIN_USUARIO = { limite: 5, janelaMs: 15 * MIN };
const LOGIN_IP = { limite: 20, janelaMs: 15 * MIN };
const REGISTRO_IP = { limite: 5, janelaMs: 24 * 60 * MIN };

const router = express.Router();

const USUARIO_REGEX = /^[a-z0-9._-]{3,32}$/;
const SENHA_MINIMA = 8;

function normalizarUsuario(valor) {
  return typeof valor === 'string' ? valor.trim().toLowerCase() : '';
}

function validarCredenciais(usuario, senha) {
  if (!USUARIO_REGEX.test(usuario)) {
    return 'Usuário deve ter de 3 a 32 caracteres: letras minúsculas, números, ponto, hífen ou _';
  }
  if (typeof senha !== 'string' || senha.length < SENHA_MINIMA) {
    return `A senha precisa de pelo menos ${SENHA_MINIMA} caracteres`;
  }
  return null;
}

router.get('/status', async (req, res, next) => {
  try {
    const id = lerToken(req);
    let usuario = null;

    if (id && ObjectId.isValid(id)) {
      const col = await users();
      const doc = await col.findOne({ _id: new ObjectId(id) }, { projection: { username: 1 } });
      if (doc) usuario = { id: String(doc._id), username: doc.username };
    }

    res.json({ autenticado: !!usuario, usuario, exigeConvite: !!process.env.CODIGO_CONVITE });
  } catch (e) { next(e); }
});

router.post('/register', async (req, res, next) => {
  try {
    const chave = `registro:${req.ip}`;
    if (await estaBloqueado(chave)) {
      return res.status(429).json({ erro: 'Muitas contas criadas daqui. Tente de novo mais tarde.' });
    }

    // Com CODIGO_CONVITE definido, o cadastro deixa de ser aberto. Sem a
    // variável, segue aberto — é o comportamento de quem já está no ar.
    const convite = process.env.CODIGO_CONVITE;
    if (convite && req.body?.codigo !== convite) {
      await registrarFalha(chave, REGISTRO_IP);
      return res.status(403).json({ erro: 'Código de convite inválido' });
    }

    const usuario = normalizarUsuario(req.body?.username);
    const senha = req.body?.password;
    const erro = validarCredenciais(usuario, senha);
    if (erro) return res.status(400).json({ erro });

    const col = await users();
    const agora = new Date();

    let insertedId;
    try {
      // O índice único em username é quem garante a unicidade de verdade:
      // checar antes e inserir depois abriria corrida entre dois cadastros.
      ({ insertedId } = await col.insertOne({
        username: usuario,
        passwordHash: await hashSenha(senha),
        createdAt: agora,
        updatedAt: agora,
      }));
    } catch (e) {
      if (e.code === 11000) {
        await registrarFalha(chave, REGISTRO_IP);
        return res.status(409).json({ erro: 'Esse usuário já existe. Escolha outro ou faça login.' });
      }
      throw e;
    }

    await registrarFalha(chave, REGISTRO_IP);
    darToken(res, { _id: insertedId });
    res.status(201).json({ usuario: { id: String(insertedId), username: usuario } });
  } catch (e) { next(e); }
});

router.post('/login', async (req, res, next) => {
  try {
    const usuario = normalizarUsuario(req.body?.username);
    const senha = req.body?.password;
    if (!usuario || typeof senha !== 'string' || senha.length > 200) {
      return res.status(400).json({ erro: 'Informe usuário e senha' });
    }
    const chaveUsuario = `login-usuario:${usuario}`;
    const chaveIp = `login-ip:${req.ip}`;

    // O bloqueio é conferido antes do bcrypt, que é a parte cara: uma enxurrada
    // de tentativas bloqueadas não chega a pesar no servidor.
    if (await estaBloqueado(chaveIp) || await estaBloqueado(chaveUsuario)) {
      return res.status(429).json({ erro: 'Muitas tentativas. Tente de novo mais tarde.' });
    }

    const col = await users();
    const doc = await col.findOne({ username: usuario });
    // Sem usuário, compara com um hash falso: mesmo tempo de resposta nos dois casos.
    const confere = await conferirSenha(senha, doc ? doc.passwordHash : HASH_FALSO) && !!doc;

    if (!confere) {
      await Promise.all([registrarFalha(chaveUsuario, LOGIN_USUARIO), registrarFalha(chaveIp, LOGIN_IP)]);
      return res.status(401).json({ erro: 'Usuário ou senha inválidos' });
    }

    await limparFalhas(chaveUsuario);
    darToken(res, doc);
    res.json({ usuario: { id: String(doc._id), username: doc.username } });
  } catch (e) { next(e); }
});

router.post('/logout', (req, res) => {
  limparToken(res);
  res.json({ ok: true });
});

router.post('/password', exigirLogin, async (req, res, next) => {
  try {
    const atual = req.body?.currentPassword;
    const nova = req.body?.newPassword;

    if (typeof nova !== 'string' || nova.length < SENHA_MINIMA) {
      return res.status(400).json({ erro: `A nova senha precisa de pelo menos ${SENHA_MINIMA} caracteres` });
    }

    const col = await users();
    const doc = await col.findOne({ _id: req.userId });
    if (!doc) return res.status(404).json({ erro: 'Usuário não encontrado' });

    const chave = `senha:${String(req.userId)}`;
    if (await estaBloqueado(chave)) {
      return res.status(429).json({ erro: 'Muitas tentativas. Tente de novo mais tarde.' });
    }
    if (!(await conferirSenha(typeof atual === 'string' ? atual : '', doc.passwordHash))) {
      await registrarFalha(chave, LOGIN_USUARIO);
      return res.status(401).json({ erro: 'Senha atual incorreta' });
    }

    await col.updateOne(
      { _id: req.userId },
      { $set: { passwordHash: await hashSenha(nova), updatedAt: new Date() } },
    );
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
