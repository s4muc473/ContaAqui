// Ações do navegador. As regras de dinheiro estão em regras.js (compartilhadas
// com a API); aqui fica só o que depende da tela.
import { state, saveState } from './state.js';
import { $, generateId, showToast, isVisible } from './utils.js';
import { getFinancialCycle, formatMonthLabel } from './cycle.js';
import { ui } from './ui-state.js';
import { renderAll, renderHistory, renderReports, renderMesEditList, renderSelectedMonthReport } from './render.js';
import { renderAllCharts } from './charts.js';
import { configurarEfeitos } from './efeitos.js';

export * from './regras.js';

// Chamado no init(): no navegador, recusa vira toast e sucesso redesenha a tela.
export function ligarEfeitosDaTela() {
  configurarEfeitos({
    aviso: msg => showToast(msg),
    concluir: msg => { renderAll(); showToast(msg); },
  });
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

