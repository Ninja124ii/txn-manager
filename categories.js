// categories.js - manage your own categories and subcategories
(function () {
  const root = document.getElementById('categories-root');
  if (!root) return;

  const NAME_MAX = 40;

  // Safe element builder (text only, never runs as code)
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // ---------- Database helpers ----------
  async function getAllCategories() {
    const db = await openDB();
    return reqToPromise(db.transaction('categories').objectStore('categories').getAll());
  }

  async function countAssigned(categoryId) {
    const db = await openDB();
    const store = db.transaction('transactions').objectStore('transactions');
    return reqToPromise(store.index('categoryId').count(IDBKeyRange.only(categoryId)));
  }

  async function addCategory(name, parentId) {
    const db = await openDB();
    const tx = db.transaction('categories', 'readwrite');
    const req = tx.objectStore('categories').add({
      name: name,
      parentId: parentId,
      createdAt: new Date().toISOString()
    });
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Cancelled'));
    });
  }

  async function renameCategory(id, newName) {
    const db = await openDB();
    const tx = db.transaction('categories', 'readwrite');
    const store = tx.objectStore('categories');
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const cat = getReq.result;
      if (cat) {
        cat.name = newName;
        store.put(cat);
      }
    };
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Cancelled'));
    });
  }

  // Deletes the category and clears it from any transactions that used it
  async function deleteCategory(id) {
    const db = await openDB();
    const tx = db.transaction(['categories', 'transactions'], 'readwrite');
    const txnStore = tx.objectStore('transactions');
    const cursorReq = txnStore.index('categoryId').openCursor(IDBKeyRange.only(id));
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result;
      if (cur) {
        const value = cur.value;
        value.categoryId = null;
        value.categorySource = null;
        cur.update(value);
        cur.continue();
      }
    };
    tx.objectStore('categories').delete(id);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Cancelled'));
    });
  }

  // ---------- Small helpers ----------
  function cleanName(s) {
    return s.replace(/\s+/g, ' ').trim();
  }

  function byName(a, b) {
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  }

  function nameTaken(all, name, parentId, exceptId) {
    const n = name.toLowerCase();
    return all.some(c =>
      c.id !== exceptId &&
      (c.parentId == null ? null : c.parentId) === parentId &&
      c.name.toLowerCase() === n
    );
  }

  // Returns an error message, or '' if the name is fine
  function checkName(all, name, parentId, exceptId) {
    if (!name) return 'The name cannot be empty.';
    if (name.length > NAME_MAX) return 'Please keep the name under ' + NAME_MAX + ' characters.';
    if (nameTaken(all, name, parentId, exceptId)) return 'You already have "' + name + '" here.';
    return '';
  }

  // ---------- Page layout ----------
  const addCard = el('div', 'card');
  addCard.appendChild(el('h3', null, 'Add a category'));
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = NAME_MAX;
  input.placeholder = 'e.g. Food';
  input.className = 'text-input';
  const addBtn = el('button', 'btn', 'Add category');
  addCard.appendChild(input);
  addCard.appendChild(addBtn);

  const statusEl = el('p', 'small', '');
  const listEl = el('div');

  root.appendChild(addCard);
  root.appendChild(statusEl);
  root.appendChild(listEl);

  function say(msg) {
    statusEl.textContent = msg;
  }

  function updateHomeCount(n) {
    const c = document.getElementById('count-categories');
    if (c) c.textContent = n;
  }

  // ---------- Actions ----------
  async function addTopFlow() {
    const name = cleanName(input.value);
    try {
      const all = await getAllCategories();
      const problem = checkName(all, name, null, null);
      if (problem) { say(problem); return; }
      await addCategory(name, null);
      input.value = '';
      say('Added "' + name + '".');
      await render();
    } catch (err) {
      say('Could not add: ' + err.message);
    }
  }

  async function addSubFlow(parent) {
    const entered = window.prompt('New subcategory under "' + parent.name + '":');
    if (entered === null) return;
    const name = cleanName(entered);
    try {
      const all = await getAllCategories();
      const problem = checkName(all, name, parent.id, null);
      if (problem) { say(problem); return; }
      await addCategory(name, parent.id);
      say('Added "' + name + '" under "' + parent.name + '".');
      await render();
    } catch (err) {
      say('Could not add: ' + err.message);
    }
  }

  async function renameFlow(cat) {
    const entered = window.prompt('Rename "' + cat.name + '" to:', cat.name);
    if (entered === null) return;
    const name = cleanName(entered);
    try {
      const all = await getAllCategories();
      const parentId = cat.parentId == null ? null : cat.parentId;
      const problem = checkName(all, name, parentId, cat.id);
      if (problem) { say(problem); return; }
      await renameCategory(cat.id, name);
      say('Renamed to "' + name + '".');
      await render();
    } catch (err) {
      say('Could not rename: ' + err.message);
    }
  }

  async function deleteFlow(cat) {
    try {
      const all = await getAllCategories();
      const children = all.filter(c => c.parentId === cat.id);
      if (children.length) {
        say('"' + cat.name + '" has ' + children.length + ' subcategory(ies). Delete those first.');
        return;
      }
      const n = await countAssigned(cat.id);
      const msg = 'Delete "' + cat.name + '"?' +
        (n ? '\n\n' + n + ' transaction(s) use it. They will become uncategorized.' : '') +
        '\n\nThis cannot be undone.';
      if (!window.confirm(msg)) return;
      await deleteCategory(cat.id);
      say('Deleted "' + cat.name + '".');
      await render();
    } catch (err) {
      say('Could not delete: ' + err.message);
    }
  }

  function actionBtn(label, handler, danger) {
    const b = el('button', 'btn-link' + (danger ? ' danger' : ''), label);
    b.addEventListener('click', handler);
    return b;
  }

  // ---------- Showing the list ----------
  async function render() {
    const all = await getAllCategories();
    listEl.replaceChildren();
    updateHomeCount(all.length);

    const tops = all.filter(c => c.parentId == null).sort(byName);
    if (!tops.length) {
      listEl.appendChild(el('div', 'card note',
        'No categories yet. Add your first one above. ' +
        'The AI will only use categories you create here.'));
      return;
    }

    for (const top of tops) {
      const card = el('div', 'card');

      const head = el('div', 'cat-head');
      head.appendChild(el('b', null, top.name));
      const topCount = await countAssigned(top.id);
      head.appendChild(el('span', 'small', topCount + ' transactions'));
      card.appendChild(head);

      const actions = el('div', 'cat-actions');
      actions.appendChild(actionBtn('Rename', () => renameFlow(top)));
      actions.appendChild(actionBtn('+ Subcategory', () => addSubFlow(top)));
      actions.appendChild(actionBtn('Delete', () => deleteFlow(top), true));
      card.appendChild(actions);

      const subs = all.filter(c => c.parentId === top.id).sort(byName);
      for (const sub of subs) {
        const box = el('div', 'cat-sub');
        const subHead = el('div', 'cat-head');
        subHead.appendChild(el('span', null, sub.name));
        const subCount = await countAssigned(sub.id);
        subHead.appendChild(el('span', 'small', subCount + ' transactions'));
        box.appendChild(subHead);

        const subActions = el('div', 'cat-actions');
        subActions.appendChild(actionBtn('Rename', () => renameFlow(sub)));
        subActions.appendChild(actionBtn('Delete', () => deleteFlow(sub), true));
        box.appendChild(subActions);

        card.appendChild(box);
      }

      listEl.appendChild(card);
    }
  }

  addBtn.addEventListener('click', addTopFlow);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') addTopFlow();
  });

  // Refresh counts whenever you open the Categories tab
  const navBtn = document.querySelector('#bottom-nav button[data-page="categories"]');
  if (navBtn) navBtn.addEventListener('click', () => { render(); });

  render();
})();
