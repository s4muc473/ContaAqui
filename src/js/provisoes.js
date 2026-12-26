// Derivações do provisionamento. Nada aqui muda o state: o que já foi pago ou
// recebido é lido das transações que carregam `provisaoId` e `provisaoCiclo`.
// Assim, excluir o lançamento no histórico reabre a provisão sozinho, sem um
// segundo registro para manter em sincronia.
import { state } from './state.js';
import { cicloAtual, deslocarCiclo, dataNoCiclo } from './cycle.js';
import { previstoProjetosPorCiclo } from './projetos.js';

export const TIPOS_PROVISAO = {
  ENTRADA: { rotulo: 'Entrada prevista', plural: 'Entradas previstas', tx: 'ENTRY', acao: 'Receber', feito: 'Recebido' },
  CONTA: { rotulo: 'Conta fixa', plural: 'Contas fixas', tx: 'EXPENSE', acao: 'Pagar', feito: 'Pago' },
  DIVIDA: { rotulo: 'Dívida', plural: 'Dívidas', tx: 'EXPENSE', acao: 'Pagar', feito: 'Pago' },
};

// Horizonte para a quitação prevista: dez anos de ciclos.
const HORIZONTE = 120;

export function getProvisaoById(id) {
  return (state.provisoes || []).find(p => p.id === id);
}

export function pagamentosDe(p) {
  return state.transactions.filter(t => t.provisaoId === p.id);
}

export function pagamentoNoCiclo(p, ciclo) {
  return state.transactions.find(t => t.provisaoId === p.id && t.provisaoCiclo === ciclo);
}

export function situacaoDivida(p) {
  const pagos = pagamentosDe(p);
  const totalPago = pagos.reduce((a, t) => a + t.amount, 0);
  if (p.modo === 'SALDO') {
    const restante = Math.max(0, (Number(p.saldoInicial) || 0) - totalPago);
    return { modo: 'SALDO', restante, totalPago, total: Number(p.saldoInicial) || 0, quitada: restante < 0.005 };
  }
  const parcelas = Number(p.parcelas) || 0;
  const pagas = Math.min(parcelas, (Number(p.pagasAntes) || 0) + pagos.length);
  const faltam = parcelas - pagas;
  return { modo: 'PARCELAS', parcelas, pagas, faltam, restante: faltam * p.valor, total: parcelas * p.valor, quitada: faltam <= 0 };
}

function vigenteEm(p, ciclo) {
  return p.ativo !== false && (!p.inicio || ciclo >= p.inicio) && (!p.fim || ciclo <= p.fim);
}

// Valor previsto da provisão em cada ciclo, do atual em diante. A dívida
// distribui o que falta pelos ciclos seguintes, e o ciclo atual já pago mantém
// a sua parcela (o pagamento já saiu do que falta).
export function agendaDe(p, quantidade = 12) {
  const atual = cicloAtual();
  const agenda = {};
  let resto = p.tipo === 'DIVIDA' ? situacaoDivida(p).restante : Infinity;

  for (let i = 0; i < quantidade; i++) {
    const ciclo = deslocarCiclo(atual, i);
    if (!vigenteEm(p, ciclo)) continue;
    const pago = i === 0 && pagamentoNoCiclo(p, ciclo);
    if (pago) { agenda[ciclo] = pago.amount; continue; }
    if (resto <= 0.005) break;
    const valor = Math.min(p.valor, resto);
    agenda[ciclo] = valor;
    resto -= valor;
  }
  return agenda;
}

// Último ciclo com parcela prevista, ou null se não termina dentro do horizonte.
export function quitacaoPrevista(p) {
  if (p.tipo !== 'DIVIDA' || situacaoDivida(p).quitada) return null;
  const ciclos = Object.keys(agendaDe(p, HORIZONTE));
  return ciclos.length && ciclos.length < HORIZONTE ? ciclos[ciclos.length - 1] : null;
}

// Totais previstos por ciclo: { 'AAAA-MM': { entradas, saidas } }. Inclui o
// retorno esperado dos projetos em andamento, no mês do prazo.
export function provisionadoPorCiclo(quantidade = 12) {
  const mapa = {};
  const limite = deslocarCiclo(cicloAtual(), quantidade - 1);
  for (const [ciclo, valor] of Object.entries(previstoProjetosPorCiclo())) {
    if (ciclo > limite) continue;
    mapa[ciclo] = { entradas: valor, saidas: 0 };
  }
  for (const p of state.provisoes || []) {
    const lado = p.tipo === 'ENTRADA' ? 'entradas' : 'saidas';
    for (const [ciclo, valor] of Object.entries(agendaDe(p, quantidade))) {
      mapa[ciclo] = mapa[ciclo] || { entradas: 0, saidas: 0 };
      mapa[ciclo][lado] += valor;
    }
  }
  return mapa;
}

// O que vence no ciclo atual, com a situação de cada item, em ordem de data.
export function itensDoCiclo() {
  const ciclo = cicloAtual();
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  return (state.provisoes || []).flatMap(p => {
    const valor = agendaDe(p, 1)[ciclo];
    if (!valor) return [];
    const pagamento = pagamentoNoCiclo(p, ciclo);
    const vencimento = dataNoCiclo(ciclo, p.dia);
    const situacao = pagamento ? 'feito' : vencimento < hoje ? 'atrasado' : 'aberto';
    return [{ provisao: p, ciclo, valor, pagamento, vencimento, situacao }];
  }).sort((a, b) => a.vencimento - b.vencimento);
}

export function resumoDoCiclo(itens = itensDoCiclo()) {
  const r = { entradas: 0, saidas: 0, recebido: 0, pago: 0 };
  for (const item of itens) {
    const entrada = item.provisao.tipo === 'ENTRADA';
    r[entrada ? 'entradas' : 'saidas'] += item.valor;
    if (item.pagamento) r[entrada ? 'recebido' : 'pago'] += item.pagamento.amount;
  }
  r.sobra = r.entradas - r.saidas;
  return r;
}

export function totalDevido() {
  return (state.provisoes || [])
    .filter(p => p.tipo === 'DIVIDA')
    .reduce((a, p) => a + situacaoDivida(p).restante, 0);
}
