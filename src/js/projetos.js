// Derivações dos projetos: investimentos simples com caixa próprio (plantação,
// terra, criação, reforma para vender, um CDI controlado à mão). Nada aqui muda
// o state. O caixa (`projeto.caixa`) é saldo, mantido por actions.js junto com o
// log; aportado, retornos, saídas e KPIs são lidos das transações do projeto.
import { state } from './state.js';
import { cicloAtual, formatMonthShort } from './cycle.js';

export const TIPOS_MOV = {
  PROJ_APORTE: { rotulo: 'Aporte', titulo: 'Aportar no projeto', acao: 'Aportar', conta: 'Sai de', descricao: 'Aporte' },
  PROJ_RETORNO: { rotulo: 'Retorno', titulo: 'Registrar retorno', acao: 'Registrar retorno', descricao: 'Retorno', lado: 'ENTRY' },
  PROJ_SAIDA: { rotulo: 'Saída do projeto', titulo: 'Registrar saída', acao: 'Registrar saída', descricao: 'Saída do projeto', lado: 'EXPENSE' },
  PROJ_RETIRADA: { rotulo: 'Retirada', titulo: 'Retirar do projeto', acao: 'Retirar', conta: 'Vai para', descricao: 'Retirada' },
};

export const SITUACOES = {
  ANDAMENTO: 'Em andamento',
  FINALIZADO: 'Finalizado',
  CANCELADO: 'Cancelado',
};

export function ehMovProjeto(t) {
  return !!TIPOS_MOV[t.type];
}

export function getProjetoById(id) {
  return (state.projetos || []).find(p => p.id === id) || null;
}

export function movimentosDe(projetoId, transacoes = state.transactions) {
  return transacoes
    .filter(t => t.projetoId === projetoId && ehMovProjeto(t))
    .sort((a, b) => new Date(a.date) - new Date(b.date));
}

// Categorias criadas no módulo de projetos não aparecem no resto do app.
export function getCategoriasProjeto(type) {
  return state.categories.filter(c => c.escopo === 'PROJETO' && c.type === type);
}

const DIA = 24 * 60 * 60 * 1000;
const MES = 30.4375 * DIA;

function fimDoMes(chave) {
  const [ano, mes] = chave.split('-').map(Number);
  return new Date(ano, mes, 0, 23, 59);
}

export function inicioDe(p) {
  return new Date(p.inicio + 'T00:00:00');
}

// Meses (com fração) entre duas datas, nunca negativo.
function meses(de, ate) {
  return Math.max(0, (ate - de) / MES);
}

export function textoDuracao(m) {
  if (m < 1) {
    const dias = Math.max(1, Math.round(m * 30.4375));
    return dias === 1 ? '1 dia' : `${dias} dias`;
  }
  const n = Math.round(m);
  return n === 1 ? '1 mês' : `${n} meses`;
}

// Situação do prazo para o selo do cartão: "faltam 4 meses", "venceu há 1 mês".
export function textoPrazo(p, agora = new Date()) {
  if (!p.prazo) return 'sem prazo';
  if (p.situacao !== 'ANDAMENTO') return `prazo ${formatMonthShort(p.prazo)}`;
  const fim = fimDoMes(p.prazo);
  return fim >= agora
    ? `faltam ${textoDuracao(meses(agora, fim))}`
    : `prazo vencido há ${textoDuracao(meses(fim, agora))}`;
}

// KPIs do projeto até `ate` (a data de encerramento, ou agora). Ao finalizar ou
// cancelar, actions.js congela este resultado em `kpisFinais`.
export function calcularKpis(p, ate = new Date(), transacoes = state.transactions) {
  const movs = movimentosDe(p.id, transacoes);
  const soma = tipo => movs.filter(t => t.type === tipo).reduce((a, t) => a + t.amount, 0);

  const aportado = soma('PROJ_APORTE');
  const retirado = soma('PROJ_RETIRADA');
  const retornos = soma('PROJ_RETORNO');
  const saidas = soma('PROJ_SAIDA');
  const resultado = retornos - saidas;
  const duracao = meses(inicioDe(p), ate);

  // Ponto de virada: o primeiro movimento em que os retornos acumulados
  // alcançaram as saídas acumuladas.
  let virada = null;
  let ret = 0;
  let sai = 0;
  for (const t of movs) {
    if (t.type === 'PROJ_RETORNO') ret += t.amount;
    if (t.type === 'PROJ_SAIDA') sai += t.amount;
    if (sai > 0 && ret >= sai) { virada = t.date; break; }
  }

  const porCategoria = {};
  for (const t of movs.filter(m => m.type === 'PROJ_SAIDA')) {
    const chave = t.categoryId || '__none__';
    porCategoria[chave] = (porCategoria[chave] || 0) + t.amount;
  }
  const custos = Object.entries(porCategoria)
    .map(([categoryId, valor]) => ({ categoryId, valor }))
    .sort((a, b) => b.valor - a.valor);

  return {
    aportado, retirado, retornos, saidas, resultado,
    rentabilidade: aportado > 0 ? resultado / aportado : null,
    duracaoMeses: duracao,
    prazoMeses: p.prazo ? meses(inicioDe(p), fimDoMes(p.prazo)) : null,
    retornoMedioMes: retornos / Math.max(1, duracao),
    virada,
    custos,
    qtdRetornos: movs.filter(t => t.type === 'PROJ_RETORNO').length,
    esperado: Number(p.retornoEsperado) || 0,
    caixa: p.caixa,
  };
}

export function kpisDe(p) {
  return p.kpisFinais || calcularKpis(p);
}

export function projetosPorSituacao(situacao) {
  return (state.projetos || []).filter(p => p.situacao === situacao);
}

// Retorno esperado que ainda falta, previsto para o mês do prazo. Entra na linha
// prevista do fluxo mensal pelo provisionamento.
export function previstoProjetosPorCiclo() {
  const atual = cicloAtual();
  const mapa = {};
  for (const p of projetosPorSituacao('ANDAMENTO')) {
    if (!p.prazo || p.prazo < atual || !(p.retornoEsperado > 0)) continue;
    const falta = p.retornoEsperado - calcularKpis(p).retornos;
    if (falta > 0.005) mapa[p.prazo] = (mapa[p.prazo] || 0) + falta;
  }
  return mapa;
}
