// memory-core.js - shared helpers for the Memory page
const MEM = {
  categories: [],
  txns: [],
  rules: [],
  say: function () {},      // replaced by memory.js
  refresh: function () {}   // replaced by memory.js
};
MEM.el = TX.el;
MEM.formatINR = TX.formatINR;

MEM.dirWord = function (d) {
  return d === 'debit' ? 'withdrawals' : 'deposits';
};

MEM.load = async function () {
  const db = await openDB();
  MEM.txns = await reqToPromise(db.transaction('transactions').objectStore('transactions').getAll());
  MEM.categories = await reqToPromise(db.transaction('categories').objectStore('categories').getAll());
};

// Name of a category, or null if it no longer exists
MEM.catLabel = function (id) {
  const c = MEM.categories.find(x => x.id === id);
  if (!c) return null;
  if (c.parentId != null) {
    const p = MEM.categories.find(x => x.id === c.parentId);
    return (p ? p.name + ' › ' : '') + c.name;
  }
  return c.name;
};

MEM.tops = function () {
  return MEM.categories
    .filter(c => c.parentId == null)
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
};

MEM.subs = function (topId) {
  return MEM.categories
    .filter(c => c.parentId === topId)
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
};

// "1,250.50" -> 125050 paise. Returns NaN if it is not a plain number.
MEM.parseRupees = function (text) {
  const cleaned = String(text).replace(/[,₹\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN;
  return Math.round(parseFloat(cleaned) * 100);
};

MEM.formatDay = function (iso) {
  if (!iso) return '?';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '?';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

// Bottom sheet that resolves to a category id, or null if cancelled
MEM.pickCategory = function (title, subtitle) {
  return new Promise(resolve => {
    const el = MEM.el;
    const overlay = el('div', 'sheet-overlay');
    const sheet = el('div', 'sheet');
    const close = value => {
      overlay.remove();
      resolve(value);
    };
    sheet.appendChild(el('h3', null, title));
    if (subtitle) sheet.appendChild(el('div', 'txn-meta', subtitle));
    if (!MEM.categories.length) {
      sheet.appendChild(el('p', 'small', 'You have no categories yet. Create some in the Categories tab.'));
    }
    const item = (label, id, extra) => {
      const b = el('button', 'sheet-item' + (extra ? ' ' + extra : ''), label);
      b.addEventListener('click', () => close(id));
      return b;
    };
    MEM.tops().forEach(top => {
      sheet.appendChild(item(top.name, top.id));
      MEM.subs(top.id).forEach(sub => sheet.appendChild(item('› ' + sub.name, sub.id, 'sheet-sub')));
    });
    const cancel = el('button', 'btn-link', 'Cancel');
    cancel.addEventListener('click', () => close(null));
    sheet.appendChild(cancel);
    overlay.appendChild(sheet);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) close(null);
    });
    document.body.appendChild(overlay);
  });
};
