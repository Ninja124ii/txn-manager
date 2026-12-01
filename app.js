// Navigation
const navButtons = document.querySelectorAll('#bottom-nav button');
const pages = document.querySelectorAll('.page');

navButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.page;
    navButtons.forEach(b => b.classList.toggle('active', b === btn));
    pages.forEach(p => p.classList.toggle('active', p.id === 'page-' + target));
    window.scrollTo(0, 0);
  });
});

// Startup checks
async function init() {
  const dbStatus = document.getElementById('db-status');
  try {
    await openDB();
    dbStatus.textContent = 'Ready ✅';
    document.getElementById('count-transactions').textContent = await dbCount('transactions');
    document.getElementById('count-categories').textContent = await dbCount('categories');
    document.getElementById('count-rules').textContent = await dbCount('rules');
  } catch (err) {
    dbStatus.textContent = 'Error: ' + err.message;
  }
  document.getElementById('persist-status').textContent = await requestPersistentStorage();
}

init();
