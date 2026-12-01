// transactions.js - list, search, filter, categorise (by hand and automatically)
(function () {
  const root = document.getElementById('transactions-root');
  if (!root) return;

  const PAGE_SIZE = 50;
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  let allTxns = [];
  let categories = [];
  let visible = PAGE_SIZE;
  const state = {
    search: '', from: '', to: '', category: 'all',
    type: 'all', status: 'all', merchant: '', reviewOnly: false
  };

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

  function waitFor(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Cancelled'));
    });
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

  // Like catLabel, but null when the category no longer exists
  function catNameOrNull(id) {
    return categories.some(c => c.id === id) ? catLabel(id) : null;
  }

  // ---------- Saving category choices ----------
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
        rec.categoryReason = null;
        rec.categoryConfidence = null;
        rec.autoBatchId = null;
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

    await waitFor(tx);

    list.forEach(t => {
      t.categoryId = newId;
      t.categorySource = newId == null ? null : source;
      t.categoryReason = null;
      t.categoryConfidence = null;
      t.autoBatchId = null;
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

  // You confirm a suggestion: it now counts as your own decision
  async function acceptSuggestion(t) {
    const db = await openDB();
    const tx = db.transaction(['transactions', 'corrections'], 'readwrite');
    const store = tx.objectStore('transactions');
    const corr = tx.objectStore('corrections');
    const now = new Date().toISOString();
    const g = store.get(t.id);
    g.onsuccess = () => {
      const rec = g.result;
      if (!rec) return;
      rec.categorySource = 'manual-accepted';
      store.put(rec);
      corr.add({
        transactionId: rec.id,
        date: rec.date,
        description: rec.description,
        counterparty: rec.counterparty || null,
        mode: rec.mode || null,
        direction: rec.direction,
        amountPaise: rec.amountPaise,
        fromCategoryId: rec.categoryId,
        toCategoryId: rec.categoryId,
        source: 'accepted',
        at: now
      });
    };
    await waitFor(tx);
    t.categorySource = 'manual-accepted';
  }

  // ---------- Automatic categorising ----------
  async function applyAuto(results) {
    const items = results.high.map(r => ({ txn: r.txn, s: r.suggestion, source: 'auto-high' }))
      .concat(results.medium.map(r => ({ txn: r.txn, s: r.suggestion, source: 'auto-suggested' })));
    if (!items.length) return;

    const db = await openDB();
    const tx = db.transaction(['transactions', 'settings'], 'readwrite');
    const store = tx.objectStore('transactions');
    const batchId = Date.now();
    const now = new Date().toISOString();

    items.forEach(it => {
      const g = store.get(it.txn.id);
      g.onsuccess = () => {
        const rec = g.result;
        if (!rec || rec.categoryId != null) return; // never overwrite your choices
        rec.categoryId = it.s.categoryId;
        rec.categorySource = it.source;
        rec.categoryReason = it.s.reason;
        rec.categoryConfidence = it.s.level;
        rec.autoBatchId = batchId;
        rec.categorizedAt = now;
        store.put(rec);
      };
    });
    tx.objectStore('settings').put({ key: 'lastAutoBatch', batchId: batchId, at: now, count: items.length });

    await waitFor(tx);

    items.forEach(it => {
      it.txn.categoryId = it.s.categoryId;
      it.txn.categorySource = it.source;
      it.txn.categoryReason = it.s.reason;
      it.txn.categoryConfidence = it.s.level;
      it.txn.autoBatchId = batchId;
      it.txn.categorizedAt = now;
    });
  }

  function isAutoSource(src) {
    return String(src || '').indexOf('auto') === 0;
  }

  async function undoLastAuto() {
    try {
      const db = await openDB();
      const setting = await reqToPromise(db.transaction('settings').objectStore('settings').get('lastAutoBatch'));
      if (!setting) {
        say('There is no auto-categorization to undo.');
        return;
      }
      const affected = allTxns.filter(t => t.autoBatchId === setting.batchId && isAutoSource(t.categorySource));

      if (affected.length) {
        const ok = window.confirm(
          'Undo the last auto-categorization?\n\n' + affected.length +
          ' transaction(s) the app categorized will go back to Uncategorized. ' +
          'Anything you changed or accepted yourself stays as it is.'
        );
        if (!ok) return;
      }

      const tx = db.transaction(['transactions', 'settings'], 'readwrite');
      const store = tx.objectStore('transactions');
      affected.forEach(t => {
        const g = store.get(t.id);
        g.onsuccess = () => {
          const rec = g.result;
          if (!rec || rec.autoBatchId !== setting.batchId || !isAutoSource(rec.categorySource)) return;
          rec.categoryId = null;
          rec.categorySource = null;
          rec.categoryReason = null;
          rec.categoryConfidence = null;
          rec.autoBatchId = null;
          rec.categorizedAt = null;
          store.put(rec);
        };
      });
      tx.objectStore('settings').delete('lastAutoBatch');
      await waitFor(tx);

      affected.forEach(t => {
        t.categoryId = null;
        t.categorySource = null;
        t.categoryReason = null;
        t.categoryConfidence = null;
        t.autoBatchId = null;
        t.categorizedAt = null;
      });
      say(affected.length
        ? 'Undone: ' + affected.length + ' transaction(s) are uncategorized again.'
        : 'Nothing left to undo (you already changed those yourself).');
      renderList();
    } catch (err) {
      say('Could not undo: ' + err.message);
    }
  }

  function startAutoCategorize() {
    if (!categories.length) {
      say('Create some categories first (Categories tab).');
      return;
    }
    const results = categorizeAll(allTxns, catNameOrNull, formatINR);
    const total = results.high.length + results.medium.length + results.low.length;
    if (!total) {
      say('Every transaction already has a category.');
      return;
    }
    openAutoPreview(results);
  }

  function openAutoPreview(results) {
    const overlay = el('div', 'sheet-overlay');
    const sheet = el('div', 'sheet');
    sheet.appendChild(el('h3', null, 'Auto-categorize preview'));
    sheet.appendChild(summaryRow('High (set automatically)', String(results.high.length)));
    sheet.appendChild(summaryRow('Medium (suggested, you review)', String(results.medium.length)));
    sheet.appendChild(summaryRow('Low (left for you)', String(results.low.length)));

    function examples(title, arr) {
      if (!arr.length) return;
      sheet.appendChild(el('div', 'example', title));
      arr.slice(0, 3).forEach(r => {
        const name = r.txn.counterparty || r.txn.mode || 'Transaction';
        const target = r.suggestion.categoryId != null ? ' → ' + catLabel(r.suggestion.categoryId) : '';
        sheet.appendChild(el('div', 'txn-title', name + target));
        sheet.appendChild(el('div', 'txn-meta', r.suggestion.reason));
      });
    }
    examples('Examples: high', results.high);
    examples('Examples: medium', results.medium);
    examples('Examples: low', results.low);

    const n = results.high.length + results.medium.length;
    if (n === 0) {
      sheet.appendChild(el('p', 'small',
        'Not enough history yet. Categorize more transactions by hand, especially merchants that repeat, then try again.'));
    }
    const apply = el('button', 'btn', n === 0 ? 'Nothing to apply' : 'Apply ' + n + ' change' + (n === 1 ? '' : 's'));
    apply.disabled = n === 0;
    apply.addEventListener('click', async () => {
      overlay.remove();
      try {
        await applyAuto(results);
        say('Done: ' + results.high.length + ' set automatically, ' + results.medium.length +
          ' suggested for review. Use More filters, then Status, then Suggested, to review them.');
        renderList();
      } catch (err) {
        say('Could not apply: ' + err.message);
      }
    });
    sheet.appendChild(apply);

    const cancel = el('button', 'btn-link', 'Cancel');
    cancel.addEventListener('click', () => overlay.remove());
    sheet.appendChild(cancel);

    overlay.appendChild(sheet);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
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

  // Auto-categorize tools
  const toolCard = el('div', 'card');
  toolCard.appendChild(el('h3', null, 'Auto-categorize'));
  toolCard.appendChild(el('p', 'small',
    'Uses only your own past choices and your own categories. You see a preview before anything changes.'));
  const autoBtn = el('button', 'btn', 'Auto-categorize uncategorized');
  const undoBtn = el('button', 'btn-link danger', 'Undo last auto-categorize');
  toolCard.appendChild(autoBtn);
  toolCard.appendChild(undoBtn);

  const searchInput = makeInput('search');
  searchInput.placeholder = 'Search description, merchant or reference';

  const fromInput = makeInput('date');
  const toInput = makeInput('date');
  const typeSelect = makeSelect([['all', 'All'], ['debit', 'Withdrawals'], ['credit', 'Deposits']]);
  const catSelect = makeSelect([['all', 'All categories']]);
  const statusSelect = makeSelect([
    ['all', 'Any status'],
    ['suggested', 'Suggested (review)'],
    ['auto', 'Auto-assigned'],
    ['manual', 'Set by me']
  ]);
  const merchantInput = makeInput('text');
  merchantInput.placeholder = 'Part of a merchant name';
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
  grid.appendChild(field('Status', statusSelect));
  grid.appendChild(field('Merchant', merchantInput));

  const moreBox = el('details', 'filters');
  moreBox.appendChild(el('summary', null, 'More filters'));
  moreBox.appendChild(grid);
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

  root.appendChild(toolCard);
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

  // ---------- Sh
