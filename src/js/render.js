import { state, saveState } from './state.js';
import { $, formatCurrency, escapeHtml, isVisible, readableInk } from './utils.js';
import { getCycleRange, getFinancialCycle, formatMonthLabel, formatMonthShort, cicloAtual } from './cycle.js';
import {
  TIPOS_PROVISAO,
  itensDoCiclo,
  resumoDoCiclo,
  situacaoDivida,
  quitacaoPrevista,
  totalDevido,
} from './provisoes.js';
import {
  SITUACOES,
  getProjetoById,
  movimentosDe,
  getCategoriasProjeto,
  kpisDe,
  textoPrazo,
  textoDuracao,
  projetosPorSituacao,
} from './projetos.js';
import { ui } from './ui-state.js';
import {
  getCategoryById,
  getCategoriesByType,
  getReserveById,
  totalReserves,
  computeGoalProgress,
  goalIsActiveInCycle,
  buildMonthlyData,
  reserveTransactions,
} from './selectors.js';
import {
  renderAllCharts,
  renderMonthFluxChart,
  renderBalanceBarsChart,
  renderCategoriesMap,
  abrirEvolucao,
  TOTAL_DO_TIPO,
  renderReserveDetailChart,
} from './charts.js';
import { deleteCategory, renameCategory } from './actions.js';
import { setDropdownOptions } from './dropdown.js';
import { showTab } from './nav.js';
import { openTxModal, openEditMesModal, openProvisaoModal, openPagarModal } from './modals.js';

const TX_STYLE = {
  ENTRY: { icon: 'arrow-down', kind: 'in', sign: '+', tone: 'positive' },
  EXPENSE: { icon: 'arrow-up', kind: 'out', sign: '−', tone: 'negative' },
  ALLOCATION: { icon: 'piggy-bank', kind: 'save', sign: '', tone: 'neutral' },
  RESERVE_RESCUE: { icon: 'hand-holding-dollar', kind: 'back', sign: '', tone: 'neutral' },
  PROJ_APORTE: { icon: 'seedling', kind: 'save', sign: '', tone: 'neutral' },
  PROJ_RETORNO: { icon: 'arrow-down', kind: 'in', sign: '+', tone: 'positive' },
  PROJ_SAIDA: { icon: 'arrow-up', kind: 'out', sign: '−', tone: 'negative' },
  PROJ_RETIRADA: { icon: 'hand-holding-dollar', kind: 'back', sign: '', tone: 'neutral' },
};

// Retorno e saída acontecem dentro do caixa do projeto: aparecem só no detalhe
// dele. Aporte e retirada mexem na conta ou numa reserva e vão para o Histórico.
const SO_NO_PROJETO = new Set(['PROJ_RETORNO', 'PROJ_SAIDA']);

function goalProgressHtml(prog) {
  if (!prog) return '';
  return `
    <div class="goal-progress"><div class="bar${prog.over ? ' over' : ''}" style="width:${prog.pct}%"></div></div>
    <div class="goal-meta">
      <span>${prog.pct}% de ${formatCurrency(prog.target)}</span>
      <span>${prog.reached ? '✓ atingida' : 'faltam ' + formatCurrency(prog.remaining)}</span>
    </div>`;
}

function goalBadgeHtml(prog) {
  if (!prog) return '';
  return `<span class="goal-badge${prog.reached ? ' reached' : ''}"><i class="fas fa-bullseye"></i> meta</span>`;
}

const RESERVAS_VISIVEIS = 3;
const CATEGORIAS_VISIVEIS = 5;

// Botão "Ver mais" / "Ver menos" de uma lista cortada em `limite` itens.
function verMaisHtml(total, limite, expandida, atributo) {
  if (total <= limite) return '';
  return `<button type="button" class="ver-mais" ${atributo} aria-expanded="${expandida}">
    ${expandida ? 'Ver menos' : `Ver mais (${total - limite})`}
    <i class="fas fa-chevron-${expandida ? 'up' : 'down'}" aria-hidden="true"></i>
  </button>`;
}

// Aviso de lista vazia, sem caixa. Com `acao`, mostra o botão que resolve o vazio.
function emptyState(icon, text, acao) {
  const botao = acao
    ? `<button class="mk-btn pri" data-vazio-acao="${acao.id}"><i class="fas fa-plus" aria-hidden="true"></i> ${acao.rotulo}</button>`
    : '';
  return `<div class="empty-state"><i class="fas fa-${icon}" aria-hidden="true"></i><p>${text}</p>${botao}</div>`;
}

export function renderAll() {
  saveState();
  renderProfile();
  renderAccount();
  renderHistory();
  renderReserveList();
  renderProvisoes();
  renderProjetos();
  if (ui.currentProjetoId && isVisible($('tabProjetoDetalhe'))) renderProjetoDetalhe(ui.currentProjetoId);
  renderSettings();
  updateJsonTextarea();
  renderMonthFilter();

  if (ui.currentReserveId && isVisible($('tabReserveDetail'))) renderReserveDetail(ui.currentReserveId);
  if (isVisible($('tabReports'))) renderSelectedMonthReport();

  const modalMes = $('modalEditMes');
  if (modalMes.classList.contains('open') && ui.selectedMonth) renderMesEditList();

  renderAllCharts();
}

export function renderProfile() {
  const name = state.profile.name.trim();
  const root = document.documentElement.style;
  root.setProperty('--accent', state.profile.color);
  root.setProperty('--accent-ink', readableInk(state.profile.color));

  // A barra do sistema no Android segue a cor escolhida quando instalado.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', state.profile.color);

  const avatar = $('avatarBtn');
  if (name) avatar.textContent = [...name][0].toUpperCase();
  else avatar.innerHTML = '<i class="fas fa-user"></i>';

  const greeting = $('profileName').parentElement;
  greeting.classList.toggle('no-name', !name);
  $('profileName').textContent = name || 'Olá!';
}

export function renderAccount() {
  $('accountBalance').textContent = formatCurrency(state.account);
  $('savedTotal').textContent = formatCurrency(totalReserves());
  $('reserveTotal').textContent = formatCurrency(totalReserves());

  const cycle = getCycleRange(state.cycleStartDay || 6);
  const sum = type => state.transactions
    .filter(t => t.type === type && new Date(t.date) >= cycle.start && new Date(t.date) <= cycle.end)
    .reduce((acc, t) => acc + t.amount, 0);
  $('totalEntries').textContent = formatCurrency(sum('ENTRY') + sum('RESERVE_RESCUE'));
  $('totalExpenses').textContent = formatCurrency(sum('EXPENSE'));
}

export function renderReports() {
  renderAccount();
}

// semRotulo: dentro do detalhe do projeto o selo com o nome dele só repete a tela.
function historyItemHtml(t, { semRotulo = false } = {}) {
  const style = TX_STYLE[t.type] || TX_STYLE.ENTRY;
  const cat = t.categoryId ? getCategoryById(t.categoryId) : null;
  // Ajuste histórico vira um selo curto: o nome inteiro empurrava os selos
  // para uma segunda e terceira linha no celular. O detalhe mostra o nome completo.
  // `budgetName` é o orçamento de antes do schema 3, que não existe mais: só
  // polui a linha. Fica o selo da reserva (label) e o de ajuste.
  const ajuste = t.historicalAdjustment || t.budgetName === 'Ajuste histórico';
  const label = ajuste ? 'ajuste' : semRotulo ? '' : t.label;
  const data = new Date(t.date).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  return `
    <button class="history-item" data-tx="${t.id}">
      <span class="history-icon ${style.kind}"><i class="fas fa-${style.icon}"></i></span>
      <span class="history-body">
        <span class="history-l1">
          <span class="desc">${escapeHtml(t.description || t.type)}</span>
          <span class="val ${style.tone}">${style.sign} ${formatCurrency(t.amount)}</span>
        </span>
        <span class="history-meta">
          <span class="history-date">${data}</span>
          ${cat ? `<span class="history-tag" style="background:${cat.color}1f;color:${cat.color}">${escapeHtml(cat.name)}</span>` : ''}
          ${label ? `<span class="history-tag"${ajuste ? ' title="Ajuste histórico"' : ''}>${escapeHtml(label)}</span>` : ''}
        </span>
      </span>
    </button>`;
}

function wireHistoryItems(container) {
  container.querySelectorAll('[data-tx]').forEach(btn => {
    btn.addEventListener('click', () => openTxModal(btn.dataset.tx));
  });
}

export function renderHistory() {
  const container = $('historyList');
  const filter = document.querySelector('#tabHistory .active-filter')?.dataset.filter || 'all';

  let list = state.transactions.filter(t => !SO_NO_PROJETO.has(t.type))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  if (filter !== 'all') list = list.filter(t => t.type === filter);

  if (!list.length) {
    container.innerHTML = emptyState('inbox', 'Nenhuma transação por aqui.');
    return;
  }
  container.innerHTML = list.map(historyItemHtml).join('');
  wireHistoryItems(container);
}

export function renderReserveList() {
  const container = $('reserveArea');
  if (!state.reserves.length) {
    container.innerHTML = emptyState('piggy-bank', 'Nenhuma reserva ainda. Crie a primeira abaixo.');
    return;
  }

  const visiveis = ui.reservasExpandidas ? state.reserves : state.reserves.slice(0, RESERVAS_VISIVEIS);
  container.innerHTML = visiveis.map(r => {
    const prog = computeGoalProgress(r);
    return `
      <button class="reserve-card" data-reserve="${r.id}">
        <span class="reserve-color" style="background:${r.color}"></span>
        <span class="info">
          <span class="name">${escapeHtml(r.name)} ${goalBadgeHtml(prog)}</span>
          <span class="balance">${formatCurrency(r.currentBalance)}</span>
          ${goalProgressHtml(prog)}
        </span>
        <i class="fas fa-chevron-right chev"></i>
      </button>`;
  }).join('') + verMaisHtml(state.reserves.length, RESERVAS_VISIVEIS, ui.reservasExpandidas, 'data-ver-reservas');

  container.querySelector('[data-ver-reservas]')?.addEventListener('click', () => {
    ui.reservasExpandidas = !ui.reservasExpandidas;
    renderReserveList();
  });
  container.querySelectorAll('[data-reserve]').forEach(btn => {
    btn.addEventListener('click', () => openReserveDetail(btn.dataset.reserve));
  });
}

export function openReserveDetail(reserveId) {
  if (!getReserveById(reserveId)) return;
  ui.currentReserveId = reserveId;
  showTab('tabReserveDetail');
  renderReserveDetail(reserveId);
}

export function renderReserveDetail(reserveId) {
  const r = getReserveById(reserveId);
  if (!r) return;
  const prog = computeGoalProgress(r);

  $('reserveDetailHead').innerHTML = `
    <div class="reserve-head">
      <span class="name"><span class="reserve-color" style="background:${r.color}"></span>${escapeHtml(r.name)} ${goalBadgeHtml(prog)}</span>
      <span class="balance">${formatCurrency(r.currentBalance)}</span>
      ${goalProgressHtml(prog)}
    </div>`;

  const list = reserveTransactions(reserveId);
  const container = $('reserveDetailHistory');
  container.innerHTML = list.length
    ? list.map(historyItemHtml).join('')
    : emptyState('inbox', 'Nenhuma movimentação nesta reserva.');
  if (list.length) wireHistoryItems(container);

  renderReserveDetailChart(reserveId);
}

export function renderSettings() {
  const nameInput = $('settingsName');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = state.profile.name;

  const colorInput = $('settingsColor');
  if (colorInput && document.activeElement !== colorInput) {
    colorInput.value = state.profile.color;
    $('settingsColorHex').textContent = state.profile.color;
  }

  const cycleInput = $('settingsCycleDay');
  if (cycleInput && document.activeElement !== cycleInput) cycleInput.value = state.cycleStartDay || 6;

  const contaBlock = $('contaBlock');
  contaBlock.hidden = !ui.usuario;
  if (ui.usuario) $('contaUsuario').textContent = ui.usuario.username;

  renderSettingsCategories();
}

function categoriaHtml(c) {
  if (c.id === ui.editingCategoryId) {
    return `
      <div class="category-item editando">
        <span class="cat-dot" style="background:${c.color}"></span>
        <input type="text" value="${escapeHtml(c.name)}" maxlength="30" data-nome-cat aria-label="Novo nome para ${escapeHtml(c.name)}">
        <button class="cat-acao" data-salvar-cat="${c.id}" aria-label="Salvar nome"><i class="fas fa-check"></i></button>
        <button class="cat-acao" data-cancelar-cat aria-label="Cancelar"><i class="fas fa-xmark"></i></button>
      </div>`;
  }
  return `
    <div class="category-item">
      <div class="cat-left">
        <span class="cat-dot" style="background:${c.color}"></span>
        <span class="cat-name">${escapeHtml(c.name)}</span>
      </div>
      <button class="cat-acao" data-editar-cat="${c.id}" aria-label="Renomear ${escapeHtml(c.name)}"><i class="fas fa-pen"></i></button>
      <button class="cat-delete" data-del-cat="${c.id}" aria-label="Excluir ${escapeHtml(c.name)}"><i class="fas fa-trash"></i></button>
    </div>`;
}

function renderSettingsCategories() {
  renderListaCategorias($('settingsCatList'), '');
}

// Lista de categorias com renomear, excluir e "Ver mais". escopo '' são as do
// app (Configurações); 'PROJETO' são as do módulo de projetos.
function renderListaCategorias(cList, escopo) {
  const buscar = escopo === 'PROJETO' ? getCategoriasProjeto : getCategoriesByType;
  const redesenhar = () => renderListaCategorias(cList, escopo);
  if (!buscar('ENTRY').length && !buscar('EXPENSE').length) {
    cList.innerHTML = '<div class="cat-group-title">Nenhuma categoria criada.</div>';
    return;
  }

  cList.innerHTML = [['Entradas', 'ENTRY'], ['Saídas', 'EXPENSE']].map(([title, tipo]) => {
    const cats = buscar(tipo);
    if (!cats.length) return '';
    const expandida = ui.categoriasExpandidas[escopo + tipo];
    // A categoria em edição fica visível mesmo além do limite.
    const visiveis = expandida ? cats
      : cats.filter((c, i) => i < CATEGORIAS_VISIVEIS || c.id === ui.editingCategoryId);
    return `
      <div class="cat-group-title"><i class="fas fa-${tipo === 'ENTRY' ? 'arrow-down' : 'arrow-up'}"></i> ${title} (${cats.length})</div>
      ${visiveis.map(categoriaHtml).join('')}
      ${verMaisHtml(cats.length, CATEGORIAS_VISIVEIS, expandida, `data-ver-cats="${tipo}"`)}`;
  }).join('');

  cList.querySelectorAll('[data-ver-cats]').forEach(btn => {
    btn.addEventListener('click', () => {
      const tipo = btn.dataset.verCats;
      ui.categoriasExpandidas[escopo + tipo] = !ui.categoriasExpandidas[escopo + tipo];
      redesenhar();
    });
  });

  cList.querySelectorAll('[data-editar-cat]').forEach(btn => {
    btn.addEventListener('click', () => {
      ui.editingCategoryId = btn.dataset.editarCat;
      redesenhar();
      const campo = cList.querySelector('[data-nome-cat]');
      campo?.focus();
      campo?.select();
    });
  });

  const campo = cList.querySelector('[data-nome-cat]');
  if (campo) {
    const id = ui.editingCategoryId;
    const fechar = () => {
      ui.editingCategoryId = null;
      redesenhar();
      cList.querySelector(`[data-editar-cat="${id}"]`)?.focus();
    };
    const salvar = () => {
      if (!renameCategory(id, campo.value)) return;
      // renameCategory já redesenhou tudo; só falta sair do modo de edição.
      fechar();
    };
    cList.querySelector('[data-salvar-cat]').addEventListener('click', salvar);
    cList.querySelector('[data-cancelar-cat]').addEventListener('click', fechar);
    campo.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); salvar(); }
      if (e.key === 'Escape') { e.stopPropagation(); fechar(); }
    });
  }

  cList.querySelectorAll('[data-del-cat]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (confirm('Excluir esta categoria?')) deleteCategory(btn.dataset.delCat);
    });
  });
}

export function updateJsonTextarea() {
  const ta = $('jsonTextarea');
  if (ta && document.activeElement !== ta) ta.value = JSON.stringify(state, null, 2);
}

export function renderMonthFilter() {
  const data = buildMonthlyData();
  const options = data.map(d => ({ value: d.name, label: formatMonthLabel(d.name) }));

  if (!options.length) ui.selectedMonth = '';
  else if (!options.some(o => o.value === ui.selectedMonth)) ui.selectedMonth = options[options.length - 1].value;

  setDropdownOptions('ddMonthFilter', options, ui.selectedMonth);
}

export function renderSelectedMonthReport() {
  const container = $('reportsContainer');
  if (!container) return;

  const data = buildMonthlyData();
  if (!data.length) {
    container.innerHTML = emptyState('chart-line', 'Nenhum dado para exibir ainda.');
    return;
  }

  const monthData = data.find(d => d.name === ui.selectedMonth);
  if (!monthData) {
    container.innerHTML = emptyState('calendar-xmark', 'Selecione um mês acima.');
    return;
  }

  container.innerHTML = `
    <div class="month-report-block">
      <div class="month-report-header">
        <h4>${formatMonthLabel(monthData.name)}</h4>
        <div class="month-totals">
          <span class="in"><i class="fas fa-arrow-down"></i> ${formatCurrency(monthData.entradas)}</span>
          <span class="out"><i class="fas fa-arrow-up"></i> ${formatCurrency(monthData.gastos)}</span>
        </div>
      </div>
      <div class="treemap" id="monthFluxMap" role="list" aria-label="Entradas e saídas do mês"></div>
      ${monthData.economia > 0 ? `<div class="month-economy-badge"><i class="fas fa-piggy-bank"></i> Guardado no ciclo: ${formatCurrency(monthData.economia)}</div>` : ''}
      <button class="mk-btn block sm" id="btn-edit-mes" style="margin-top:12px">
        <i class="fas fa-pen"></i> Editar entradas e saídas do mês
      </button>
    </div>
    ${goalsBlockHtml(monthData)}
    <div class="month-report-block">
      <div class="month-report-header"><h4><i class="fas fa-chart-bar" style="color:var(--info)"></i> Saldo mensal</h4></div>
      <div class="chart-box"><canvas id="balanceBarsChart"></canvas></div>
    </div>
    <div class="month-report-block">
      <div class="month-report-header"><h4><i class="fas fa-tags" style="color:var(--violet)"></i> Por categoria</h4></div>
      <div class="cat-type-toggle" id="catTypeToggle">
        <button data-type="EXPENSE" class="${ui.selectedCategoryType === 'EXPENSE' ? 'active' : ''}"><i class="fas fa-arrow-up"></i> Saídas</button>
        <button data-type="ENTRY" class="${ui.selectedCategoryType === 'ENTRY' ? 'active' : ''}"><i class="fas fa-arrow-down"></i> Entradas</button>
      </div>
      <div class="treemap" id="categoriesMap" role="list" aria-label="Participação de cada categoria no total"></div>
      <ol class="cat-ranking" id="catRanking" aria-label="Valores por categoria"></ol>
      <section class="cat-evolucao" id="catEvolucao" aria-label="Evolução mensal" hidden></section>
    </div>`;

  $('btn-edit-mes').addEventListener('click', () => openEditMesModal(monthData.name));

  const botoesTipo = container.querySelectorAll('#catTypeToggle button');
  const escolherTipo = tipo => {
    ui.selectedCategoryType = tipo;
    ui.categoriaAberta = null;
    botoesTipo.forEach(b => b.classList.toggle('active', b.dataset.type === tipo));
  };
  botoesTipo.forEach(btn => {
    btn.addEventListener('click', () => {
      escolherTipo(btn.dataset.type);
      renderCategoriesMap();
    });
  });

  // Entradas ou Saídas no mapa do mês abre a evolução do total daquele tipo.
  renderMonthFluxChart(monthData, tipo => {
    escolherTipo(tipo);
    abrirEvolucao(TOTAL_DO_TIPO);
  });
  renderBalanceBarsChart(data);
  renderCategoriesMap();
}

function goalsBlockHtml(monthData) {
  const goals = state.reserves.filter(r => goalIsActiveInCycle(r.goal, monthData.name));
  if (!goals.length) return '';
  return `
    <div class="month-report-block">
      <div class="month-report-header"><h4><i class="fas fa-bullseye" style="color:var(--violet)"></i> Metas ativas no ciclo</h4></div>
      <div style="display:grid;gap:14px">
        ${goals.map(r => {
          const prog = computeGoalProgress(r);
          return `
            <div class="goal-row">
              <div class="top">
                <div class="who">
                  <span class="reserve-color" style="background:${r.color}"></span>
                  <strong>${escapeHtml(r.name)}</strong>
                </div>
                <span class="nums${prog.reached ? ' reached' : ''}">${formatCurrency(r.currentBalance)} / ${formatCurrency(prog.target)}</span>
              </div>
              <div class="goal-progress"><div class="bar${prog.over ? ' over' : ''}" style="width:${prog.pct}%"></div></div>
            </div>`;
        }).join('')}
      </div>
    </div>`;
}

export function renderMesEditList() {
  const container = $('mesEditList');
  if (!container || !ui.selectedMonth) return;

  const lista = state.transactions
    .filter(t => (t.type === 'ENTRY' || t.type === 'EXPENSE') && getFinancialCycle(new Date(t.date)) === ui.selectedMonth)
    .sort((a, b) => new Date(b.date) - new Date(a.date));

  if (!lista.length) {
    container.innerHTML = '<div class="mes-edit-vazio"><i class="fas fa-inbox"></i><br>Nenhuma entrada ou saída neste mês.</div>';
    return;
  }

  container.innerHTML = lista.map(t => {
    const isEntry = t.type === 'ENTRY';
    const cat = t.categoryId ? getCategoryById(t.categoryId) : null;
    return `
      <div class="mes-edit-linha">
        <div class="mes-edit-info">
          <div class="mes-edit-desc">${escapeHtml(t.description || (isEntry ? 'Entrada' : 'Saída'))}</div>
          <div class="mes-edit-meta">
            <span class="mes-edit-tipo ${isEntry ? 'entry' : 'expense'}">${isEntry ? 'Entrada' : 'Saída'}</span>
            ${t.historicalAdjustment ? '<span class="mes-edit-tipo" style="background:var(--warn-soft);color:var(--warn)">Ajuste</span>' : ''}
            ${cat ? `<span class="mes-edit-tipo" style="background:${cat.color}1f;color:${cat.color}">${escapeHtml(cat.name)}</span>` : ''}
            <span>${new Date(t.date).toLocaleDateString('pt-BR')}</span>
          </div>
        </div>
        <div>
          <div class="mes-edit-val ${isEntry ? 'pos' : 'neg'}">${isEntry ? '+' : '−'} ${formatCurrency(t.amount)}</div>
          <div class="mes-edit-acoes">
            <button data-edit-mes="${t.id}" aria-label="Editar"><i class="fas fa-pen"></i></button>
          </div>
        </div>
      </div>`;
  }).join('');

  container.querySelectorAll('[data-edit-mes]').forEach(btn => {
    btn.addEventListener('click', () => openTxModal(btn.dataset.editMes, true));
  });
}

/* ---------- provisionamento ---------- */

function diaMes(data) {
  return new Date(data).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

// Vencimento do ciclo: a linha inteira é o botão de pagar/receber. Em cima nome e
// valor; embaixo a data (em vermelho quando atrasou) e a ação em texto à direita.
function itemCicloHtml(item) {
  const p = item.provisao;
  const tipo = TIPOS_PROVISAO[p.tipo];
  const entrada = p.tipo === 'ENTRADA';
  const feito = item.situacao === 'feito';
  const atrasado = item.situacao === 'atrasado';
  const data = diaMes(feito ? item.pagamento.date : item.vencimento);
  const quando = feito
    ? `${tipo.feito.toLowerCase()} em ${data}`
    : atrasado
      ? `${entrada ? 'não recebido' : 'atrasado'} desde ${data}`
      : `${entrada ? 'previsto' : 'vence'} ${data}`;
  const valor = formatCurrency(feito ? item.pagamento.amount : item.valor);
  const corpo = `
      <span class="history-icon ${entrada ? 'in' : 'out'}"><i class="fas fa-arrow-${entrada ? 'down' : 'up'}" aria-hidden="true"></i></span>
      <span class="prov-corpo">
        <span class="prov-l1">
          <span class="desc">${escapeHtml(p.nome)}</span>
          <span class="val ${entrada ? 'positive' : 'negative'}">${valor}</span>
        </span>
        <span class="prov-l2 entre">
          <span class="history-date${atrasado ? ' atraso' : ''}">${quando}</span>
          ${feito
            ? '<span class="linha-feito"><i class="fas fa-check" aria-hidden="true"></i></span>'
            : `<span class="linha-acao">${tipo.acao}</span>`}
        </span>
      </span>`;
  return feito
    ? `<div class="linha venc feito">${corpo}</div>`
    : `<button class="linha venc" data-pagar="${p.id}" aria-label="${tipo.acao} ${escapeHtml(p.nome)}, ${valor}, ${quando}">${corpo}</button>`;
}

function dividaHtml(p) {
  const sit = situacaoDivida(p);
  const fim = quitacaoPrevista(p);
  const pct = sit.total ? Math.round((1 - sit.restante / sit.total) * 100) : 100;
  const feito = sit.modo === 'PARCELAS'
    ? `${sit.pagas} de ${sit.parcelas} pagas`
    : `${formatCurrency(sit.totalPago)} pagos`;
  const fimTexto = sit.quitada ? 'quitada' : fim ? `quita em ${formatMonthShort(fim)}` : 'sem previsão';

  return `
    <button class="linha" data-editar-prov="${p.id}">
      <span class="history-icon out"><i class="fas fa-file-invoice-dollar" aria-hidden="true"></i></span>
      <span class="prov-corpo">
        <span class="prov-l1">
          <span class="desc">${escapeHtml(p.nome)}</span>
          <span class="val${sit.quitada ? ' positive' : ''}">${sit.quitada ? 'quitada' : formatCurrency(sit.restante)}</span>
        </span>
        <span class="prov-l2"><span class="history-date">${feito} · ${fimTexto}</span></span>
        <span class="linha-barra"><span style="width:${pct}%"></span></span>
      </span>
      <i class="fas fa-chevron-right chev" aria-hidden="true"></i>
    </button>`;
}

function recorrenteHtml(p) {
  const entrada = p.tipo === 'ENTRADA';
  const encerrada = p.fim && p.fim < cicloAtual();
  const partes = [`todo dia ${p.dia}`];
  if (p.fim) partes.push(encerrada ? 'encerrada' : `até ${formatMonthShort(p.fim)}`);
  return `
    <button class="linha${encerrada ? ' encerrada' : ''}" data-editar-prov="${p.id}">
      <span class="history-icon ${entrada ? 'in' : 'out'}"><i class="fas fa-${entrada ? 'arrow-down' : 'repeat'}" aria-hidden="true"></i></span>
      <span class="prov-corpo">
        <span class="prov-l1">
          <span class="desc">${escapeHtml(p.nome)}</span>
          <span class="val ${entrada ? 'positive' : 'negative'}">${formatCurrency(p.valor)}</span>
        </span>
        <span class="prov-l2"><span class="history-date">${partes.join(' · ')}</span></span>
      </span>
      <i class="fas fa-chevron-right chev" aria-hidden="true"></i>
    </button>`;
}

function wireProvisoes(container) {
  container.querySelectorAll('[data-pagar]').forEach(btn => {
    btn.addEventListener('click', () => openPagarModal(btn.dataset.pagar));
  });
  container.querySelectorAll('[data-editar-prov]').forEach(btn => {
    btn.addEventListener('click', () => openProvisaoModal(btn.dataset.editarProv));
  });
}

export function renderProvisoes() {
  const provisoes = state.provisoes || [];
  const itens = itensDoCiclo();
  const resumo = resumoDoCiclo(itens);

  renderHomeProvisoes(itens);

  const sobra = $('provSobra');
  sobra.textContent = formatCurrency(resumo.sobra);
  sobra.classList.toggle('negativo', resumo.sobra < 0);
  $('provEntradas').textContent = formatCurrency(resumo.entradas);
  $('provSaidas').textContent = formatCurrency(resumo.saidas);
  $('provRecebido').textContent = resumo.recebido ? `${formatCurrency(resumo.recebido)} já recebido` : 'nada recebido ainda';
  $('provPago').textContent = resumo.pago ? `${formatCurrency(resumo.pago)} já pago` : 'nada pago ainda';
  $('provCicloTitulo').textContent = `Vencimentos de ${formatMonthLabel(cicloAtual()).toLowerCase()}`;

  const lista = $('provCicloLista');
  lista.innerHTML = itens.length
    ? itens.map(itemCicloHtml).join('')
    : emptyState('calendar-check', provisoes.length
      ? 'Nada vence neste ciclo.'
      : 'Nada provisionado ainda. Cadastre o salário, as contas fixas e as dívidas em Nova provisão.');
  wireProvisoes(lista);

  const dividas = provisoes.filter(p => p.tipo === 'DIVIDA');
  const devido = totalDevido();
  $('provDevido').textContent = dividas.length ? `faltam ${formatCurrency(devido)}` : '';
  const areaDividas = $('provDividas');
  areaDividas.innerHTML = dividas.length
    ? dividas.map(dividaHtml).join('')
    : '<p class="prov-vazio">Nenhuma dívida cadastrada.</p>';
  wireProvisoes(areaDividas);

  const recorrentes = provisoes.filter(p => p.tipo !== 'DIVIDA')
    .sort((a, b) => (a.tipo === b.tipo ? a.dia - b.dia : a.tipo === 'ENTRADA' ? -1 : 1));
  const areaRec = $('provRecorrentes');
  areaRec.innerHTML = recorrentes.length
    ? recorrentes.map(recorrenteHtml).join('')
    : '<p class="prov-vazio">Nenhuma entrada prevista ou conta fixa.</p>';
  wireProvisoes(areaRec);
}

// Início: só o que ainda falta lançar, os três mais próximos. Some sem provisões.
const PROVISOES_NO_INICIO = 3;

function renderHomeProvisoes(itens) {
  const bloco = $('homeProv');
  bloco.hidden = !(state.provisoes || []).length;
  if (bloco.hidden) return;

  const abertos = itens.filter(i => i.situacao !== 'feito');
  const lista = $('homeProvLista');
  lista.innerHTML = abertos.length
    ? abertos.slice(0, PROVISOES_NO_INICIO).map(itemCicloHtml).join('')
      + (abertos.length > PROVISOES_NO_INICIO
        ? `<p class="prov-vazio">e mais ${abertos.length - PROVISOES_NO_INICIO} neste ciclo</p>` : '')
    : '<p class="prov-vazio"><i class="fas fa-check" aria-hidden="true"></i> Tudo lançado neste ciclo.</p>';
  wireProvisoes(lista);
}

/* ---------- projetos ---------- */

const PROJETOS_VISIVEIS = 3;

function nomeCategoria(id) {
  if (!id || id === '__none__') return 'Sem categoria';
  return getCategoryById(id)?.name || 'Sem categoria';
}

function corCategoria(id) {
  return getCategoryById(id)?.color || 'var(--muted)';
}

function pctTexto(v) {
  const n = Math.round(v * 100);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`;
}

function moedaComSinal(v) {
  const sinal = v > 0.005 ? '+ ' : v < -0.005 ? '− ' : '';
  return sinal + formatCurrency(Math.abs(v));
}

function tomDe(v) {
  return v > 0.005 ? 'positive' : v < -0.005 ? 'negative' : 'neutral';
}

// Linha de projeto, no mesmo desenho das listas do Início: sem caixa, nome e valor
// em cima, prazo e resultado embaixo, barra fina até o retorno esperado.
function projetoLinhaHtml(p) {
  const k = kpisDe(p);
  const aberto = p.situacao === 'ANDAMENTO';
  const esperado = k.esperado > 0;
  const pct = esperado ? Math.min(100, Math.round((k.retornos / k.esperado) * 100)) : 0;
  const lucro = k.resultado >= -0.005;
  const quando = aberto ? textoPrazo(p) : `${SITUACOES[p.situacao].toLowerCase()} em ${textoDuracao(k.duracaoMeses)}`;
  return `
    <button class="linha" data-projeto="${p.id}">
      <span class="linha-marca" style="background:${p.cor}"></span>
      <span class="prov-corpo">
        <span class="prov-l1">
          <span class="desc">${escapeHtml(p.nome)}</span>
          <span class="val${aberto ? '' : ' ' + tomDe(k.resultado)}">${aberto ? formatCurrency(p.caixa) : moedaComSinal(k.resultado)}</span>
        </span>
        <span class="prov-l2">
          <span class="history-date">${quando}</span>
          ${aberto ? `<span class="prov-selo ${lucro ? 'feito' : 'atrasado'}">${lucro ? 'lucro' : 'prejuízo'} ${formatCurrency(Math.abs(k.resultado))}</span>` : ''}
        </span>
        ${esperado && aberto ? `<span class="linha-barra"><span style="width:${pct}%"></span></span>` : ''}
      </span>
      <i class="fas fa-chevron-right chev" aria-hidden="true"></i>
    </button>`;
}

const ROTULO_FILTRO = { ANDAMENTO: 'Em andamento', FINALIZADO: 'Finalizados', CANCELADO: 'Cancelados' };

export function renderProjetos() {
  const projetos = state.projetos || [];
  const ativos = projetosPorSituacao('ANDAMENTO');
  $('projCaixaTotal').textContent = formatCurrency(ativos.reduce((a, p) => a + p.caixa, 0));
  $('projQtdAndamento').textContent = String(ativos.length);
  const finalizados = projetosPorSituacao('FINALIZADO');
  const final = finalizados.reduce((a, p) => a + kpisDe(p).resultado, 0);
  $('projResultadoFinal').textContent = moedaComSinal(final);
  $('projFinalSub').textContent = finalizados.length
    ? `resultado de ${finalizados.length} ${finalizados.length === 1 ? 'projeto' : 'projetos'}` : 'nenhum ainda';
  $('projAndamentoSub').textContent = ativos.length ? 'com caixa aberto' : 'nenhum agora';

  // Filtro de situação: lista suspensa compacta no canto, com a contagem de cada uma.
  setDropdownOptions('ddProjFiltro', Object.keys(ROTULO_FILTRO).map(situacao => ({
    value: situacao,
    label: `${ROTULO_FILTRO[situacao]} (${projetosPorSituacao(situacao).length})`,
  })), ui.projetoFiltro);

  const lista = $('projLista');
  const doFiltro = projetosPorSituacao(ui.projetoFiltro);
  if (!doFiltro.length) {
    lista.innerHTML = !projetos.length
      ? emptyState('seedling', 'Nenhum projeto ainda. Pode ser uma plantação, uma criação, uma reforma para vender ou um CDI.',
        { id: 'novoProjetoBtn', rotulo: 'Criar projeto' })
      : emptyState('seedling', `Nenhum projeto ${SITUACOES[ui.projetoFiltro].toLowerCase()}.`);
    lista.querySelector('[data-vazio-acao]')?.addEventListener('click', () => $('novoProjetoBtn').click());
  } else {
    const visiveis = ui.projetosExpandidos ? doFiltro : doFiltro.slice(0, PROJETOS_VISIVEIS);
    lista.innerHTML = visiveis.map(projetoLinhaHtml).join('')
      + verMaisHtml(doFiltro.length, PROJETOS_VISIVEIS, ui.projetosExpandidos, 'data-ver-projetos');
    lista.querySelector('[data-ver-projetos]')?.addEventListener('click', () => {
      ui.projetosExpandidos = !ui.projetosExpandidos;
      renderProjetos();
    });
    lista.querySelectorAll('[data-projeto]').forEach(btn => {
      btn.addEventListener('click', () => openProjetoDetalhe(btn.dataset.projeto));
    });
  }

  renderListaCategorias($('projCatLista'), 'PROJETO');
}

export function openProjetoDetalhe(id) {
  if (!getProjetoById(id)) return;
  ui.currentProjetoId = id;
  showTab('tabProjetoDetalhe');
  renderProjetoDetalhe(id);
}

function kpiHtml(rotulo, valor, sub) {
  return `
    <div class="resumo-item">
      <span class="resumo-rotulo">${rotulo}</span>
      <span class="resumo-valor">${valor}</span>
      <span class="resumo-sub">${sub}</span>
    </div>`;
}

export function renderProjetoDetalhe(id) {
  const p = getProjetoById(id);
  if (!p) return;
  const k = kpisDe(p);
  const aberto = p.situacao === 'ANDAMENTO';
  const inicio = new Date(p.inicio + 'T00:00:00').toLocaleDateString('pt-BR');

  $('projetoCabeca').innerHTML = `
    <div class="cabeca">
      <span class="cabeca-nome"><span class="linha-marca" style="background:${p.cor}"></span>${escapeHtml(p.nome)}
        <span class="goal-badge${aberto ? '' : ' reached'}">${SITUACOES[p.situacao].toLowerCase()}</span></span>
      ${p.descricao ? `<span class="proj-desc">${escapeHtml(p.descricao)}</span>` : ''}
      <span class="account-label">Caixa</span>
      <span class="account-balance">${formatCurrency(p.caixa)}</span>
      <span class="cabeca-meta">desde ${inicio} · ${textoPrazo(p)}</span>
    </div>`;

  $('projetoAcoesMov').hidden = !aberto;
  $('projetoFinalizar').hidden = !aberto;
  $('projetoCancelar').hidden = !aberto;
  $('projetoReabrir').hidden = aberto;
  $('projetoKpisTitulo').textContent = aberto ? 'Indicadores até hoje' : `Resultado final (${SITUACOES[p.situacao].toLowerCase()})`;

  const virada = k.virada
    ? formatMonthShort(getFinancialCycle(new Date(k.virada)))
    : k.saidas > 0 ? 'ainda não' : 'sem saídas';
  const maior = k.custos[0];
  $('projetoKpis').innerHTML = [
    kpiHtml('Resultado', `<span class="val ${tomDe(k.resultado)}">${moedaComSinal(k.resultado)}</span>`,
      k.rentabilidade !== null ? `${pctTexto(k.rentabilidade)} do aportado` : 'retornos menos saídas'),
    kpiHtml('Aportado', formatCurrency(k.aportado), k.retirado ? `${formatCurrency(k.retirado)} retirado` : 'nada retirado'),
    kpiHtml('Retornos', formatCurrency(k.retornos), `${k.qtdRetornos} ${k.qtdRetornos === 1 ? 'registro' : 'registros'}`),
    kpiHtml('Saídas', formatCurrency(k.saidas), maior ? `maior: ${escapeHtml(nomeCategoria(maior.categoryId))}` : 'nenhuma saída'),
  ].join('');

  // O resto em lista: rótulo à esquerda, valor à direita, sem disputar destaque.
  const dado = (rotulo, valor, sub) => `
    <div class="dado"><span class="dado-rotulo">${rotulo}</span>
      <span class="dado-valor">${valor}${sub ? `<span class="dado-sub">${sub}</span>` : ''}</span></div>`;
  $('projetoDados').innerHTML = [
    dado('Duração', textoDuracao(k.duracaoMeses), k.prazoMeses !== null ? `de ${textoDuracao(k.prazoMeses)}` : 'sem prazo'),
    dado('Retorno por mês', formatCurrency(k.retornoMedioMes)),
    dado('Se pagou em', virada),
    k.esperado > 0
      ? dado('Retorno esperado', `${Math.round((k.retornos / k.esperado) * 100)}%`, `de ${formatCurrency(k.esperado)}`)
      : dado('Retorno esperado', 'não definido'),
  ].join('');

  const custos = $('projetoCustos');
  if (!k.custos.length) {
    custos.innerHTML = '<p class="prov-vazio">Nenhuma saída registrada.</p>';
  } else {
    const topo = k.custos[0].valor;
    custos.innerHTML = k.custos.map(c => `
      <div class="proj-custo">
        <span class="prov-l1"><span class="desc">${escapeHtml(nomeCategoria(c.categoryId))}</span>
          <span class="val">${formatCurrency(c.valor)}<span class="proj-pct">${Math.round((c.valor / k.saidas) * 100)}%</span></span></span>
        <span class="linha-barra"><span style="width:${(c.valor / topo) * 100}%;background:${corCategoria(c.categoryId)}"></span></span>
      </div>`).join('');
  }

  const movs = movimentosDe(id).reverse();
  const area = $('projetoMovs');
  area.innerHTML = movs.length
    ? movs.map(t => historyItemHtml(t, { semRotulo: true })).join('')
    : emptyState('inbox', 'Nenhum lançamento ainda. Comece com um aporte.');
  if (movs.length) wireHistoryItems(area);
}
