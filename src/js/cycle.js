import { state } from './state.js';

export function getCycleRange(day) {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  let start = new Date(y, m, day);
  let end = new Date(y, m + 1, day);
  end.setDate(end.getDate() - 1);
  if (now < start) {
    start = new Date(y, m - 1, day);
    end = new Date(y, m, day);
    end.setDate(end.getDate() - 1);
  }
  return { start, end };
}

export function getFinancialCycle(date) {
  const d = new Date(date);
  const day = state.cycleStartDay || 6;
  let year = d.getFullYear();
  let month = d.getMonth();
  if (d.getDate() < day) {
    month -= 1;
    if (month < 0) { month = 11; year -= 1; }
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(cycleKey) {
  const [y, m] = cycleKey.split('-');
  const date = new Date(parseInt(y), parseInt(m) - 1, 1);
  const label = date.toLocaleString('pt-BR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function formatMonthShort(cycleKey) {
  const [y, m] = cycleKey.split('-');
  const date = new Date(parseInt(y), parseInt(m) - 1, 1);
  const label = date.toLocaleString('pt-BR', { month: 'short' });
  return label.replace('.', '') + '/' + String(y).slice(2);
}

export function cicloAtual() {
  return getFinancialCycle(new Date());
}

// Lista de ciclos a partir de um, andando para frente. Usada pelo editor de
// projeções, que trabalha sobre meses futuros.
export function ciclosAPartirDe(chaveInicial, quantidade) {
  const [ano, mes] = chaveInicial.split('-').map(Number);
  return Array.from({ length: quantidade }, (_, i) => {
    const d = new Date(ano, mes - 1 + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

// Anda `n` ciclos a partir de uma chave (negativo volta).
export function deslocarCiclo(chave, n) {
  const [ano, mes] = chave.split('-').map(Number);
  const d = new Date(ano, mes - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// Data em que cai o dia `dia` dentro do ciclo: o ciclo AAAA-MM vai do dia de
// início de MM até a véspera dele no mês seguinte, então dia anterior ao início
// cai no mês seguinte. Mês curto usa o último dia.
export function dataNoCiclo(chave, dia) {
  const [ano, mes] = chave.split('-').map(Number);
  const inicio = state.cycleStartDay || 6;
  const mesAlvo = dia >= inicio ? mes - 1 : mes;
  const ultimo = new Date(ano, mesAlvo + 1, 0).getDate();
  return new Date(ano, mesAlvo, Math.min(dia, ultimo));
}
