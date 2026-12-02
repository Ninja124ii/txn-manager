// transactions.js - shows the list and connects everything together
(function () {
  const el = TX.el;
  const ui = TX.ui;
  if (!ui) return;
  const state = TX.state;
  let visible = TX.PAGE_SIZE;

  function txnCard(t) {
    const card = el('div', 'txn' + (t.needsReview ? ' txn-review' : ''));

    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, TX.formatDate(t)));
    const sign = t.direction === 'debit' ? '−' : (t.direction === 'credit' ? '+' : '?');
    const cls = t.direction === 'debit' ? 'txn-debit' : (t.direction === 'credit' ? 'txn-credit' : '');
    top.appendChild(el('span', cls, sign + TX.formatINR(t.amountPaise)));
    card.appendChild(top);

    card.appendChild(el('div', 'txn-title', t.counterparty || t.mode || 'Transaction'));
    card.appendChild(el('div', 'txn-desc clamp', t.description));

    const src = t.categorySource || '';
    const row = el('div', 'cat-row');
    const catBtn = el('button', 'cat-chip' + (t.categoryId == null ? ' cat-none' : ''), TX.catLabel(t.categoryId));
    catBtn.addEventListener('click', () => TX.openPicker(t));
    row.appendChild(catBtn);

    if (src === 'auto-suggested') {
      row.appendChild(el('span', 'tag tag-suggested', 'Suggested'));
      const ok = el('button', 'btn-link', '✓ Accept');
      ok.addEventListener('click', async () => {
        try {
          await TX.acceptSuggestion(t);
          TX.say('Accepted: ' + TX.catLabel(t.categoryId) + '.');
          renderList();
        } catch (err) {
          TX.say('Could not accept: ' + err.message);
        }
      });
      row.appendChild(ok);
    } else if (src === 'auto-high') {
      row.appendChild(el('span', 'tag tag-auto', 'Auto'));
    }
    card.appendChild(row);

    if (TX.isAutoSource(src) && t.categoryReason) {
      card.appendChild(el('div', 'txn-meta why', 'Why: ' + t.categoryReason));
    }

    const det = el('details');
    det.appendChild(el('summary', null, 'Original details'));
    (t.rawLines || []).forEach(l => det.appendChild(el('div', 'raw-line', l)));
    if (t.reference) det.appendChild(el('div', 'txn-meta', 'Reference: ' + t.reference));
    det.appendChild(el('div', 'txn-meta', 'Balance after: ' + TX.formatINR(t.balancePaise)));
    (t.flags || []).forEach(f => det.appendChild(el('div', 'txn-flag', '⚠️ ' + f)));
    card.appendChild(det);

    return card;
  }

  function renderList() {
    const filtered = TX.applyFilters();

    let debit = 0;
    let credit = 0;
    let uncategorized = 0;
    filtered.forEach(t => {
      if (t.direction === 'debit') debit += t.amountPaise;
      if (t.direction === 'credit') credit += t.amountPaise;
      if (t.categoryId == null) uncategorized++;
    });

    ui.summaryEl.replaceChildren();
    ui.summaryEl.appendChild(TX.summaryRow('Showing', filtered.length + ' of ' + TX.allTxns.length));
    ui.summaryEl.appendChild(TX.summaryRow('Uncategorized (in view)', String(uncategorized)));
    ui.summaryEl.appendChild(TX.summaryRow('Withdrawals', TX.formatINR(debit)));
    ui.summaryEl.appendChild(TX.summaryRow('Deposits', TX.formatINR(credit)));

    ui.listEl.replaceChildren();
    ui.moreWrap.replaceChildren();

    if (!TX.allTxns.length) {
      ui.listEl.appendChild(el('div', 'card note', 'No transactions yet. Import a statement first.'));
      return;
    }
    if (!filtered.length) {
      ui.listEl.appendChild(el('div', 'card note', 'No transactions match these filters.'));
      return;
    }

    filtered.slice(0, visible).forEach(t => ui.listEl.appendChild(txnCard(t)));

    if (filtered.length > visible) {
      const btn = el('button', 'btn', 'Show more (' + (filtered.length - visible) + ' left)');
      btn.addEventListener('click', () => {
        visible += TX.PAGE_SIZE;
        renderList();
      });
      ui.moreWrap.appendChild(btn);
    }
  }
  TX.renderList = renderList;

  function onFilterChange() {
    state.from = ui.fromInput.value;
    state.to = ui.toInput.value;
    state.type = ui.typeSelect.value;
    state.category = ui.catSelect.value;
    state.status = ui.statusSelect.value;
    state.merchant = ui.merchantInput.value;
    state.reviewOnly = ui.reviewBox.checked;
    visible = TX.PAGE_SIZE;
    renderList();
  }

  let timer = null;
  ui.searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.search = ui.searchInput.value;
      visible = TX.PAGE_SIZE;
      renderList();
    }, 200);
  });
  ui.merchantInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(onFilterChange, 200);
  });
  [ui.fromInput, ui.toInput, ui.typeSelect, ui.catSelect, ui.statusSelect]
    .forEach(c => c.addEventListener('change', onFilterChange));
  ui.reviewBox.addEventListener('change', onFilterChange);

  ui.clearBtn.addEventListener('click', () => {
    ui.searchInput.value = '';
    ui.fromInput.value = '';
    ui.toInput.value = '';
    ui.typeSelect.value = 'all';
    ui.catSelect.value = 'all';
    ui.statusSelect.value = 'all';
    ui.merchantInput.value = '';
    ui.reviewBox.checked = false;
    state.search = '';
    onFilterChange();
  });

  ui.autoBtn.addEventListener('click', () => TX.startAutoCategorize());
  ui.undoBtn.addEventListener('click', () => TX.undoLastAuto());

  async function loadAndRender() {
    try {
      await TX.loadData();
      TX.fillCategorySelect();
      TX.fillMerchantList();
      renderList();
    } catch (err) {
      TX.say('Could not load transactions: ' + err.message);
    }
  }

  // Refresh whenever you open the Txns tab (new imports, changed categories)
  const navBtn = document.querySelector('#bottom-nav button[data-page="transactions"]');
  if (navBtn) navBtn.addEventListener('click', () => { loadAndRender(); });

  loadAndRender();
})();
