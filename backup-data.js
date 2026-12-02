// backup-data.js - reading everything out of the database, and putting it back
const BK_STORES = ['transactions', 'categories', 'rules', 'corrections', 'imports', 'settings'];

async function bkExportAll() {
  const db = await openDB();
  const tx = db.transaction(BK_STORES, 'readonly');
  const results = await Promise.all(
    BK_STORES.map(name => reqToPromise(tx.objectStore(name).getAll())));
  const stores = {};
  BK_STORES.forEach((name, i) => { stores[name] = results[i]; });
  // The "last backup" note is not part of the data itself
  stores.settings = stores.settings.filter(r => r.key !== 'lastBackup');
  return {
    format: 'txn-manager-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    stores: stores
  };
}

function bkValidate(obj) {
  if (!obj || obj.format !== 'txn-manager-backup' || obj.version !== 1 || !obj.stores) {
    throw new Error('This backup is from an unknown version.');
  }
  BK_STORES.forEach(name => {
    if (!Array.isArray(obj.stores[name])) throw new Error('The backup is missing "' + name + '".');
  });
}

// Replaces everything in one step: if anything fails, nothing changes
async function bkRestoreAll(obj) {
  bkValidate(obj);
  const db = await openDB();
  const tx = db.transaction(BK_STORES, 'readwrite');
  BK_STORES.forEach(name => {
    const store = tx.objectStore(name);
    store.clear();
    obj.stores[name].forEach(rec => store.put(rec));
  });
  tx.objectStore('settings').put({
    key: 'lastBackup',
    at: obj.createdAt,
    txnCount: obj.stores.transactions.length,
    restored: true
  });
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Restore was cancelled'));
  });
}

async function bkGetLast() {
  const db = await openDB();
  return reqToPromise(db.transaction('settings').objectStore('settings').get('lastBackup'));
}

async function bkSetLast(info) {
  const db = await openDB();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key: 'lastBackup', at: info.at, txnCount: info.txnCount });
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
