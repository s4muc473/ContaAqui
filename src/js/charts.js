import { $, formatCurrency, isVisible, escapeHtml } from './utils.js';
import { renderTreemap } from './treemap.js';
import { formatMonthLabel, formatMonthShort, cicloAtual } from './cycle.js';
import { ui } from './ui-state.js';
import {
  buildMonthlyData,
  buildGoalsAggregateByCycle,
  buildReserveBalanceByCycle,
  buildCategoryTotals,
  buildCategorySeries,
  comVariacao,
  buildFlowSeries,
  buildReserveFlowSeries,
} from './selectors.js';

const charts = {};

// Cores por posição no ranking de categorias. As cores das próprias categorias
// costumam ser parecidas (vários vermelhos), o que tornava barras e fatias
// indistinguíveis. Matizes bem separados, todos com contraste sobre fundo claro.
const PALETA_RANKING = [
  '#2563eb', '#ea580c', '#16a34a', '#9333ea', '#0891b2',
  '#db2777', '#ca8a04', '#475569', '#65a30d', '#b91c1c',
];

// Todas as categorias aparecem, sem agrupar. Depois da paleta, cada cor nova anda o
// ângulo áureo na roda de matizes, para vizinhas não ficarem parecidas.
function corDoRanking(i) {
  if (i < PALETA_RANKING.length) return PALETA_RANKING[i];
  const n = i - PALETA_RANKING.length;
  return hslParaHex((20 + n * 137.5) % 360, 0.45, n % 2 ? 0.3 : 0.42);
}

// Em hex porque readableInk() e a transparência das barras partem desse formato.
function hslParaHex(h, s, l) {
  const canal = n => {
    const k = (n + h / 30) % 12;
    const v = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${canal(0)}${canal(8)}${canal(4)}`;
}

function rankingColorido(totals) {
  return totals.map((t, i) => ({ ...t, color: corDoRanking(i) }));
}
// Cores de apoio vêm dos tokens do CSS, para acompanhar o tema claro/escuro.
// Lidas na hora de desenhar; ao trocar o tema os gráficos são recriados.
function cor(token) {
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
}

// Texto e linhas padrão do Chart.js (eixos, legenda) seguem o tema.
export function aplicarTemaGraficos() {
  Chart.defaults.color = cor('--muted');
  Chart.defaults.borderColor = cor('--grade');
}
const MONO = { size: 10, family: 'IBM Plex Mono' };

function shortCurrency(v) {
  const abs = Math.abs(v);
  if (abs >= 1000) return (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + 'k';
  return String(v);
}

export function destroyChart(id) {
  if (charts[id]) {
    try { charts[id].destroy(); } catch (e) {}
    delete charts[id];
  }
}

function box(canvas) {
  return canvas.closest('.chart-box');
}

function showEmpty(canvas, message) {
  destroyChart(canvas.id);
  canvas.style.display = 'none';
  const parent = box(canvas);
  let el = parent.querySelector('.chart-empty');
  if (!el) {
    el = document.createElement('div');
    el.className = 'chart-empty';
    parent.appendChild(el);
  }
  el.textContent = message;
}

function hideEmpty(canvas) {
  canvas.style.display = '';
  box(canvas)?.querySelector('.chart-empty')?.remove();
}

// Escreve o valor na ponta de cada barra, para não depender de tooltip.
// Plugin local (sem CDN extra): ligado por gráfico em options.plugins.valorNaBarra.
const valorNaBarra = {
  id: 'valorNaBarra',
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts || !opts.format) return;
    const { ctx } = chart;
    const horizontal = chart.options.indexAxis === 'y';
    ctx.save();
    ctx.font = '600 11px "IBM Plex Mono", monospace';
    ctx.fillStyle = cor('--ink');
    chart.data.datasets.forEach((ds, i) => {
      chart.getDatasetMeta(i).data.forEach((bar, j) => {
        const v = ds.data[j];
        if (v == null) return;
        const texto = opts.format(v);
        if (horizontal) {
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(texto, bar.x + 6, bar.y);
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = v < 0 ? 'top' : 'bottom';
          ctx.fillText(texto, bar.x, v < 0 ? bar.y + 4 : bar.y - 4);
        }
      });
    });
    ctx.restore();
  },
};

// Acima de 999% a porcentagem deixa de ser legível: "75x" diz o mesmo melhor.
function textoVariacao(v) {
  if (v.novo) return 'novo';
  if (v.pct > 999) return Math.round(v.vezes).toLocaleString('pt-BR') + 'x';
  if (!v.pct) return '0%';
  return (v.pct > 0 ? '+' : '−') + Math.abs(v.pct) + '%';
}

function descreverVariacao(v) {
  if (v.novo) return 'Primeiro mês com valor';
  return `${textoVariacao(v)}${v.pct > 999 ? ' o valor de' : ' contra'} ${formatMonthShort(v.base)}`;
}

// Gastar mais é ruim e receber mais é bom: a cor segue o efeito, não o sentido.
function corVariacao(v, tipo) {
  if (v.novo || !v.pct) return cor('--muted');
  return (v.pct > 0) === (tipo === 'ENTRY') ? cor('--ok') : cor('--danger');
}

// Escreve a variação acima de cada barra. Rótulo que cairia sobre outro sobe até
// achar espaço, para nenhum mês ficar sem o número.
const variacaoNaBarra = {
  id: 'variacaoNaBarra',
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts || !opts.serie) return;
    const { ctx } = chart;
    const ocupados = [];
    ctx.save();
    ctx.font = '600 10px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = cor('--surface');
    chart.getDatasetMeta(0).data.forEach((barra, i) => {
      const v = opts.serie[i].variacao;
      if (!v) return;
      const texto = textoVariacao(v);
      const meia = ctx.measureText(texto).width / 2;
      const x = Math.min(barra.x, chart.width - meia - 1);
      let y = barra.y - opts.distancia;
      const bate = () => ocupados.some(o => Math.abs(o.x - x) < o.meia + meia + 2 && Math.abs(o.y - y) < 11);
      while (bate() && y > 12) y -= 1;
      ocupados.push({ x, y, meia });
      ctx.strokeText(texto, x, y);
      ctx.fillStyle = corVariacao(v, opts.tipo);
      ctx.fillText(texto, x, y);
    });
    ctx.restore();
  },
};

// O eixo da busca precisa acompanhar o eixo das barras: o padrão do Chart.js é 'x'
// mesmo em barra horizontal, e aí o toque numa linha abria o balão de outra.
function baseOptions({ legend = true, money = true, horizontal = false } = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false, axis: horizontal ? 'y' : 'x' },
    animation: { duration: 300 },
    plugins: {
      legend: legend
        ? { labels: { boxWidth: 12, boxHeight: 12, padding: 10, font: { size: 11, family: 'IBM Plex Sans' } } }
        : { display: false },
      tooltip: {
        padding: 10,
        titleFont: { size: 12, family: 'IBM Plex Sans' },
        bodyFont: { size: 13, family: 'IBM Plex Mono', weight: '600' },
        callbacks: money
          ? { label: ctx => `${ctx.dataset.label}: ${formatCurrency(ctx.raw)}` }
          : {},
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        grid: { color: cor('--grade'), drawTicks: false },
        border: { display: false },
        ticks: { font: MONO, padding: 6, maxTicksLimit: 5, callback: shortCurrency },
      },
      x: {
        grid: { display: false },
        border: { color: cor('--grade') },
        ticks: { font: { size: 10 }, maxRotation: 0, autoSkipPadding: 12 },
      },
    },
  };
}

function area(color) {
  return {
    borderColor: color,
    backgroundColor: color + '26',
    fill: true,
    tension: 0.35,
    borderWidth: 2,
    pointRadius: 3,
    pointBackgroundColor: color,
    pointHoverRadius: 5,
  };
}

function linha(color) {
  return {
    borderColor: color,
    fill: false,
    tension: 0.35,
    borderWidth: 2,
    pointRadius: 3,
    pointBackgroundColor: color,
    pointHoverRadius: 5,
  };
}

function dashed(color) {
  return {
    borderColor: color,
    borderDash: [6, 5],
    fill: false,
    tension: 0.35,
    borderWidth: 2,
    pointRadius: 3,
    pointBackgroundColor: color,
  };
}

function lineChart(canvas, labels, datasets, options) {
  hideEmpty(canvas);
  destroyChart(canvas.id);
  charts[canvas.id] = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { labels, datasets },
    options: options || baseOptions(),
  });
}

export function renderAllCharts() {
  const data = buildMonthlyData();
  const labels = data.map(d => formatMonthShort(d.name));

  renderFlowChart();
  renderGoalsChart(data, labels);
  renderGrowthChart(data, labels);
}

// No celular o fluxo mostra o ciclo atual, os 4 anteriores e os 4 seguintes; o resto
// aparece rolando para os lados. No desktop cabe tudo.
const CICLOS_DE_CADA_LADO = 4;
const CICLOS_VISIVEIS = CICLOS_DE_CADA_LADO * 2 + 1;
const telaLarga = matchMedia('(min-width:1024px)');
telaLarga.addEventListener('change', () => renderFlowChart());

// O eixo de valores fica fora da área que rola: copia as marcas calculadas pelo Chart.js.
const eixoFixo = {
  id: 'eixoFixo',
  afterLayout(chart) {
    const { y } = chart.scales;
    $('fluxoEixo').innerHTML = y.ticks
      .map((t, i) => `<span style="top:${y.getPixelForTick(i)}px">${escapeHtml(String(t.label))}</span>`)
      .join('');
  },
};

// O Chart.js só respeita as bordas do canvas, que aqui é maior que a tela: segura o
// balão dentro do trecho visível.
const balaoVisivel = {
  id: 'balaoVisivel',
  beforeTooltipDraw(chart, { tooltip }) {
    const rolagem = $('fluxoRolagem');
    const min = rolagem.scrollLeft + 2;
    const max = rolagem.scrollLeft + rolagem.clientWidth - tooltip.width - 2;
    tooltip.x = Math.max(min, Math.min(tooltip.x, max));
  },
};

function renderFluxoRolavel(canvas, serie, datasets) {
  const rolagem = $('fluxoRolagem');
  canvas.parentElement.style.width = `${(serie.length / CICLOS_VISIVEIS) * 100}%`;
  rolagem.tabIndex = 0;

  const opcoes = baseOptions({ legend: false });
  opcoes.plugins.tooltip.caretSize = 0;
  opcoes.plugins.tooltip.callbacks.title = itens => formatMonthLabel(serie[itens[0].dataIndex].name);
  opcoes.scales.y.ticks.display = false;
  opcoes.scales.x.offset = true;
  opcoes.scales.x.ticks = { font: { size: 11 }, maxRotation: 0, autoSkip: false };

  hideEmpty(canvas);
  destroyChart(canvas.id);
  const chart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    // Mês e ano em duas linhas, para todos os rótulos caberem.
    data: { labels: serie.map(d => formatMonthShort(d.name).split('/')), datasets },
    options: opcoes,
    plugins: [eixoFixo, balaoVisivel],
  });
  charts[canvas.id] = chart;

  const legenda = $('fluxoLegenda');
  legenda.innerHTML = datasets.map((d, i) => `<button type="button" data-serie="${i}" aria-pressed="true">
    <i class="${d.borderDash ? 'prevista' : ''}" style="border-color:${d.borderColor}" aria-hidden="true"></i>${d.label}</button>`).join('');
  legenda.querySelectorAll('button').forEach((btn, i) => btn.addEventListener('click', () => {
    const mostrar = !chart.isDatasetVisible(i);
    chart.setDatasetVisibility(i, mostrar);
    btn.setAttribute('aria-pressed', mostrar);
    chart.update();
  }));

  const atual = serie.findIndex(d => d.name >= cicloAtual());
  const primeiro = (atual < 0 ? serie.length : atual) - CICLOS_DE_CADA_LADO;
  rolagem.scrollLeft = Math.max(0, primeiro) * (rolagem.clientWidth / CICLOS_VISIVEIS);
}

export function renderFlowChart() {
  const canvas = $('homeChart');
  if (!canvas || !isVisible(canvas.closest('.tab-content'))) return;

  canvas.parentElement.style.width = '';
  $('fluxoRolagem').removeAttribute('tabindex');
  $('fluxoEixo').innerHTML = '';
  $('fluxoLegenda').innerHTML = '';

  const serie = buildFlowSeries();
  $('fluxoRolagem').hidden = !serie.length;
  if (!serie.length) { showEmpty(canvas, 'Registre sua primeira entrada para ver o fluxo mensal.'); return; }

  const temProjecao = serie.some(d => d.projEntradas !== null || d.projSaidas !== null);
  const datasets = [
    { label: 'Entradas', data: serie.map(d => d.entradas), ...area('#16a34a') },
    { label: 'Saídas', data: serie.map(d => d.gastos), ...linha('#dc2626') },
  ];
  if (temProjecao) {
    datasets.push(
      { label: 'Entradas previstas', data: serie.map(d => d.projEntradas), ...dashed('#16a34a') },
      { label: 'Saídas previstas', data: serie.map(d => d.projSaidas), ...dashed('#dc2626') },
    );
  }

  if (!telaLarga.matches && serie.length > CICLOS_VISIVEIS) {
    renderFluxoRolavel(canvas, serie, datasets);
    return;
  }
  lineChart(canvas, serie.map(d => formatMonthShort(d.name)), datasets);
}

export function renderGoalsChart(data = buildMonthlyData(), labels) {
  const canvas = $('reserveGoalsChart');
  if (!canvas || !isVisible(canvas.closest('.tab-content'))) return;
  if (!data.length) { showEmpty(canvas, 'Sem movimentações para acompanhar.'); return; }

  const goals = buildGoalsAggregateByCycle(data);
  if (!goals.some(g => g.target > 0)) {
    showEmpty(canvas, 'Nenhuma meta ativa. Ative uma meta em alguma reserva.');
    return;
  }

  lineChart(canvas, labels || data.map(d => formatMonthShort(d.name)), [
    { label: 'Guardado', data: buildReserveBalanceByCycle(data), ...area('#16a34a') },
    { label: 'Meta agregada', data: goals.map(g => g.target), ...dashed('#7c3aed') },
  ]);
}

export function renderGrowthChart(data = buildMonthlyData(), labels) {
  const canvas = $('reserveGrowthChart');
  if (!canvas || !isVisible(canvas.closest('.tab-content'))) return;
  if (!data.length) { showEmpty(canvas, 'Sem movimentações para comparar.'); return; }

  lineChart(canvas, labels || data.map(d => formatMonthShort(d.name)), [
    { label: 'Guardado', data: data.map(d => d.crescimento), ...area('#16a34a') },
    { label: 'Resgates', data: data.map(d => d.resgates), ...dashed('#ea580c') },
  ]);
}

export function renderReserveDetailChart(reserveId) {
  const canvas = $('reserveDetailChart');
  if (!canvas || !isVisible(canvas.closest('.tab-content'))) return;

  const serie = buildReserveFlowSeries(reserveId);
  const temMovimento = serie.some(s => s.crescimento || s.resgates || s.projGuardar !== null);
  if (!temMovimento) {
    showEmpty(canvas, 'Esta reserva ainda não tem movimentações.');
    return;
  }

  const temProjecao = serie.some(s => s.projGuardar !== null || s.projResgatar !== null);
  const datasets = [
    { label: 'Guardado', data: serie.map(s => s.crescimento), ...area('#16a34a') },
    { label: 'Resgates', data: serie.map(s => s.resgates), ...linha('#ea580c') },
  ];
  if (temProjecao) {
    datasets.push(
      { label: 'Guardar previsto', data: serie.map(s => s.projGuardar), ...dashed('#16a34a') },
      { label: 'Resgate previsto', data: serie.map(s => s.projResgatar), ...dashed('#ea580c') },
    );
  }

  lineChart(canvas, serie.map(s => formatMonthShort(s.name)), datasets);
}

export function renderMonthFluxChart(monthData, aoEscolher) {
  const el = $('monthFluxMap');
  if (!el) return;
  renderTreemap(el, [
    { id: 'ENTRY', nome: 'Entradas', valor: monthData.entradas, cor: '#16a34a', texto: formatCurrency(monthData.entradas) },
    { id: 'EXPENSE', nome: 'Saídas', valor: monthData.gastos, cor: '#dc2626', texto: formatCurrency(monthData.gastos) },
  ], { aoEscolher });
}

export function renderBalanceBarsChart(data) {
  const canvas = $('balanceBarsChart');
  if (!canvas) return;
  if (!data.length) { showEmpty(canvas, 'Sem dados no período.'); return; }
  hideEmpty(canvas);

  const saldos = data.map(d => d.saldo);
  destroyChart('balanceBarsChart');
  charts['balanceBarsChart'] = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: data.map(d => formatMonthShort(d.name)),
      datasets: [{
        label: 'Saldo',
        data: saldos,
        backgroundColor: saldos.map(s => (s >= 0 ? '#16a34a' : '#dc2626')),
        borderRadius: 6,
        barPercentage: 0.62,
        categoryPercentage: 0.85,
      }],
    },
    options: {
      ...baseOptions({ legend: false }),
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: items => formatMonthLabel(data[items[0].dataIndex].name),
            label: ctx => 'Saldo: ' + (ctx.raw >= 0 ? '+' : '') + formatCurrency(ctx.raw),
          },
        },
        valorNaBarra: data.length <= 6 ? { format: v => (v > 0 ? '+' : '') + shortCurrency(Math.round(v)) } : false,
      },
      layout: { padding: { top: 18, bottom: 18 } },
      scales: {
        y: {
          grid: {
            color: ctx => (ctx.tick.value === 0 ? cor('--ink') : cor('--grade')),
            lineWidth: ctx => (ctx.tick.value === 0 ? 1.5 : 1),
            drawTicks: false,
          },
          border: { display: false },
          ticks: { font: MONO, padding: 6, maxTicksLimit: 5, callback: v => (v > 0 ? '+' : '') + shortCurrency(v) },
        },
        x: { grid: { display: false }, border: { color: cor('--grade') }, ticks: { font: { size: 10 }, maxRotation: 0, autoSkipPadding: 8 } },
      },
    },
    plugins: [valorNaBarra],
  });
}

// Valor de ui.categoriaAberta que mostra a soma do tipo, e não uma categoria.
export const TOTAL_DO_TIPO = '__total__';
const MESES_NA_EVOLUCAO = 12;

// Mapa de categorias e, abaixo dele, o ranking ou a evolução do bloco escolhido.
export function renderCategoriesMap() {
  const el = $('categoriesMap');
  const lista = $('catRanking');
  const painel = $('catEvolucao');
  if (!el || !lista || !painel || !ui.selectedMonth) return;

  const isEntry = ui.selectedCategoryType === 'ENTRY';
  const totals = rankingColorido(buildCategoryTotals(ui.selectedMonth, ui.selectedCategoryType));
  const soma = totals.reduce((a, t) => a + t.total, 0);
  const pct = v => (soma ? Math.round((v / soma) * 100) : 0) + '%';
  const sinal = isEntry ? '+' : '−';

  const aberta = ui.categoriaAberta === TOTAL_DO_TIPO
    ? { id: TOTAL_DO_TIPO, name: isEntry ? 'Todas as entradas' : 'Todas as saídas', color: isEntry ? '#16a34a' : '#dc2626' }
    : totals.find(t => t.id === ui.categoriaAberta) || null;
  // Trocou para um mês sem essa categoria: volta ao ranking.
  if (!aberta) ui.categoriaAberta = null;

  el.hidden = !totals.length;
  if (totals.length) {
    renderTreemap(el, totals.map(t => ({
      id: t.id, nome: t.name, valor: t.total, cor: t.color, texto: sinal + formatCurrency(t.total),
    })), {
      ativo: ui.categoriaAberta,
      aoEscolher: id => (id === ui.categoriaAberta ? fecharEvolucao() : abrirEvolucao(id)),
    });
  } else {
    el.innerHTML = '';
  }

  lista.hidden = !!aberta || !totals.length;
  lista.innerHTML = totals.map(t => `<li>
    <button type="button" data-categoria="${escapeHtml(t.id)}">
      <span class="dot" style="background:${t.color}"></span>
      <span class="name">${escapeHtml(t.name)}</span>
      <span class="pct">${pct(t.total)}</span>
      <span class="val">${sinal}${formatCurrency(t.total)}</span>
      <i class="fas fa-chevron-right" aria-hidden="true"></i>
    </button>
  </li>`).join('');
  lista.querySelectorAll('[data-categoria]').forEach(btn => {
    btn.addEventListener('click', () => abrirEvolucao(btn.dataset.categoria));
  });

  renderEvolucao(painel, aberta);
}

export function abrirEvolucao(id) {
  ui.categoriaAberta = id;
  renderCategoriesMap();
  const painel = $('catEvolucao');
  painel.querySelector('.evolucao-voltar')?.focus({ preventScroll: true });
  const suave = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  painel.scrollIntoView({ block: 'nearest', behavior: suave ? 'smooth' : 'auto' });
}

function fecharEvolucao() {
  const id = ui.categoriaAberta;
  ui.categoriaAberta = null;
  renderCategoriesMap();
  // O botão que tinha o foco sumiu: devolve para a linha da categoria.
  [...document.querySelectorAll('#catRanking [data-categoria]')]
    .find(b => b.dataset.categoria === id)?.focus({ preventScroll: true });
}

function renderEvolucao(painel, aberta) {
  destroyChart('categoriaChart');
  painel.hidden = !aberta;
  if (!aberta) { painel.innerHTML = ''; return; }

  const tipo = ui.selectedCategoryType;
  // O total sai de buildMonthlyData para bater com os cards, que contam resgates
  // de reserva como entrada.
  const completa = comVariacao(aberta.id === TOTAL_DO_TIPO
    ? buildMonthlyData().map(c => ({ name: c.name, total: tipo === 'ENTRY' ? c.entradas : c.gastos }))
    : buildCategorySeries([aberta.id], tipo));

  // No máximo 12 meses, para os rótulos caberem no celular. A janela termina no mês
  // mais recente, ou recua o bastante para incluir o mês selecionado.
  const iSelecionado = completa.findIndex(s => s.name === ui.selectedMonth);
  const inicio = Math.max(0, Math.min(completa.length - MESES_NA_EVOLUCAO, iSelecionado));
  const serie = completa.slice(inicio, inicio + MESES_NA_EVOLUCAO);

  const doMes = serie.find(s => s.name === ui.selectedMonth)?.total || 0;
  // Só entram na média os meses com valor: mês em que a categoria nem era usada
  // puxaria o número para baixo sem dizer nada.
  const comValor = serie.filter(s => s.total > 0);
  const media = comValor.length ? comValor.reduce((a, s) => a + s.total, 0) / comValor.length : 0;
  const varMes = completa[iSelecionado]?.variacao;
  const emAberto = ui.selectedMonth === cicloAtual();

  painel.innerHTML = `
    <button type="button" class="evolucao-voltar"><i class="fas fa-arrow-left" aria-hidden="true"></i> Voltar ao ranking</button>
    <h5><span class="dot" style="background:${aberta.color}"></span><span class="name">${escapeHtml(aberta.name)}</span></h5>
    <dl>
      <div><dt>${formatMonthShort(ui.selectedMonth)}</dt><dd>${formatCurrency(doMes)}</dd></div>
      <div><dt>Média (${comValor.length} ${comValor.length === 1 ? 'mês' : 'meses'})</dt><dd>${formatCurrency(media)}</dd></div>
      ${varMes && !varMes.novo ? `<div><dt>Contra ${formatMonthShort(varMes.base)}${emAberto ? ' (mês em andamento)' : ''}</dt><dd style="color:${corVariacao(varMes, tipo)}">${textoVariacao(varMes)}</dd></div>` : ''}
    </dl>
    <div class="chart-box"><canvas id="categoriaChart" role="img"></canvas></div>`;
  painel.querySelector('.evolucao-voltar').addEventListener('click', fecharEvolucao);

  const canvas = $('categoriaChart');
  canvas.setAttribute('aria-label', `Evolução mensal de ${aberta.name}: `
    + serie.map(s => `${formatMonthShort(s.name)} ${formatCurrency(s.total)}`
      + (s.variacao ? ` (${descreverVariacao(s.variacao)})` : '')).join(', '));

  const opcoes = baseOptions({ legend: false });
  const mostraValor = serie.length <= 6;
  opcoes.layout = { padding: { top: mostraValor ? 36 : 28 } };
  opcoes.plugins.tooltip.callbacks = {
    title: itens => formatMonthLabel(serie[itens[0].dataIndex].name),
    label: ctx => formatCurrency(ctx.raw),
    afterLabel: ctx => {
      const v = serie[ctx.dataIndex].variacao;
      return v ? descreverVariacao(v) : '';
    },
  };
  opcoes.plugins.variacaoNaBarra = { serie, tipo, distancia: mostraValor ? 18 : 4 };
  opcoes.plugins.valorNaBarra = mostraValor ? { format: v => shortCurrency(Math.round(v)) } : false;

  charts['categoriaChart'] = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: serie.map(s => formatMonthShort(s.name)),
      datasets: [{
        label: aberta.name,
        data: serie.map(s => s.total),
        // Cor cheia no mês selecionado; os outros ficam mais claros.
        backgroundColor: serie.map(s => aberta.color + (s.name === ui.selectedMonth ? '' : '73')),
        borderRadius: 6,
        barPercentage: 0.7,
        categoryPercentage: 0.85,
        maxBarThickness: 56,
      }],
    },
    options: opcoes,
    plugins: [valorNaBarra, variacaoNaBarra],
  });
}
