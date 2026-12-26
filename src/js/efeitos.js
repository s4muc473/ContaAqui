// O que acontece quando uma regra (regras.js) recusa ou conclui uma operação.
// O navegador liga toast e redesenho (ligarEfeitosDaTela, em actions.js); o
// servidor liga a captura da mensagem para a resposta da API.
let atual = { aviso: () => {}, concluir: () => {} };

export function configurarEfeitos(novo) {
  atual = { ...atual, ...novo };
}

export const aviso = msg => atual.aviso(msg);
export const concluir = msg => atual.concluir(msg);
