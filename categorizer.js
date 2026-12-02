// categorizer.js - rule-based categoriser that learns from YOUR choices.
// No AI model and no internet: plain, explainable code that runs on this phone.

// Only decisions made by you count as evidence (never the app's own guesses)
const TRUSTED_SOURCES = ['manual', 'manual-bulk', 'manual-accepted'];
const SKIP_WORDS = ['upi', 'neft', 'imps', 'rtgs', 'nach', 'payment', 'transfer', 'the', 'for', 'from', 'ref', 'txn'];

// Your saved rules and "forget" markers (filled in by rules.js)
let ACTIVE_RULES = [];
let ACTIVE_FORGETS = new Map();

function setActiveRules(rules, forgets) {
  ACTIVE_RULES = rules || [];
  ACTIVE_FORGETS = forgets || new Map();
}

// A simple "merchant key" used to recognise the same merchant again
function merchantKey(t) {
  if (t.counterparty) {
    const c = t.counterparty.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (c.length >= 3) return c;
  }
  const words = (t.description || '').toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && SKIP_WORDS.indexOf(w) === -1);
  return words.length ? words.slice(0, 3).join(' ') : null;
}

// Count what you chose before, per merchant + direction (debit/credit)
function buildEvidence(allTxns) {
  const map = new Map();
  allTxns.forEach(t => {
    if (t.categoryId == null || TRUSTED_SOURCES.indexOf(t.categorySource) === -1) return;
    const k = merchantKey(t);
    if (!k) return;
    const id = k + '|' + t.direction;
    const forgetBefore = ACTIVE_FORGETS.get(id);
    if (forgetBefore && (t.categorizedAt || '') < forgetBefore) return;
    let entry = map.get(id);
    if (!entry) {
      entry = { key: k, direction: t.direction, label: t.counterparty || k, total: 0, cats: new Map() };
      map.set(id, entry);
    }
    entry.total++;
    let c = entry.cats.get(t.categoryId);
    if (!c) {
      c = { id: t.categoryId, n: 0, min: t.amountPaise, max: t.amountPaise };
      entry.cats.set(t.categoryId, c);
    }
    c.n++;
    c.min = Math.min(c.min, t.amountPaise);
    c.max = Math.max(c.max, t.amountPaise);
  });
  return map;
}

// How sure are we, based on your past choices for one merchant?
function evidenceLevel(entry) {
  const cats = Array.from(entry.cats.values()).sort((a, b) => b.n - a.n);
  const top = cats[0];
  const share = top.n / entry.total;
  let level = 'low';
  if (share >= 0.9 && top.n >= 3) level = 'high';
  else if (share >= 0.9) level = 'medium';
  else if (share >= 0.7 && top.n >= 3) level = 'medium';
  return { level: level, top: top, cats: cats };
}

// Your own rule for this merchant, if any (rules with an amount range win)
function findRule(t, key) {
  const hasRange = r => (r.minPaise != null || r.maxPaise != null) ? 1 : 0;
  const matches = ACTIVE_RULES.filter(r =>
    r.enabled !== false &&
    r.key === key &&
    r.direction === t.direction &&
    (r.minPaise == null || t.amountPaise >= r.minPaise) &&
    (r.maxPaise == null || t.amountPaise <= r.maxPaise)
  );
  matches.sort((a, b) => hasRange(b) - hasRange(a));
  return matches[0] || null;
}

// Returns { level: 'high' | 'medium' | 'low', categoryId, reason }
function suggestCategory(t, evidence, catName, fmtMoney) {
  const low = reason => ({ level: 'low', categoryId: null, reason: reason });

  const k = merchantKey(t);
  if (!k) return low('No recognisable merchant name in this description.');
  const label = t.counterparty || k;

  // 1) Your own rules come first
  const rule = findRule(t, k);
  if (rule) {
    if (rule.type === 'ask') return low('Your rule: always ask about "' + label + '".');
    const ruleName = catName(rule.categoryId);
    if (!ruleName) return low('Your rule for "' + label + '" points to a category that no longer exists.');
    return { level: 'high', categoryId: rule.categoryId, reason: 'Your rule: "' + label + '" goes to ' + ruleName + '.' };
  }

  // 2) Then what you decided before
  const entry = evidence.get(k + '|' + t.direction);
  if (!entry) return low('New merchant: you have not categorized "' + label + '" before.');

  const info = evidenceLevel(entry);
  const top = info.top;
  const topName = catName(top.id);
  if (!topName) return low('The category you used before no longer exists.');

  let level = info.level;
  if (level === 'low') {
    const parts = info.cats.map(c => (catName(c.id) || 'a deleted category') + ' ' + c.n).join(', ');
    return low('Mixed history for "' + label + '": ' + parts + '. Please decide.');
  }

  let reason = 'You put ' + top.n + ' of ' + entry.total + ' earlier "' + label + '" transactions in ' + topName + '.';
  if (level === 'medium') {
    reason += top.n < 3 ? ' That is only a few examples.' : ' Your history is not fully consistent.';
  }

  // 3) Context check: is this amount unusual for that category?
  if (t.amountPaise < top.min * 0.5 || t.amountPaise > top.max * 2) {
    const range = fmtMoney(top.min) + (top.min === top.max ? '' : ' to ' + fmtMoney(top.max));
    reason += ' But ' + fmtMoney(t.amountPaise) + ' is outside the usual ' + range + '.';
    if (level === 'high') level = 'medium';
    else return low(reason + ' Please decide.');
  }

  return { level: level, categoryId: top.id, reason: reason };
}

// Go through every uncategorized transaction and sort the suggestions by confidence
function categorizeAll(allTxns, catName, fmtMoney) {
  const evidence = buildEvidence(allTxns);
  const out = { high: [], medium: [], low: [] };
  allTxns.forEach(t => {
    if (t.categoryId != null) return;
    const s = suggestCategory(t, evidence, catName, fmtMoney);
    out[s.level].push({ txn: t, suggestion: s });
  });
  return out;
}
