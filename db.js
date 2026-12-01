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
