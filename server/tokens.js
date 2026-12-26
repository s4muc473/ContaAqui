// Acessos de API: tokens que agentes de IA e programas usam no lugar do login.
//
// Segurança:
// - O token tem 32 bytes aleatórios e prefixo `myc_`. O banco guarda só o SHA-256
//   dele: quem ler o banco não consegue usar nenhum acesso.
// - Vai só no cabeçalho `Authorization: Bearer`. Sem token válido, a resposta é
//   sempre o mesmo 401, sem dizer se o token existiu, venceu ou foi revogado.
// - Cada acesso tem validade obrigatória. O índice TTL apaga o documento na data,
//   e a validade também é conferida a cada chamada (o TTL roda de minuto em minuto).
// - Criar, listar, editar e revogar exige a sessão do navegador (cookie). Um token
//   nunca gerencia tokens.

const crypto = require('crypto');
const { ObjectId } = require('mongodb');
const { getDb } = require('./db');
const { estaBloqueado, registrarFalha, MIN } = require('./limites');

const PREFIXO = 'myc_';
const MODULOS = ['lancamentos', 'reservas', 'provisoes', 'projetos', 'categorias'];
const MAX_ACESSOS = 20;
const MAX_DIAS = 366;

const col = async nome => (await getDb()).collection(nome);
const hash = token => crypto.createHash('sha256').update(token).digest('hex');

async function garantirIndices() {
  const tokens = await col('api_tokens');
  const usos = await col('api_usos');
  await Promise.all([
    tokens.createIndex({ hash: 1 }, { unique: true }),
    tokens.createIndex({ userId: 1 }),
    tokens.createIndex({ expiraEm: 1 }, { expireAfterSeconds: 0 }),
    usos.createIndex({ tokenId: 1, em: -1 }),
    usos.createIndex({ em: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 }),
  ]);
}
let indices = null;
const comIndices = () => (indices ||= garantirIndices().catch(e => { indices = null; throw e; }));

// Normaliza o que vem da tela. Exclusão só existe em acesso de escrita.
function lerPermissoes(corpo) {
  const escrita = corpo?.permissao === 'escrita';
  const excluir = {};
  for (const m of MODULOS) excluir[m] = escrita && corpo?.excluir?.[m] === true;
  return { escrita, excluir };
}

function lerValidade(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  // Vale até o fim do dia escolhido, no horário de Brasília.
  const fim = new Date(`${valor}T23:59:59-03:00`);
  const agora = Date.now();
  if (Number.isNaN(fim.getTime()) || fim <= agora || fim - agora > MAX_DIAS * 24 * 60 * MIN) return null;
  return fim;
}

// O que a tela e a rota /acesso mostram: nunca o hash.
function publico(doc) {
  return {
    id: String(doc._id),
    nome: doc.nome,
    inicio: doc.inicio,
    permissao: doc.escrita ? 'escrita' : 'leitura',
    excluir: doc.excluir,
    expiraEm: doc.expiraEm,
    criadoEm: doc.criadoEm,
    ultimoUso: doc.ultimoUso || null,
    origem: doc.origem || 'manual',
  };
}

async function criarAcesso(userId, corpo, origem = 'manual') {
  await comIndices();
  const nome = typeof corpo?.nome === 'string' ? corpo.nome.trim().slice(0, 40) : '';
  if (!nome) return { erro: 'Dê um nome ao acesso.' };
  const expiraEm = lerValidade(corpo?.expiraEm);
  if (!expiraEm) return { erro: 'Escolha uma validade entre amanhã e um ano.' };

  const tokens = await col('api_tokens');
  if (await tokens.countDocuments({ userId }) >= MAX_ACESSOS) {
    return { erro: `Limite de ${MAX_ACESSOS} acessos. Revogue um antes de criar outro.` };
  }

  const token = PREFIXO + crypto.randomBytes(32).toString('base64url');
  const { escrita, excluir } = lerPermissoes(corpo);
  const doc = {
    userId, nome, hash: hash(token), inicio: token.slice(0, 10),
    escrita, excluir, expiraEm, criadoEm: new Date(), origem,
  };
  const { insertedId } = await tokens.insertOne(doc);
  // O token em claro sai uma única vez, nesta resposta.
  return { token, acesso: publico({ ...doc, _id: insertedId }) };
}

async function listarAcessos(userId) {
  await comIndices();
  const tokens = await col('api_tokens');
  const lista = await tokens.find({ userId, expiraEm: { $gt: new Date() } }).sort({ criadoEm: -1 }).toArray();
  return lista.map(publico);
}

async function editarAcesso(userId, id, corpo) {
  if (!ObjectId.isValid(id)) return null;
  const mudar = { ...lerPermissoes(corpo) };
  if (typeof corpo?.nome === 'string' && corpo.nome.trim()) mudar.nome = corpo.nome.trim().slice(0, 40);
  if (corpo?.expiraEm !== undefined) {
    const expiraEm = lerValidade(corpo.expiraEm);
    if (!expiraEm) return { erro: 'Escolha uma validade entre amanhã e um ano.' };
    mudar.expiraEm = expiraEm;
  }
  const tokens = await col('api_tokens');
  const doc = await tokens.findOneAndUpdate(
    { _id: new ObjectId(id), userId }, { $set: mudar }, { returnDocument: 'after' },
  );
  return doc ? { acesso: publico(doc) } : null;
}

async function revogarAcesso(userId, id) {
  if (!ObjectId.isValid(id)) return false;
  const tokens = await col('api_tokens');
  const r = await tokens.deleteOne({ _id: new ObjectId(id), userId });
  return r.deletedCount === 1;
}

async function usosDe(userId, id) {
  if (!ObjectId.isValid(id)) return [];
  const usos = await col('api_usos');
  return usos.find({ userId, tokenId: new ObjectId(id) }, { projection: { _id: 0, userId: 0, tokenId: 0 } })
    .sort({ em: -1 }).limit(50).toArray();
}

// Middleware: confere o Bearer e coloca o acesso em req.acesso. IP que erra token
// demais (50 em 15 min) fica bloqueado, para ninguém sair testando tokens.
function exigirToken() {
  return async (req, res, next) => {
    try {
      const chaveIp = `token-ip:${req.ip}`;
      const negar = () => res.status(401).json({ erro: 'Token ausente, inválido ou vencido.' });
      if (await estaBloqueado(chaveIp)) {
        return res.status(429).json({ erro: 'Muitas tentativas. Tente de novo mais tarde.' });
      }
      const m = /^Bearer (myc_[A-Za-z0-9_-]{43})$/.exec(req.get('authorization') || '');
      if (!m) { await registrarFalha(chaveIp, { limite: 50, janelaMs: 15 * MIN }); return negar(); }

      await comIndices();
      const tokens = await col('api_tokens');
      const doc = await tokens.findOne({ hash: hash(m[1]) });
      if (!doc || doc.expiraEm <= new Date()) {
        await registrarFalha(chaveIp, { limite: 50, janelaMs: 15 * MIN });
        return negar();
      }

      req.acesso = doc;
      req.userId = doc.userId;
      // Último uso no máximo de minuto em minuto: não grava a cada chamada.
      if (!doc.ultimoUso || Date.now() - doc.ultimoUso > MIN) {
        tokens.updateOne({ _id: doc._id }, { $set: { ultimoUso: new Date() } }).catch(() => {});
      }
      next();
    } catch (e) { next(e); }
  };
}

// Guarda o que o acesso fez. Erro de registro nunca derruba a operação.
function registrarUso(req, acao, resultado, detalhe) {
  col('api_usos').then(usos => usos.insertOne({
    userId: req.acesso.userId, tokenId: req.acesso._id, em: new Date(),
    acao, resultado, ...(detalhe ? { detalhe: String(detalhe).slice(0, 300) } : {}),
  })).catch(() => {});
}

module.exports = {
  MODULOS, criarAcesso, listarAcessos, editarAcesso, revogarAcesso, usosDe,
  exigirToken, registrarUso, publico,
};
