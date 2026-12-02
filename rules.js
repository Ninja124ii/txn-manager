// rules.js - your saved rules and "forget" markers (stored on this phone)

function ruleTxDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Cancelled'));
  });
}

async function getAllRules() {
  const db = await openDB();
  return reqToPromise(db.transaction('rules').objectStore('rules').getAll());
}

async function saveRule(rule) {
  const db = await openDB();
  const tx = db.transaction('rules', 'readwrite');
  const store = tx.objectStore('rules');
  const req = rule.id != null ? store.put(rule) : store.add(rule);
  await ruleTxDone(tx);
  return req.result;
}

async function removeRule(id) {
  const db = await openDB();
  const tx = db.transaction('rules', 'readwrite');
  tx.objectStore('rules').delete(id);
  await ruleTxDone(tx);
}

// "Forget" markers are kept in the settings store, one per merchant + direction
async function getForgetRecords() {
  const db = await openDB();
  const all = await reqToPromise(db.transaction('settings').objectStore('settings').getAll());
  return all.filter(r => String(r.key).indexOf('forget:') === 0);
}

async function addForget(key, direction, label) {
  const db = await openDB();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({
    key: 'forget:' + key + '|' + direction,
    mkey: key,
    direction: direction,
    label: label,
    forgetBefore: new Date().toISOString()
  });
  await ruleTxDone(tx);
}

async function removeForget(settingKey) {
  const db = await openDB();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').delete(settingKey);
  await ruleTxDone(tx);
}

// Hand the latest rules to the categorizer and update the Home count
async function loadActiveRules() {
  const rules = await getAllRules();
  const forgetRecords = await getForgetRecords();
  const forgets = new Map();
  forgetRecords.forEach(r => forgets.set(r.mkey + '|' + r.direction, r.forgetBefore));
  setActiveRules(rules, forgets);
  const c = document.getElementById('count-rules');
  if (c) c.textContent = rules.length;
  return rules;
}

loadActiveRules().catch(() => {});
