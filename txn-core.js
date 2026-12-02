// txn-core.js - shared data and database actions for the Transactions page
const TX = {
  allTxns: [],
  categories: [],
  PAGE_SIZE: 50,
  MONTHS: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  say: function () {},         // replaced by txn-filters.js
  renderList: function () {}   // replaced by transactions.js
};

// Safe element builder (text only, never runs as code)
TX.el = function (tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

TX.formatINR = function (paise) {
  return '₹' + (paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
};

TX.formatDate = function (t) {
  if (t.date) {
    const p = t.date.split('-');
    return p[2] + ' ' + TX.MONTHS[+p[1] - 1] + ' ' + p[0];
  }
  return t.dateText || '?';
};

TX.waitFor = function (tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Cancelled'));
  });
};

TX.isAutoSource = function (src) {
  return String(src || '').indexOf('auto') === 0;
};

TX.summaryRow = function (label, value) {
  const r = TX.el('div', 'summary-row');
  r.appendChild(TX.el('span', null, label));
  r.appendChild(TX.el('b', null, value));
  return r;
};

// ---------- Loading ----------
TX.loadData = async function () {
  const db = await openDB();
  const txns = await reqToPromise(db.transaction('transactions').objectStore('transactions').getAll());
  const cats = await reqToPromise(db.transaction('categories').objectStore('categories').getAll());
  txns.forEach(t => {
    t._hay = ((t.description || '') + ' ' + (t.counterparty || '') + ' ' + (t.reference || '')).toLowerCase();
  });
  txns.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id - a.id);
  TX.allTxns = txns;
  TX.categories = cats;
};

// ---------- Category helpers ----------
TX.sortedTops = function () {
  return TX.categories
    .filter(c => c.parentId == null)
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
};

TX.subsOf = function (topId) {
  return TX.categories
    .filter(c => c.parentId === topId)
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
};

TX.catLabel = function (id) {
  if (id == null) return 'Uncategorized';
  const c = TX.categories.find(x => x.id === id);
  if (!c) return 'Uncategorized';
  if (c.parentId != null) {
    const p = TX.categories.find(x => x.id === c.parentId);
    return (p ? p.name + ' › ' : '') + c.name;
  }
  return c.name;
};

// Like catLabel, but null when the category no longer exists
TX.catNameOrNull = function (id) {
  return TX.categories.some(c => c.id === id) ? TX.catLabel(id) : null;
};

// ---------- Saving category choices ----------
TX.applyCategory = async function (list, newId, source) {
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

  await TX.waitFor(tx);

  list.forEach(t => {
    t.categoryId = newId;
    t.categorySource = newId == null ? null : source;
    t.categoryReason = null;
    t.categoryConfidence = null;
    t.autoBatchId = null;
  });
};

TX.offerSameMerchant = async function (t, newId) {
  const key = (t.counterparty || '').trim().toLowerCase();
  if (!key) return;
  const others = TX.allTxns.filter(o =>
    o.id !== t.id &&
    o.categoryId == null &&
    (o.counterparty || '').trim().toLowerCase() === key
  );
  if (!others.length) return;
  const ok = window.confirm(
    'Also set ' + others.length + ' other uncategorized transaction(s) from "' +
    t.counterparty + '" to ' + TX.catLabel(newId) + '?\n\nYou can still change any of them later.'
  );
  if (ok) await TX.applyCategory(others, newId, 'manual-bulk');
};

// You confirm a suggestion: it now counts as your own decision
TX.acceptSuggestion = async function (t) {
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
  await TX.waitFor(tx);
  t.categorySource = 'manual-accepted';
};
