// transactions.js - list, search, filter and categorise transactions
(function () {
  const root = document.getElementById('transactions-root');
  if (!root) return;

  const PAGE_SIZE = 50;
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  let allTxns = [];
  let categories = [];
  let visible = PAGE_SIZE;
  const state = { search: '', from: '', to: '', category: 'all', type: 'all', merchant: '', reviewOnly: false };

  // Safe element builder (text only, never runs as code)
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function formatINR(paise) {
    return '₹' + (paise / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function formatDate(t) {
    if (t.date) {
      const parts = t.date.split('-');
      return parts[2] + ' ' + MONTH_NAMES[+parts[1] - 1] + ' ' + parts[0];
    }
    return t.dateText || '?';
  }

  // ---------- Loading data ----------
  async function loadData() {
    const db = await openDB();
    const txns = await reqToPromise(db.transaction('transactions').objectStore('transactions').getAll());
    const cats = await reqToPromise(db.transaction('categories').objectStore('categories').getAll());
    txns.forEach(t => {
      t._hay = ((t.description || '') + ' ' + (t.counterparty || '') + ' ' + (t.reference || '')).toLowerCase();
    });
    txns.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id - a.id);
    allTxns = txns;
    categories = cats;
  }

  function sortedTops() {
    return categories
      .filter(c => c.parentId == null)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }

  function subsOf(topId) {
    return categories
      .filter(c => c.parentId === topId)
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }

  function catLabel(id) {
    if (id == null) return 'Uncategorized';
    const c = categories.find(x => x.id === id);
    if (!c) return 'Uncategorized';
    if (c.parentId != null) {
      const p = categories.find(x => x.id === c.parentId);
      return (p ? p.name + ' › ' : '') + c.name;
    }
    return c.name;
  }

  // ---------- Saving a category choice ----------
  async function applyCategory(list, newId, source) {
    const db = await openDB();
    const tx = db.transaction(['transactions', 'corrections'], 'readwrite');
    const store = tx.objectStore('transactions');
    const corr = tx.objectStore('corrections');
    const now = new Date().toISOString();

    list.forEach(t => {
      const prevId = t.categoryId == null ? null : t.categoryId;
      const g = store.get(t.id);
      g.onsuccess = () => {
        const rec = g.result;
        if (!rec) return;
        rec.categoryId = newId;
        rec.categorySource = newId == null ? null : source;
        rec.categorizedAt = newId == null ? null : now;
        store.put(rec);
        corr.add({
          transactionId: rec.id,
          date: rec.date,
          description: rec.description,
          counterparty: rec.counterparty || null,
          mode: rec.mode || null,
          direction: rec.direction,
          amountPaise: rec.amountPaise,
          fromCategoryId: prevId,
          toCategoryId: newId,
          source: source,
          at: now
        });
      };
    });

    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Cancelled'));
    });

    list.forEach(t => {
      t.categoryId = newId;
      t.categorySource = newId == null ? null : source;
    });
  }

  async function offerSameMerchant(t, newId) {
    const key = (t.counterparty || '').trim().toLowerCase();
    if (!key) return;
    const others = allTxns.filter(o =>
      o.id !== t.id &&
      o.categoryId == null &&
      (o.counterparty || '').trim().toLowerCase() === key
    );
    if (!others.length) return;
    const ok = window.confirm(
      'Also set ' + others.length + ' other uncategorized transaction(s) from "' +
      t.counterparty + '" to ' + catLabel(newId) + '?\n\nYou can still change any of them later.'
    );
    if (ok) await applyCategory(others, newId, 'manual-bulk');
  }

  // ---------- Page layout ----------
  function field(labelText, control) {
    const w = el('div', 'field');
    w.appendChild(el('label', null, labelText));
    w.appendChild(control);
    return w;
  }

  function makeInput(type) {
    const i = document.createElement('input');
    i.type = type;
    i.className = 'text-input';
    return i;
  }

  function makeSelect(options) {
    const s = document.createElement('select');
    s.className = 'text-input';
    options.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o[0];
      opt.textContent = o[1];
      s.appendChild(opt);
    });
    return s;
  }

  const searchInput = makeInput('search');
  searchInput.placeholder = 'Search description, merchant or reference';

  const fromInput = makeInput('date');
  const toInput = makeInput('date');
  const typeSelect = makeSelect([['all', 'All'], ['debit', 'Withdrawals'], ['credit', 'Deposits']]);
  const catSelect = makeSelect([['all', 'All categories']]);
  const merchantInput = makeInput('text');
  merchantInput.placeholder = 'Type part of a merchant name';
  merchantInput.setAttribute('list', 'merchant-list');
  const merchantList = document.createElement('datalist');
  merchantList.id = 'merchant-list';

  const reviewBox = document.createElement('input');
  reviewBox.type = 'checkbox';
  const reviewRow = el('label', 'check-row');
  reviewRow.appendChild(reviewBox);
  reviewRow.appendChild(el('span', null, 'Needs review only (extraction warnings)'));

  const clearBtn = el('button', 'btn-link', 'Clear all filters');

  const grid = el('div', 'filters-grid');
  grid.appendChild(field('From date', fromInput));
  grid.appendChild(field('To date', toInput));
  grid.appendChild(field('Type', typeSelect));
  grid.appendChild(field('Category', catSelect));

  const moreBox = el('details', 'filters');
  moreBox.appendChild(el('summary', null, 'More filters'));
  moreBox.appendChild(grid);
  moreBox.appendChild(field('Merchant', merchantInput));
  moreBox.appendChild(merchantList);
  moreBox.appendChild(reviewRow);
  moreBox.appendChild(clearBtn);

  const searchCard = el('div', 'card');
  searchCard.appendChild(searchInput);
  searchCard.appendChild(moreBox);

  const summaryEl = el('div', 'card');
  const statusEl = el('p', 'small', '');
  const listEl = el('div', 'txn-list');
  const moreWrap = el('div');

  root.appendChild(searchCard);
  root.appendChild(summaryEl);
  root.appendChild(statusEl);
  root.appendChild(listEl);
  root.appendChild(moreWrap);

  function say(msg) {
    statusEl.textContent = msg;
  }

  function fillCategorySelect() {
    const prev = state.category;
    catSelect.replaceChildren();
    const add = (value, label) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      catSelect.appendChild(opt);
    };
    add('all', 'All categories');
    add('none', 'Uncategorized');
    sortedTops().forEach(top => {
      const subs = subsOf(top.id);
      add('t:' + top.id, top.name + (subs.length ? ' (incl. subcategories)' : ''));
      subs.forEach(sub => add('c:' + sub.id, '   ' + top.name + ' › ' + sub.name));
    });
    const exists = Array.from(catSelect.options).some(o => o.value === prev);
    catSelect.value = exists ? prev : 'all';
    state.category = catSelect.value;
  }

  function fillMerchantList() {
    const counts = {};
    allTxns.forEach(t => {
      if (t.counterparty) counts[t.counterparty] = (counts[t.counterparty] || 0) + 1;
    });
    const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 200);
    merchantList.replaceChildren();
    names.forEach(n => {
      const o = document.createElement('option');
      o.value = n;
      merchantList.appendChild(o);
    });
  }

  // ---------- Filtering ----------
  function applyFilters() {
    const f = state;
    const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
    const merch = f.merchant.toLowerCase().trim();
    let catSet = null;
    let uncategorizedOnly = false;

    if (f.category === 'none') {
      uncategorizedOnly = true;
    } else if (f.category.indexOf('t:') === 0) {
      const id = +f.category.slice(2);
      catSet = new Set([id].concat(subsOf(id).map(c => c.id)));
    } else if (f.category.indexOf('c:') === 0) {
      catSet = new Set([+f.category.slice(2)]);
    }

    return allTxns.filter(t => {
      if (f.type !== 'all' && t.direction !== f.type) return false;
      if (f.from && (!t.date || t.date < f.from)) return false;
      if (f.to && (!t.date || t.date > f.to)) return false;
      if (uncategorizedOnly && t.categoryId != null) return false;
      if (catSet && !catSet.has(t.categoryId)) return false;
      if (f.reviewOnly && !t.needsReview) return false;
      if (merch && (t.counterparty || '').toLowerCase().indexOf(merch) === -1) return false;
      for (const w of words) {
        if (t._hay.indexOf(w) === -1) return false;
      }
      return true;
    });
  }

  // ---------- Category picker (bottom sheet) ----------
  function openPicker(t) {
    const overlay = el('div', 'sheet-overlay');
    const sheet = el('div', 'sheet');
    sheet.appendChild(el('h3', null, 'Choose a category'));
    sheet.appendChild(el('div', 'txn-meta',
      (t.counterparty || t.mode || 'Transaction') + '  •  ' + formatDate(t) + '  •  ' + formatINR(t.amountPaise)));

    function item(label, newId, extra) {
      const b = el('button', 'sheet-item' + (extra ? ' ' + extra : '') +
        (t.categoryId === newId || (newId == null && t.categoryId == null) ? ' sheet-current' : ''), label);
      b.addEventListener('click', () => chooseCategory(t, newId, overlay));
      return b;
    }

    sheet.appendChild(item('Uncategorized', null, 'sheet-none'));

    if (!categories.length) {
      sheet.appendChild(el('p', 'small', 'You have no categories yet. Create some in the Categories tab.'));
    }
    sortedTops().forEach(top => {
      sheet.appendChild(item(top.name, top.id));
      subsOf(top.id).forEach(sub => sheet.appendChild(item('› ' + sub.name, sub.id, 'sheet-sub')));
    });

    const cancel = el('button', 'btn-link', 'Cancel');
    cancel.addEventListener('click', () => overlay.remove());
    sheet.appendChild(cancel);

    overlay.appendChild(sheet);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
  }

  async function chooseCategory(t, newId, overlay) {
    overlay.remove();
    try {
      await applyCategory([t], newId, 'manual');
      if (newId != null) await offerSameMerchant(t, newId);
      say(newId == null ? 'Category removed.' : 'Saved as ' + catLabel(newId) + '.');
      renderList();
    } catch (err) {
      say('Could not save: ' + err.message);
    }
  }

  // ---------- Showing the list ----------
  function txnCard(t) {
    const card = el('div', 'txn' + (t.needsReview ? ' txn-review' : ''));

    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, formatDate(t)));
    const sign = t.direction === 'debit' ? '−' : (t.direction === 'credit' ? '+' : '?');
    const cls = t.direction === 'debit' ? 'txn-debit' : (t.direction === 'credit' ? 'txn-credit' : '');
    top.appendChild(el('span', cls, sign + formatINR(t.amountPaise)));
    card.appendChild(top);

    card.appendChild(el('div', 'txn-title', t.counterparty || t.mode || 'Transaction'));
    card.appendChild(el('div', 'txn-desc clamp', t.description));

    const catBtn = el('button', 'cat-chip' + (t.categoryId == null ? ' cat-none' : ''), catLabel(t.categoryId));
    catBtn.addEventListener('click', () => openPicker(t));
    card.appendChild(catBtn);

    const det = el('details');
    det.appendChild(el('summary', null, 'Original details'));
    (t.rawLines || []).forEach(l => det.appendChild(el('div', 'raw-line', l)));
    if (t.reference) det.appendChild(el('div', 'txn-meta', 'Reference: ' + t.reference));
    det.appendChild(el('div', 'txn-meta', 'Balance after: ' + formatINR(t.balancePaise)));
    (t.flags || []).forEach(f => det.appendChild(el('div', 'txn-flag', '⚠️ ' + f)));
    card.appendChild(det);

    return card;
  }

  function summaryRow(label, value) {
    const r = el('div', 'summary-row');
    r.appendChild(el('span', null, label));
    r.appendChild(el('b', null, value));
    return r;
  }

  function renderList() {
    const filtered = applyFilters();

    let debit = 0;
    let credit = 0;
    filtered.forEach(t => {
      if (t.direction === 'debit') debit += t.amountPaise;
      if (t.direction === 'credit') credit += t.amountPaise;
    });

    summaryEl.replaceChildren();
    summaryEl.appendChild(summaryRow('Showing', filtered.length + ' of ' + allTxns.length));
    summaryEl.appendChild(summaryRow('Withdrawals', formatINR(debit)));
    summaryEl.appendChild(summaryRow('Deposits', formatINR(credit)));

    listEl.replaceChildren();
    moreWrap.replaceChildren();

    if (!allTxns.length) {
      listEl.appendChild(el('div', 'card note', 'No transactions yet. Import a statement first.'));
      return;
    }
    if (!filtered.length) {
      listEl.appendChild(el('div', 'card note', 'No transactions match these filters.'));
      return;
    }

    filtered.slice(0, visible).forEach(t => listEl.appendChild(txnCard(t)));

    if (filtered.length > visible) {
      const btn = el('button', 'btn', 'Show more (' + (filtered.length - visible) + ' left)');
      btn.addEventListener('click', () => {
        visible += PAGE_SIZE;
        renderList();
      });
      moreWrap.appendChild(btn);
    }
  }

  // ---------- Wiring ----------
  function onFilterChange() {
    state.from = fromInput.value;
    state.to = toInput.value;
    state.type = typeSelect.value;
    state.category = catSelect.value;
    state.merchant = merchantInput.value;
    state.reviewOnly = reviewBox.checked;
    visible = PAGE_SIZE;
    renderList();
  }

  let timer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.search = searchInput.value;
      visible = PAGE_SIZE;
      renderList();
    }, 200);
  });
  merchantInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(onFilterChange, 200);
  });
  [fromInput, toInput, typeSelect, catSelect].forEach(c => c.addEventListener('change', onFilterChange));
  reviewBox.addEventListener('change', onFilterChange);

  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    fromInput.value = '';
    toInput.value = '';
    typeSelect.value = 'all';
    catSelect.value = 'all';
    merchantInput.value = '';
    reviewBox.checked = false;
    state.search = '';
    onFilterChange();
  });

  async function loadAndRender() {
    try {
      await loadData();
      fillCategorySelect();
      fillMerchantList();
      renderList();
    } catch (err) {
      say('Could not load transactions: ' + err.message);
    }
  }

  // Refresh whenever you open the Txns tab (new imports, changed categories)
  const navBtn = document.querySelector('#bottom-nav button[data-page="transactions"]');
  if (navBtn) navBtn.addEventListener('click', () => { loadAndRender(); });

  loadAndRender();
})();
