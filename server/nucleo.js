// Executa as regras de dinheiro do app (src/js/regras.js) no servidor, sobre o
// state de um usuário. É o mesmo código que o navegador roda, então a API nunca
// quebra o invariante saldo + log.
//
// Os módulos do front leem um `state` global. Aqui cada operação carrega o state
// do usuário, troca o global com setState() e roda a regra de forma síncrona,
// sem nenhum await no meio: nenhuma outra requisição consegue se intercalar.

const { states } = require('./db');

let modulos = null;

// Imports literais: o empacotador da Vercel segue esses caminhos e leva os
// arquivos do front para dentro da função.
async function carregar() {
  if (!modulos) {
    const [estado, regras, efeitos, selectors, provisoes, projetos, cycle] = await Promise.all([
      import('../src/js/state.js'),
      import('../src/js/regras.js'),
      import('../src/js/efeitos.js'),
      import('../src/js/selectors.js'),
      import('../src/js/provisoes.js'),
      import('../src/js/projetos.js'),
      import('../src/js/cycle.js'),
    ]);
    modulos = { estado, regras, efeitos, selectors, provisoes, projetos, cycle };
  }
  return modulos;
}

class ErroRegra extends Error {
  constructor(mensagem, status = 422) {
    super(mensagem);
    this.status = status;
  }
}

async function lerDoc(userId) {
  const col = await states();
  return col.findOne({ userId });
}

// Leitura: devolve o que `ler(m)` calcular sobre o state do usuário.
async function consultar(userId, ler) {
  const m = await carregar();
  const doc = await lerDoc(userId);
  const st = m.estado.migrateState(doc?.data ? structuredClone(doc.data) : m.estado.defaultState());
  m.estado.setState(st);
  return ler(m, st);
}

// Escrita: roda `operar(m, st)`. Se a regra recusar (aviso ou retorno false/null),
// nada é gravado e o erro sobe com a mensagem da própria regra. Se outro lugar
// gravou no meio, tenta de novo com o state novo (até 3 vezes).
async function executar(userId, operar) {
  const m = await carregar();
  const col = await states();

  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const doc = await lerDoc(userId);
    const versao = doc?.version ?? 0;
    const st = m.estado.migrateState(doc?.data ? structuredClone(doc.data) : m.estado.defaultState());

    // Daqui até o fim do bloco síncrono, o state global é o deste usuário.
    let erro = null;
    let mensagem = null;
    m.estado.setState(st);
    m.efeitos.configurarEfeitos({
      aviso: msg => { if (!erro) erro = msg; },
      concluir: msg => { mensagem = msg; },
    });
    let retorno;
    let final;
    try {
      retorno = operar(m, m.estado.state);
      final = m.estado.state;
    } finally {
      m.efeitos.configurarEfeitos({ aviso: () => {}, concluir: () => {} });
    }

    if (erro || retorno === false || retorno === null) {
      throw new ErroRegra(erro || 'Operação recusada');
    }

    const agora = new Date();
    // Documento sem `version` (antigo) ou inexistente: só grava se continuar assim.
    const filtro = doc?.version != null ? { userId, version: versao } : { userId, version: { $exists: false } };
    try {
      const r = await col.updateOne(
        filtro,
        {
          $set: { data: final, version: versao + 1, updatedAt: agora },
          $setOnInsert: { userId, createdAt: agora },
        },
        { upsert: !doc },
      );
      if (r.matchedCount || r.upsertedCount) {
        return { retorno, mensagem, version: versao + 1, state: final };
      }
    } catch (e) {
      if (e.code !== 11000) throw e; // 11000: outro criou o documento no meio
    }
  }
  throw new ErroRegra('Os dados mudaram várias vezes seguidas. Tente de novo.', 409);
}

module.exports = { carregar, consultar, executar, ErroRegra };
