import { state, setState, newGoal, migrateState, isValidState, saveState } from './state.js';
import { $, generateId, formatCurrency, showToast, isVisible } from './utils.js';
import { getFinancialCycle, formatMonthLabel, cicloAtual } from './cycle.js';
import { TIPOS_PROVISAO, getProvisaoById, pagamentoNoCiclo, situacaoDivida, agendaDe } from './provisoes.js';
import { getReserveById } from './selectors.js';
import { ui } from './ui-state.js';
import { renderAll, renderHistory, renderReports, renderMesEditList, renderSelectedMonthReport } from './render.js';
import { renderAllCharts } from './charts.js';

const CATEGORY_COLORS = {
  ENTRY: ['#15803d', '#16a34a', '#0d9488', '#14b8a6', '#22c55e'],
  EXPENSE: ['#ea580c', '#dc2626', '#f97316', '#b45309', '#db2777'],
};

function dateFrom(dateStr) {
  if (!dateStr) return new Date().toISOString();
  const d = new Date(dateStr + 'T12:00:00');
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return now.toISOString();
  return d.toISOString();
}

// `extra` leva campos opcionais da transação, como o vínculo com uma provisão.
export function addEntry(amount, description, categoryId, dateStr, extra = {}) {
  if (!amount || amount <= 0) { showToast('Valor inválido'); return false; }
  state.transactions.push({
    id: generateId(), amount, date: dateFrom(dateStr),
    type: 'ENTRY', description: description || 'Entrada', categoryId: categoryId || undefined,
    ...extra,
  });
  state.account += amount;
  renderAll();
  showToast(`Entrada de ${formatCurrency(amount)} registrada!`);
  return true;
}

export function addExpense(amount, description, categoryId, dateStr, extra = {}) {
  if (!amount || amount <= 0) { showToast('Valor inválido'); return false; }
  if (state.account < amount) { showToast('Saldo insuficiente na conta.'); return false; }
  state.transactions.push({
    id: generateId(), amount, date: dateFrom(dateStr),
    type: 'EXPENSE', description: description || 'Saída', categoryId: categoryId || undefined,
    ...extra,
  });
  state.account -= amount;
  renderAll();
  showToast(`Saída de ${formatCurrency(amount)} registrada!`);
  return true;
}

export function depositToReserve(reserveId, amount) {
  if (!reserveId) { showToast('Selecione uma reserva'); return false; }
  if (!amount || amount <= 0) { showToast('Valor inválido'); return false; }
  const reserve = getReserveById(reserveId);
  if (!reserve) { showToast('Reserva não encontrada'); return false; }
  if (state.account < amount) { showToast('Saldo insuficiente na conta.'); return false; }

  state.account -= amount;
  reserve.currentBalance = (reserve.currentBalance || 0) + amount;
  state.transactions.push({
    id: generateId(), amount, date: new Date().toISOString(),
    type: 'ALLOCATION', description: `Guardado em ${reserve.name}`,
    toId: reserve.id, label: reserve.name,
  });
  renderAll();
  showToast(`${formatCurrency(amount)} guardado em ${reserve.name}`);
  return true;
}

export function rescueFromReserve(reserveId, amount) {
  if (!reserveId) { showToast('Selecione uma reserva'); return false; }
  if (!amount || amount <= 0) { showToast('Valor inválido'); return false; }
  const reserve = getReserveById(reserveId);
  if (!reserve) { showToast('Reserva não encontrada'); return false; }
  if (reserve.currentBalance < amount) { showToast('Saldo insuficiente na reserva'); return false; }

  reserve.currentBalance -= amount;
  state.account += amount;
  state.transactions.push({
    id: generateId(), amount, date: new Date().toISOString(),
    type: 'RESERVE_RESCUE', description: `Resgate de ${reserve.name}`,
    fromId: reserve.id, label: reserve.name,
  });
  renderAll();
  showToast(`Resgate de ${formatCurrency(amount)} realizado!`);
  return true;
}

export function addHistoricalAdjustment(type, amount, dateStr, description, categoryId) {
  if (!amount || amount <= 0) { showToast('Valor inválido'); return false; }
  if (!dateStr) { showToast('Informe a data'); return false; }
  const date = new Date(dateStr + 'T12:00:00');
  if (getFinancialCycle(date) !== ui.selectedMonth) {
    showToast('A data precisa pertencer ao ciclo ' + formatMonthLabel(ui.selectedMonth) + '.');
    return false;
  }
  state.transactions.push({
    id: generateId(), amount, date: date.toISOString(),
    type, description, categoryId: categoryId || undefined,
    historicalAdjustment: true, label: 'Ajuste histórico',
  });
  saveState();
  renderMesEditList();
  renderAllCharts();
  renderHistory();
  renderReports();
  if (isVisible($('tabReports'))) renderSelectedMonthReport();
  showToast('Ajuste histórico adicionado!');
  return true;
}

export function updateTransaction(txId, amount, description, categoryId, dateStr) {
  const t = state.transactions.find(x => x.id === txId);
  if (!t) return true;
  if (!amount || amount <= 0) { showToast('Valor inválido'); return false; }
  if (!dateStr) { showToast('Data inválida'); return false; }

  const diff = amount - t.amount;
  if (!t.historicalAdjustment) {
    if (t.type === 'ENTRY') {
      if (state.account + diff < 0) { showToast('Não é possível reduzir: o dinheiro já foi usado.'); return false; }
      state.account += diff;
    } else if (t.type === 'EXPENSE') {
      if (state.account - diff < 0) { showToast('Saldo insuficiente para esse novo valor.'); return false; }
      state.account -= diff;
    }
  }

  t.amount = amount;
  t.description = description || t.description;
  t.categoryId = categoryId || undefined;
  const d = new Date(dateStr + 'T00:00:00');
  const hora = new Date(t.date);
  d.setHours(hora.getHours(), hora.getMinutes(), 0, 0);
  t.date = d.toISOString();

  renderAll();
  showToast('Transação atualizada!');
  return true;
}

export function deleteTransaction(transactionId) {
  const t = state.transactions.find(tx => tx.id === transactionId);
  if (!t) return;

  if (!t.historicalAdjustment) {
    if (t.type === 'ENTRY') {
      state.account = Math.max(0, state.account - t.amount);
    } else if (t.type === 'EXPENSE') {
      state.account += t.amount;
    } else if (t.type === 'ALLOCATION') {
      const r = getReserveById(t.toId);
      if (r) r.currentBalance = Math.max(0, r.currentBalance - t.amount);
      state.account += t.amount;
    } else if (t.type === 'RESERVE_RESCUE') {
      const r = getReserveById(t.fromId);
      if (r) r.currentBalance += t.amount;
      state.account = Math.max(0, state.account - t.amount);
    }
  }

  state.transactions = state.transactions.filter(tx => tx.id !== transactionId);
  renderAll();
  showToast('Transação excluída!');
}

export function createReserve(name, color) {
  if (!name) { showToast('Nome obrigatório'); return false; }
  state.reserves.push({
    id: 'reserve-' + generateId(), name, currentBalance: 0,
    color: color || '#7c3aed', goal: newGoal(),
  });
  renderAll();
  showToast('Reserva criada!');
  return true;
}

export function updateReserve(reserveId, name, color) {
  const r = getReserveById(reserveId);
  if (!r) return false;
  if (name) r.name = name;
  if (color) r.color = color;
  renderAll();
  showToast('Reserva atualizada.');
  return true;
}

export function deleteReserve(reserveId) {
  const r = getReserveById(reserveId);
  if (!r) return;
  if (r.currentBalance > 0) state.account += r.currentBalance;
  state.transactions = state.transactions.filter(t => t.toId !== reserveId && t.fromId !== reserveId);
  state.reserves = state.reserves.filter(x => x.id !== reserveId);
  renderAll();
  showToast('Reserva excluída. O saldo voltou para a conta.');
}

export function createCategory(name, type) {
  if (!name) { showToast('Digite o nome da categoria'); return false; }
  const palette = CATEGORY_COLORS[type] || CATEGORY_COLORS.EXPENSE;
  state.categories.push({
    id: 'cat-' + generateId(), name, type,
    color: palette[Math.floor(Math.random() * palette.length)],
  });
  renderAll();
  showToast('Categoria criada!');
  return true;
}

// Os lançamentos apontam para a categoria pelo id, não pelo nome: renomear não
// solta nenhum deles, que passam a aparecer com o nome novo.
export function renameCategory(categoryId, name) {
  const cat = state.categories.find(c => c.id === categoryId);
  if (!cat) return false;
  const novo = (name || '').trim();
  if (!novo) { showToast('Digite o nome da categoria'); return false; }
  const repetido = state.categories.some(c => c.id !== categoryId && c.type === cat.type
    && c.name.trim().toLowerCase() === novo.toLowerCase());
  if (repetido) { showToast('Já existe uma categoria com esse nome.'); return false; }
  if (novo === cat.name) return true;
  cat.name = novo;
  renderAll();
  showToast('Categoria renomeada. Os lançamentos continuam nela.');
  return true;
}

export function deleteCategory(categoryId) {
  state.categories = state.categories.filter(c => c.id !== categoryId);
  renderAll();
  showToast('Categoria excluída!');
}

export function saveGoal(reserveId, enabled, targetAmount, startCycle, endCycle) {
  const reserve = getReserveById(reserveId);
  if (!reserve) return false;
  if (enabled && (!targetAmount || targetAmount <= 0)) { showToast('Informe um valor alvo > 0.'); return false; }
  if (enabled && !startCycle) { showToast('Informe o ciclo inicial.'); return false; }
  if (enabled && endCycle && endCycle < startCycle) { showToast('Ciclo final deve ser depois do inicial.'); return false; }
  reserve.goal = { enabled, targetAmount, startCycle, endCycle };
  renderAll();
  showToast(enabled ? 'Meta salva!' : 'Meta desativada.');
  return true;
}

export function setCycleDay(day) {
  if (!day || day < 1 || day > 28) { showToast('Dia entre 1 e 28'); return false; }
  state.cycleStartDay = day;
  renderAll();
  showToast('Dia do ciclo atualizado!');
  return true;
}

export function updateProfile(name, color) {
  state.profile = {
    name: name ?? state.profile.name,
    color: color || state.profile.color,
  };
  renderAll();
  showToast('Perfil atualizado.');
  return true;
}

export function applyImportedState(data) {
  if (!isValidState(data)) { showToast('JSON inválido: campos obrigatórios ausentes.'); return false; }
  setState(migrateState(data));
  renderAll();
  showToast('Dados importados com sucesso!');
  return true;
}

// Projeção é planejamento: não encosta em saldo nenhum, só alimenta os gráficos.
// Valor zerado some do mapa, para não guardar linha vazia à toa.
function gravarProjecao(mapa, chave, valores) {
  const limpo = Object.fromEntries(
    Object.entries(valores).map(([k, v]) => [k, Math.max(0, Number(v) || 0)]),
  );
  if (Object.values(limpo).every(v => v === 0)) delete mapa[chave];
  else mapa[chave] = limpo;
}

export function salvarProjecoesCiclo(linhas) {
  const mapa = state.projecoes.ciclos;
  linhas.forEach(({ ciclo, entradas, saidas }) => gravarProjecao(mapa, ciclo, { entradas, saidas }));
  renderAll();
  showToast('Projeções salvas!');
  return true;
}

export function salvarProjecoesReserva(reserveId, linhas) {
  if (!state.projecoes.reservas[reserveId]) state.projecoes.reservas[reserveId] = {};
  const mapa = state.projecoes.reservas[reserveId];
  linhas.forEach(({ ciclo, guardar, resgatar }) => gravarProjecao(mapa, ciclo, { guardar, resgatar }));
  if (!Object.keys(mapa).length) delete state.projecoes.reservas[reserveId];
  renderAll();
  showToast('Projeções salvas!');
  return true;
}

/* ---------------- provisionamento ---------------- */
// Provisão é só previsão: criar, editar ou excluir não mexe em saldo nenhum.
// O dinheiro só se move em pagarProvisao, pelo mesmo caminho de uma entrada ou
// saída comum, com a transação marcada por provisaoId e provisaoCiclo.

function validarProvisao(dados) {
  const nome = (dados.nome || '').trim();
  const valor = Number(dados.valor);
  const dia = Math.trunc(Number(dados.dia));
  if (!TIPOS_PROVISAO[dados.tipo]) { showToast('Escolha o tipo.'); return null; }
  if (!nome) { showToast('Dê um nome à provisão.'); return null; }
  if (!(valor > 0)) { showToast(dados.tipo === 'DIVIDA' ? 'Informe o valor por mês.' : 'Informe o valor.'); return null; }
  if (!(dia >= 1 && dia <= 31)) { showToast('O dia do vencimento vai de 1 a 31.'); return null; }

  const p = {
    tipo: dados.tipo, nome, valor, dia,
    categoryId: dados.categoryId || undefined,
    inicio: dados.inicio || cicloAtual(),
    fim: '',
  };

  if (dados.tipo === 'DIVIDA') {
    p.modo = dados.modo === 'SALDO' ? 'SALDO' : 'PARCELAS';
    if (p.modo === 'PARCELAS') {
      const parcelas = Math.trunc(Number(dados.parcelas));
      const pagasAntes = Math.trunc(Number(dados.pagasAntes) || 0);
      if (!(parcelas >= 1)) { showToast('Informe o número de parcelas.'); return null; }
      if (pagasAntes < 0 || pagasAntes > parcelas) { showToast('Parcelas já pagas não podem passar do total.'); return null; }
      p.parcelas = parcelas;
      p.pagasAntes = pagasAntes;
    } else {
      const saldo = Number(dados.saldoInicial);
      if (!(saldo > 0)) { showToast('Informe quanto deve hoje.'); return null; }
      p.saldoInicial = saldo;
    }
  } else if (dados.fim) {
    if (dados.fim < p.inicio) { showToast('O fim não pode ser antes do início.'); return null; }
    p.fim = dados.fim;
  }
  return p;
}

export function createProvisao(dados) {
  const p = validarProvisao(dados);
  if (!p) return false;
  state.provisoes.push({ id: 'prov-' + generateId(), ativo: true, ...p });
  renderAll();
  showToast(`${TIPOS_PROVISAO[p.tipo].rotulo} criada.`);
  return true;
}

export function updateProvisao(id, dados) {
  const atual = getProvisaoById(id);
  if (!atual) return false;
  const p = validarProvisao(dados);
  if (!p) return false;
  // Troca de tipo não apaga o vínculo dos pagamentos: eles continuam no
  // histórico e voltam a contar se o tipo voltar.
  for (const chave of ['modo', 'parcelas', 'pagasAntes', 'saldoInicial']) delete atual[chave];
  Object.assign(atual, p);
  renderAll();
  showToast('Provisão atualizada.');
  return true;
}

export function deleteProvisao(id) {
  if (!getProvisaoById(id)) return;
  state.provisoes = state.provisoes.filter(p => p.id !== id);
  renderAll();
  showToast('Provisão excluída. O que já foi lançado continua no histórico.');
}

export function pagarProvisao(id, amount, dateStr) {
  const p = getProvisaoById(id);
  if (!p) return false;
  const ciclo = cicloAtual();
  if (pagamentoNoCiclo(p, ciclo)) { showToast('Já foi lançado neste ciclo.'); return false; }
  if (!agendaDe(p, 1)[ciclo]) { showToast('Essa provisão não vence neste ciclo.'); return false; }

  let descricao = p.nome;
  if (p.tipo === 'DIVIDA') {
    const sit = situacaoDivida(p);
    if (sit.quitada) { showToast('Essa dívida já está quitada.'); return false; }
    if (sit.modo === 'PARCELAS') descricao += ` · parcela ${sit.pagas + 1}/${sit.parcelas}`;
    else if (amount > sit.restante + 0.005) {
      showToast(`O valor passa do que falta: ${formatCurrency(sit.restante)}.`);
      return false;
    }
  }

  const extra = { provisaoId: p.id, provisaoCiclo: ciclo };
  return TIPOS_PROVISAO[p.tipo].tx === 'ENTRY'
    ? addEntry(amount, descricao, p.categoryId, dateStr, extra)
    : addExpense(amount, descricao, p.categoryId, dateStr, extra);
}
