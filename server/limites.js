// Limites de uso guardados no Mongo, valendo para todas as instâncias da Vercel.
// Na memória do processo (como era antes) cada instância tinha a sua contagem, e
// quem insistisse caía em instâncias novas sem freio nenhum.
//
// Coleção `limites`: { _id: chave, total, bloqueios, bloqueadoAte, expira }.
// O índice TTL em `expira` apaga sozinho o que venceu, então a coleção não cresce.

const { limites } = require('./db');

const MIN = 60 * 1000;

// Freio de força bruta: `limite` falhas em `janelaMs` bloqueiam a chave. Cada
// bloqueio seguido dobra o tempo (15 min, 30 min, 1 h... até 24 h).
async function estaBloqueado(chave) {
  const col = await limites();
  const doc = await col.findOne({ _id: chave }, { projection: { bloqueadoAte: 1 } });
  return !!(doc?.bloqueadoAte && doc.bloqueadoAte > new Date());
}

async function registrarFalha(chave, { limite, janelaMs = 15 * MIN }) {
  const col = await limites();
  const agora = new Date();
  const doc = await col.findOneAndUpdate(
    { _id: chave },
    {
      $inc: { total: 1 },
      $setOnInsert: { inicio: agora, bloqueios: 0 },
      $set: { expira: new Date(agora.getTime() + 24 * 60 * MIN) },
    },
    { upsert: true, returnDocument: 'after' },
  );
  // Janela vencida sem bloqueio: recomeça a contagem.
  if (agora - doc.inicio > janelaMs && !(doc.bloqueadoAte > agora)) {
    await col.updateOne({ _id: chave }, { $set: { total: 1, inicio: agora } });
    return;
  }
  if (doc.total >= limite) {
    const duracao = Math.min(janelaMs * 2 ** doc.bloqueios, 24 * 60 * MIN);
    await col.updateOne({ _id: chave }, {
      $set: { total: 0, inicio: agora, bloqueadoAte: new Date(agora.getTime() + duracao) },
      $inc: { bloqueios: 1 },
    });
  }
}

async function limparFalhas(chave) {
  const col = await limites();
  await col.deleteOne({ _id: chave });
}

// Limite de requisições por IP numa janela fixa: uma operação atômica no Mongo.
// Se o banco falhar, deixa passar: o limite protege o sistema, não pode derrubá-lo.
function limitarPorIp({ prefixo, max, janelaMs }) {
  return async (req, res, next) => {
    try {
      const janela = Math.floor(Date.now() / janelaMs);
      const col = await limites();
      const doc = await col.findOneAndUpdate(
        { _id: `${prefixo}:${req.ip}:${janela}` },
        { $inc: { total: 1 }, $setOnInsert: { expira: new Date((janela + 1) * janelaMs) } },
        { upsert: true, returnDocument: 'after' },
      );
      if (doc.total > max) {
        res.set('Retry-After', String(Math.ceil(((janela + 1) * janelaMs - Date.now()) / 1000)));
        return res.status(429).json({ erro: 'Muitas requisições. Espere um pouco e tente de novo.' });
      }
    } catch (e) {
      console.error('Limite indisponível:', e.message);
    }
    next();
  };
}

module.exports = { estaBloqueado, registrarFalha, limparFalhas, limitarPorIp, MIN };
