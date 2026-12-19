// Entry point: the checkout, install wizard and admin console share one
// HTML shell and are loaded on demand so payers never download admin code.

const app = document.getElementById('app');
const path = location.pathname;

async function start() {
  if (path.startsWith('/cashier/')) {
    const tradeId = decodeURIComponent(path.slice('/cashier/'.length).split('/')[0] || '');
    const { renderCashier } = await import('./pages/cashier.js');
    renderCashier(app, tradeId);
  } else if (path === '/install' || path.startsWith('/install/')) {
    const { renderInstall } = await import('./pages/install.js');
    renderInstall(app);
  } else {
    const { startAdmin } = await import('./admin/app.js');
    startAdmin(app);
  }
}

start().catch((error) => {
  app.textContent = `页面加载失败：${error && error.message ? error.message : error}`;
});
