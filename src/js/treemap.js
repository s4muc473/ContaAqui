// Mapa de blocos (treemap): a área de cada bloco é proporcional ao valor.
import { escapeHtml, readableInk } from './utils.js';

// Divide o retângulo em dois grupos de soma parecida, sempre pelo lado maior,
// para os blocos ficarem perto de quadrados. Espera valores em ordem decrescente.
function repartir(itens, x, y, w, h) {
  if (itens.length === 1) return [{ ...itens[0], x, y, w, h }];
  const total = itens.reduce((a, i) => a + i.valor, 0);
  let soma = 0;
  let corte = 0;
  while (corte < itens.length - 1
    && Math.abs(total / 2 - soma - itens[corte].valor) <= Math.abs(total / 2 - soma)) {
    soma += itens[corte].valor;
    corte += 1;
  }
  if (!corte) { corte = 1; soma = itens[0].valor; }
  const parte = soma / total;
  const a = itens.slice(0, corte);
  const b = itens.slice(corte);
  return w >= h
    ? [...repartir(a, x, y, w * parte, h), ...repartir(b, x + w * parte, y, w * (1 - parte), h)]
    : [...repartir(a, x, y, w, h * parte), ...repartir(b, x, y + h * parte, w, h * (1 - parte))];
}

// itens: [{ id, nome, valor, cor, texto }]. Tocar num bloco chama aoEscolher(id).
export function renderTreemap(el, itens, { ativo = null, aoEscolher }) {
  const validos = itens.filter(i => i.valor > 0).sort((a, b) => b.valor - a.valor);
  if (!validos.length) {
    el.innerHTML = '<div class="chart-empty">Sem valores neste mês.</div>';
    return;
  }
  const soma = validos.reduce((a, i) => a + i.valor, 0);
  const largura = el.clientWidth || 340;
  const altura = el.clientHeight || 230;
  el.innerHTML = repartir(validos, 0, 0, largura, altura).map(b => {
    const pct = Math.round((b.valor / soma) * 100) + '%';
    const rotulo = escapeHtml(`${b.nome}: ${b.texto} (${pct})`);
    return `<div class="treemap-bloco" role="listitem"
      style="left:${(b.x / largura) * 100}%;top:${(b.y / altura) * 100}%;width:${(b.w / largura) * 100}%;height:${(b.h / altura) * 100}%">
      <button type="button" class="treemap-cor" data-bloco="${escapeHtml(b.id)}" aria-pressed="${b.id === ativo}"
        title="${rotulo}" aria-label="${rotulo}. Ver evolução mensal" style="background:${b.cor};color:${readableInk(b.cor)}">
        <span class="nome">${escapeHtml(b.nome)}</span>
        <span class="valor">${escapeHtml(b.texto)}</span>
        <span class="pct">${pct}</span>
      </button>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-bloco]').forEach(btn => {
    btn.addEventListener('click', () => aoEscolher(btn.dataset.bloco));
  });
}
