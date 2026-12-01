// Database setup: all data lives in IndexedDB inside this browser.
const DB_NAME = 'txnManagerDB';
const DB_VERSION = 1;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains('transactions')) {
        const t = db.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
        t.createIndex('date', 'date');
        t.createIndex('categoryId', 'categoryId');
        t.createIndex('fingerprint', 'fingerprint');
      }
      if (!db.objectStoreNames.contains('categories')) {
        const c = db.createObjectStore('categories', { keyPath: 'id', autoIncrement: true });
        c.createIndex('parentId', 'parentId');
      }
      if (!db.objectStoreNames.contains('rules')) {
        db.createObjectStore('rules', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('corrections')) {
        db.createObjectStore('corrections', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('imports')) {
        db.createObjectStore('imports', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function dbCount(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(storeName).objectStore(storeName).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function requestPersistentStorage() {
  if (!navigator.storage || !navigator.storage.persist) return 'Not supported';
  if (await navigator.storage.persisted()) return 'Granted';
  const granted = await navigator.storage.persist();
  return granted ? 'Granted' : 'Not granted (Chrome may clear data if phone storage is low)';
}

// ---------- Added in Stage 2, Step 3 ----------

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function normText(s) {
  return (s || '').toLowerCase().replace(/\s+/g, '');
}

// Same day + amount + direction, and the same reference (or same description)
function isPossibleDuplicate(a, b) {
  if (a.date !== b.date || a.amountPaise !== b.amountPaise || a.direction !== b.direction) return false;
  if (a.reference && b.reference) return a.reference === b.reference;
  return normText(a.description) === normText(b.description);
}

// Compare new transactions with saved ones.
// status: 'new' | 'duplicate' (exact match) | 'possible' (needs your decision)
async function classifyTransactions(txns) {
  const db = await openDB();
  const store = db.transaction('transactions', 'readonly').objectStore('transactions');
  const fpIndex = store.index('fingerprint');
  const dateIndex = store.index('date');

  // Send all lookups at once, then wait for the answers
  const lookups = txns.map(t => ({
    exact: reqToPromise(fpIndex.get(t.fingerprint)),
    sameDay: t.date ? reqToPromise(dateIndex.getAll(t.date)) : Promise.resolve([])
  }));

  const results = [];
  const seen = new Set();
  for (let i = 0; i < txns.length; i++) {
    const t = txns[i];
    const exact = await lookups[i].exact;
    const sameDay = await lookups[i].sameDay;
    let status = 'new';
    let note = '';
    if (exact) {
      status = 'duplicate';
      note = 'Already imported';
    } else if (seen.has(t.fingerprint)) {
      status = 'duplicate';
      note = 'Repeated inside this file';
    } else {
      const similar = sameDay.find(o => isPossibleDuplicate(t, o));
      if (similar) {
        status = 'possible';
        note = 'Looks like a saved transaction, but the balance differs';
      }
    }
    seen.add(t.fingerprint);
    results.push({ txn: t, status: status, note: note });
  }
  return results;
}

// Save the import record and all chosen transactions in ONE step (all or nothing)
function saveImport(importInfo, records) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(['imports', 'transactions'], 'readwrite');
    const importsStore = tx.objectStore('imports');
    const txnStore = tx.objectStore('transactions');
    const now = new Date().toISOString();

    const impReq = importsStore.add(Object.assign({}, importInfo, { importedAt: now }));
    impReq.onsuccess = () => {
      const importId = impReq.result;
      records.forEach(r => {
        txnStore.add(Object.assign({}, r, { importId: importId, createdAt: now }));
      });
    };
    tx.oncomplete = () => resolve(impReq.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Save was cancelled'));
  }));
}

async function getImports() {
  const db = await openDB();
  return reqToPromise(db.transaction('imports').objectStore('imports').getAll());
}

async function findImportByHash(hash) {
  const all = await getImports();
  return all.find(i => i.fileHash === hash) || null;
}

// Remove one import and the transactions saved from it
function deleteImport(importId) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(['imports', 'transactions'], 'readwrite');
    const txnStore = tx.objectStore('transactions');
    let removed = 0;
    const cursorReq = txnStore.openCursor();
    cursorReq.onsuccess = () => {
      const cur = cursorReq.result;
      if (cur) {
        if (cur.value.importId === importId) {
          cur.delete();
          removed++;
        }
        cur.continue();
      }
    };
    tx.objectStore('imports').delete(importId);
    tx.oncomplete = () => resolve(removed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Undo was cancelled'));
  }));
}

// Fingerprint of the PDF file itself (to warn about re-uploading the same file)
async function sha256Hex(arrayBuffer) {
  if (!window.crypto || !crypto.subtle) return null;
  const buf = await crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
