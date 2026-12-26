import { state } from './state.js';
import { getFinancialCycle, ciclosAPartirDe } from './cycle.js';
import { provisionadoPorCiclo } from './provisoes.js';

export function getCategoryById(id) {
  return state.categories.find(c => c.id === id) || null;
}

// Categorias do app. As de escopo PROJETO só aparecem no módulo de projetos.
export function getCategoriesByType(type) {
  return state.categories.filter(c => c.type === type && c.escopo !== 'PROJETO');
}

export function getReserveById(id) {
  return state.reserves.find(r => r.id === id) || null;
}

export function totalReserves() {
  return state.reserves.reduce((a, r) => a + (r.currentBalance || 0), 0);
}

export function goalIsActiveInCycle(goal, cycleKey) {
  if (!goal || !goal.enabled) return false;
  if (goal.startCycle && cycleKey < goal.startCycle) return false;
  if (goal.endCycle && cycleKey > goal.endCycle) return false;
  return true;
}

export function computeGoalProgress(entity) {
  if (!entity.goal || !entity.goal.enabled) return null;
  const target = Number(entity.goal.targetAmount) || 0;
  if (target <= 0) return null;
  const current = Number(entity.currentBalance) || 0;
  return {
    target,
    current,
    pct: Math.min(100, Math.round((current / target) * 100)),
    remaining: Math.max(0, target - current),
    reached: current >= target,
    over: current > target,
  };
}

export function buildMonthlyData() {
  const cycles = {};
  state.transactions.forEach(t => {
    const cycle = getFinancialCycle(new Date(t.date));
    if (!cycles[cycle]) cycles[cycle] = { name: cycle, entradas: 0, gastos: 0, crescimento: 0, resgates: 0, economia: 0, saldo: 0 };
    const c = cycles[cycle];
    if (t.type === 'ENTRY') c.entradas += t.amount;
    else if (t.type === 'EXPENSE') c.gastos += t.amount;
    else if (t.type === 'ALLOCATION') c.crescimento += t.amount;
    else if (t.type === 'RESERVE_RESCUE') { c.resgates += t.amount; c.entradas += t.amount; }
  });
  Object.values(cycles).forEach(c => {
    c.saldo = c.entradas - c.gastos;
    c.economia = Math.max(0, c.crescimento - c.resgates);
  });
  return Object.values(cycles)
    .sort((a, b) => a.name.localeCompare(b.name))
    .filter(c => c.entradas > 0 || c.gastos > 0 || c.crescimento > 0 || c.resgates > 0);
}

export function buildGoalsAggregateByCycle(cycles) {
  return cycles.map(c => {
    let target = 0;
    state.reserves.forEach(r => {
      if (goalIsActiveInCycle(r.goal, c.name)) target += Number(r.goal.targetAmount) || 0;
    });
    return { cycle: c.name, target };
  });
}

export function buildReserveBalanceByCycle(cycles) {
  return cycles.map(c => {
    let total = 0;
    state.transactions.forEach(t => {
      if (getFinancialCycle(new Date(t.date)) > c.name) return;
      if (t.type === 'ALLOCATION') total += t.amount;
      if (t.type === 'RESERVE_RESCUE') total -= t.amount;
    });
    return Math.max(0, total);
  });
}

export function reserveTransactions(reserveId) {
  return state.transactions
    .filter(t => (t.type === 'ALLOCATION' && t.toId === reserveId) || (t.type === 'RESERVE_RESCUE' && t.fromId === reserveId))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

export function buildReserveCycleSeries(reserveId, cycles) {
  return cycles.map(c => {
    let crescimento = 0;
    let resgates = 0;
    state.transactions.forEach(t => {
      if (getFinancialCycle(new Date(t.date)) !== c.name) return;
      if (t.type === 'ALLOCATION' && t.toId === reserveId) crescimento += t.amount;
      if (t.type === 'RESERVE_RESCUE' && t.fromId === reserveId) resgates += t.amount;
    });
    return { crescimento, resgates };
  });
}

// Lançamento sem categoria, ou com uma que foi excluída, conta como "Sem categoria".
function chaveCategoria(t) {
  return t.categoryId && getCategoryById(t.categoryId) ? t.categoryId : '__none__';
}

export function buildCategoryTotals(monthKey, type) {
  const totals = {};
  state.transactions.forEach(t => {
    if (t.type !== type) return;
    if (getFinancialCycle(new Date(t.date)) !== monthKey) return;
    const catId = chaveCategoria(t);
    totals[catId] = (totals[catId] || 0) + t.amount;
  });
  return Object.keys(totals).map(catId => {
    const cat = catId === '__none__' ? null : getCategoryById(catId);
    return { id: catId, name: cat ? cat.name : 'Sem categoria', color: cat ? cat.color : '#94a3b8', total: totals[catId] };
  }).sort((a, b) => b.total - a.total);
}

// Total das categorias pedidas em cada ciclo com movimento. Aqui zero é zero mesmo:
// o ciclo existiu e nada foi lançado nelas.
export function buildCategorySeries(ids, type) {
  const porCiclo = {};
  state.transactions.forEach(t => {
    if (t.type !== type || !ids.includes(chaveCategoria(t))) return;
    const ciclo = getFinancialCycle(new Date(t.date));
    porCiclo[ciclo] = (porCiclo[ciclo] || 0) + t.amount;
  });
  return buildMonthlyData().map(c => ({ name: c.name, total: porCiclo[c.name] || 0 }));
}

// Prepara uma série [{ name, total }] para o gráfico de evolução: inclui como zero os
// meses sem movimento nenhum e calcula a variação de cada mês.
//
// A base é o último mês que teve valor, não o mês vizinho: contra um mês zerado não
// existe porcentagem, e gasto que não é mensal ficaria quase sempre sem comparação.
// variacao: null (nada a comparar), { novo: true } no primeiro valor, ou { pct, vezes, base }.
export function comVariacao(serie) {
  if (!serie.length) return [];
  const totais = Object.fromEntries(serie.map(s => [s.name, s.total]));
  const indice = chave => { const [a, m] = chave.split('-').map(Number); return a * 12 + m; };
  const primeiro = serie[0].name;
  const quantidade = indice(serie[serie.length - 1].name) - indice(primeiro) + 1;

  let base = null;
  let zerado = false;
  return ciclosAPartirDe(primeiro, quantidade).map(name => {
    const total = totais[name] || 0;
    let variacao = null;
    if (total > 0) {
      variacao = base
        ? { pct: Math.round(((total - base.total) / base.total) * 100), vezes: total / base.total, base: base.name }
        : { novo: true };
      base = { name, total };
      zerado = false;
    } else if (base && !zerado) {
      // A queda a zero aparece uma vez; os meses zerados seguintes não mudaram nada.
      variacao = { pct: -100, vezes: 0, base: base.name };
      zerado = true;
    }
    return { name, total, variacao };
  });
}

function projecaoDoCiclo(chave) {
  return state.projecoes?.ciclos?.[chave] || null;
}

function projecaoDaReserva(reserveId, chave) {
  return state.projecoes?.reservas?.[reserveId]?.[chave] || null;
}

function ciclosComProjecao(mapa) {
  return Object.keys(mapa || {}).filter(chave => {
    const p = mapa[chave];
    return p && (Number(p.entradas) || Number(p.saidas) || Number(p.guardar) || Number(p.resgatar));
  });
}

// Junta o que aconteceu com o que foi projetado. Ciclo sem dado real recebe
// null em vez de zero: zero desenharia uma linha caindo ao chão no futuro,
// como se nada tivesse entrado, quando na verdade ainda não aconteceu.
// A linha prevista soma o que foi digitado no editor de projeções com o que o
// provisionamento já sabe (entradas previstas, contas fixas e parcelas), do ciclo
// atual em diante.
export function buildFlowSeries() {
  const reais = buildMonthlyData();
  const porCiclo = Object.fromEntries(reais.map(c => [c.name, c]));
  const provisionado = provisionadoPorCiclo();
  const chaves = [...new Set([
    ...reais.map(c => c.name),
    ...ciclosComProjecao(state.projecoes?.ciclos),
    ...Object.keys(provisionado),
  ])].sort();

  return chaves.map(chave => {
    const real = porCiclo[chave];
    const prev = projecaoDoCiclo(chave);
    const prov = provisionado[chave];
    const tem = prev || prov;
    return {
      name: chave,
      entradas: real ? real.entradas : null,
      gastos: real ? real.gastos : null,
      projEntradas: tem ? (Number(prev?.entradas) || 0) + (prov?.entradas || 0) : null,
      projSaidas: tem ? (Number(prev?.saidas) || 0) + (prov?.saidas || 0) : null,
    };
  });
}

export function buildReserveFlowSeries(reserveId) {
  const reais = buildMonthlyData();
  const movimento = buildReserveCycleSeries(reserveId, reais);
  const porCiclo = Object.fromEntries(reais.map((c, i) => [c.name, movimento[i]]));
  const mapa = state.projecoes?.reservas?.[reserveId];
  const chaves = [...new Set([...reais.map(c => c.name), ...ciclosComProjecao(mapa)])].sort();

  return chaves.map(chave => {
    const real = porCiclo[chave];
    const prev = projecaoDaReserva(reserveId, chave);
    return {
      name: chave,
      crescimento: real ? real.crescimento : null,
      resgates: real ? real.resgates : null,
      projGuardar: prev ? Number(prev.guardar) || 0 : null,
      projResgatar: prev ? Number(prev.resgatar) || 0 : null,
    };
  });
}
