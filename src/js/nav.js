import { $ } from './utils.js';

let hooks = {};

export function setTabHooks(next) {
  hooks = next;
}

// Telas de detalhe ficam fora do menu: acendem o item da lista de onde vieram.
const MENU_DE = { tabReserveDetail: 'tabReserve', tabProjetoDetalhe: 'tabProjetos' };

export function showTab(tabId) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  $(tabId).classList.add('active');
  const noMenu = MENU_DE[tabId] || tabId;
  document.querySelectorAll('.menu-panel button[data-tab]').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === noMenu);
  });
  $('menuOverlay').classList.remove('open');
  window.scrollTo({ top: 0 });
  hooks[tabId]?.();
}
