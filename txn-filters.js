// txn-filters.js - the search box, filters and auto-categorize buttons
(function () {
  const el = TX.el;
  const root = document.getElementById('transactions-root');
  if (!root) return;

  const state = {
    search: '', from: '', to: '', category: 'all',
    type: 'all', status: 'all', merchant: '', reviewOnly: false
  };
  TX.state = state;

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

  const ui = {};

  // Auto-categorize tools
  const toolCard = el('div', 'card');
  toolCard.appendChild(el('h3', null, 'Auto-categorize'));
  toolCard.appendChild(el('p', 'small',
    'Uses only your own past choices and your own categories. You see a preview before anything changes.'));
  ui.autoBtn = el('button', 'btn', 'Auto-categorize uncategorized');
  ui.undoBtn = el('button', 'btn-link danger', 'Undo last auto-categorize');
  toolCard.appendChild(ui.autoBtn);
  toolCard.appendChild(ui.undoBtn);

  // Search and filters
  ui.searchInput = makeInput('search');
  ui.searchInput.placeholder = 'Search description, merchant or reference';
  ui.fromInput = makeInput('date');
  ui.toInput = makeInput('date');
  ui.typeSelect = makeSelect([['all', 'All'], ['debit', 'Withdrawals'], ['credit', 'Deposits']]);
  ui.catSelect = makeSelect([['all', 'All categories']]);
  ui.statusSelect = makeSelect([
    ['all', 'Any status'],
    ['suggested', 'Suggested (review)'],
    ['auto', 'Auto-assigned'],
    ['manual', 'Set by me']
  ]);
  ui.merchantInput = makeInput('text');
  ui.merchantInput.placeholder = 'Part of a merchant name';
  ui.merchantInput.setAttribute('list', 'merchant-list');
  const merchantList = document.createElement('datalist');
  merchantList.id = 'merchant-list';

  ui.reviewBox = document.createElement('input');
  ui.reviewBox.type = 'checkbox';
  const reviewRow = el('label', 'check-row');
  reviewRow.appendChild(ui.reviewBox);
  reviewRow.appendChild(el('span', null, 'Needs review only (extraction warnings)'));

  ui.clearBtn = el('button', 'btn-link', 'Clear all filters');

  const grid = el('div', 'filters-grid');
  grid.appendChild(field('From date', ui.fromInput));
  grid.appendChild(field('To date', ui.toInput));
  grid.appendChild(field('Type', ui.typeSelect));
  grid.appendChild(field('Category', ui.catSelect));
  grid.appendChild(field('Status', ui.statusSelect));
  grid.appendChild(field('Merchant', ui.merchantInput));

  const moreBox = el('details', 'filters');
  moreBox.appendChild(el('summary', null, 'More filters'));
  moreBox.appendChild(grid);
  moreBox.appendChild(merchantList);
  moreBox.appendChild(reviewRow);
  moreBox.appendChild(ui.clearBtn);

  const searchCard = el('div', 'card');
  searchCard.appendChild(ui.searchInput);
  searchCard.appendChild(moreBox);

  ui.summaryEl = el('div', 'card');
  ui.statusEl = el('p', 'small', '');
  ui.listEl = el('div', 'txn-list');
  ui.moreWrap = el('div');

  root.appendChild(toolCard);
  root.appendChild(searchCard);
  root.appendChild(ui.summaryEl);
  root.appendChild(ui.statusEl);
  root.appendChild(ui.listEl);
  root.appendChild(ui.moreWrap);

  TX.ui = ui;
  TX.say = function (msg) {
    ui.statusEl.textContent = msg;
  };

  TX.fillCategorySelect = function () {
    const prev = state.category;
    ui.catSelect.replaceChildren();
    const add = (value, label) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      ui.catSelect.appendChild(opt);
    };
    add('all', 'All categories');
    add('none', 'Uncategorized');
    TX.sortedTops().forEach(top => {
      const subs = TX.subsOf(top.id);
      add('t:' + top.id, top.name + (subs.length ? ' (incl. subcategories)' : ''));
      subs.forEach(sub => add('c:' + sub.id, '   ' + top.name + ' › ' + sub.name));
    });
    const exists = Array.from(ui.catSelect.options).some(o => o.value === prev);
    ui.catSelect.value = exists ? prev : 'all';
    state.category = ui.catSelect.value;
  };

  TX.fillMerchantList = function () {
    const counts = {};
    TX.allTxns.forEach(t => {
      if (t.counterparty) counts[t.counterparty] = (counts[t.counterparty] || 0) + 1;
    });
    const names = Object.keys(counts).sort((a, b) => counts[b] - counts[a]).slice(0, 200);
    merchantList.replaceChildren();
    names.forEach(n => {
      const o = document.createElement('option');
      o.value = n;
      merchantList.appendChild(o);
    });
  };

  TX.applyFilters = function () {
    const f = state;
    const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
    const merch = f.merchant.toLowerCase().trim();
    let catSet = null;
    let uncategorizedOnly = false;

    if (f.category === 'none') {
      uncategorizedOnly = true;
    } else if (f.category.indexOf('t:') === 0) {
      const id = +f.category.slice(2);
      catSet = new Set([id].concat(TX.subsOf(id).map(c => c.id)));
    } else if (f.category.indexOf('c:') === 0) {
      catSet = new Set([+f.category.slice(2)]);
    }

    return TX.allTxns.filter(t => {
      if (f.type !== 'all' && t.direction !== f.type) return false;
      if (f.from && (!t.date || t.date < f.from)) return false;
      if (f.to && (!t.date || t.date > f.to)) return false;
      if (uncategorizedOnly && t.categoryId != null) return false;
      if (catSet && !catSet.has(t.categoryId)) return false;
      if (f.reviewOnly && !t.needsReview) return false;
      if (f.status !== 'all') {
        const src = t.categorySource || '';
        if (f.status === 'suggested' && src !== 'auto-suggested') return false;
        if (f.status === 'auto' && src !== 'auto-high') return false;
        if (f.status === 'manual' && TRUSTED_SOURCES.indexOf(src) === -1) return false;
      }
      if (merch && (t.counterparty || '').toLowerCase().indexOf(merch) === -1) return false;
      for (const w of words) {
        if (t._hay.indexOf(w) === -1) return false;
      }
      return true;
    });
  };
})();
