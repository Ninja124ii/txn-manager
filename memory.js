// memory.js - the Memory page: summary, learned merchants and actions
(function () {
  const root = document.getElementById('memory-root');
  if (!root) return;
  const el = MEM.el;
  const PAGE = 30;
  let shown = PAGE;
  let query = '';

  const intro = el('div', 'card note',
    'The app learns only from decisions you make: choosing a category or accepting a suggestion. ' +
    'Its own guesses are never used for learning. Your rules always win.');
  const summaryEl = el('div', 'card');
  const statusEl = el('p', 'small', '');
  const rulesBox = el('div');
  const learnedBox = el('div');
  const historyBox = el('div');

  learnedBox.appendChild(el('h3', null, 'Learned from your choices'));
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'text-input';
  searchInput.placeholder = 'Search merchants';
  const listEl = el('div');
  const moreWrap = el('div');
  learnedBox.appendChild(searchInput);
  learnedBox.appendChild(listEl);
  learnedBox.appendChild(moreWrap);

  root.appendChild(intro);
  root.appendChild(summaryEl);
  root.appendChild(statusEl);
  root.appendChild(rulesBox);
  root.appendChild(learnedBox);
  root.appendChild(historyBox);

  MEM.say = msg => { statusEl.textContent = msg; };

  function btn(label, handler, danger) {
    const b = el('button', 'btn-link' + (danger ? ' danger' : ''), label);
    b.addEventListener('click', handler);
    return b;
  }

  function summaryRow(label, value) {
    const r = el('div', 'summary-row');
    r.appendChild(el('span', null, label));
    r.appendChild(el('b', null, value));
    return r;
  }

  async function makeRule(e) {
    const id = await MEM.pickCategory('Rule for "' + e.label + '"',
      'All future ' + MEM.dirWord(e.direction) + ' from this merchant will use this category.');
    if (id == null) return;
    try {
      const rules = await getAllRules();
      const same = rules.find(r => r.key === e.key && r.direction === e.direction && r.minPaise == null && r.maxPaise == null);
      const rule = same
        ? Object.assign({}, same, { type: 'category', categoryId: id, enabled: true })
        : { key: e.key, direction: e.direction, label: e.label, type: 'category', categoryId: id,
            minPaise: null, maxPaise: null, enabled: true, createdAt: new Date().toISOString() };
      await saveRule(rule);
      await loadActiveRules();
      MEM.say('Rule saved for "' + e.label + '". You can set an amount range under Your rules.');
      await refresh();
    } catch (err) {
      MEM.say('Could not save rule: ' + err.message);
    }
  }

  async function alwaysAsk(e) {
    try {
      const rules = await getAllRules();
      const same = rules.find(r => r.key === e.key && r.direction === e.direction && r.minPaise == null && r.maxPaise == null);
      const rule = same
        ? Object.assign({}, same, { type: 'ask', categoryId: null, enabled: true })
        : { key: e.key, direction: e.direction, label: e.label, type: 'ask', categoryId: null,
            minPaise: null, maxPaise: null, enabled: true, createdAt: new Date().toISOString() };
      await saveRule(rule);
      await loadActiveRules();
      MEM.say('"' + e.label + '" will always be left for you to decide.');
      await refresh();
    } catch (err) {
      MEM.say('Could not save rule: ' + err.message);
    }
  }

  async function forgetMerchant(e) {
    const ok = window.confirm(
      'Forget what the app learned about "' + e.label + '" (' + MEM.dirWord(e.direction) + ')?\n\n' +
      'Your transactions keep their categories. The app just stops using your earlier choices for this merchant. ' +
      'Rules you made are not affected. You can restore it later.');
    if (!ok) return;
    try {
      await addForget(e.key, e.direction, e.label);
      await loadActiveRules();
      MEM.say('Forgot "' + e.label + '".');
      await refresh();
    } catch (err) {
      MEM.say('Could not forget: ' + err.message);
    }
  }

  const LEVEL_TEXT = { high: 'Would auto-categorize', medium: 'Would suggest', low: 'Would ask you' };
  const LEVEL_CLASS = { high: 'tag-auto', medium: 'tag-suggested', low: '' };

  function learnedCard(e) {
    const info = evidenceLevel(e);
    const card = el('div', 'txn');
    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, e.label));
    top.appendChild(el('span', 'small', MEM.dirWord(e.direction)));
    card.appendChild(top);

    const counts = info.cats.map(c => (MEM.catLabel(c.id) || 'deleted category') + ' ' + c.n).join('  ·  ');
    card.appendChild(el('div', 'txn-title', counts));
    const range = MEM.formatINR(info.top.min) + (info.top.min === info.top.max ? '' : ' to ' + MEM.formatINR(info.top.max));
    card.appendChild(el('div', 'txn-meta', 'Usual amount: ' + range));

    const hasRule = MEM.rules.some(r => r.key === e.key && r.direction === e.direction);
    const row = el('div', 'cat-row');
    row.appendChild(el('span', 'tag ' + LEVEL_CLASS[info.level], LEVEL_TEXT[info.level]));
    if (hasRule) row.appendChild(el('span', 'tag tag-auto', 'Has a rule'));
    card.appendChild(row);

    const actions = el('div', 'cat-actions');
    actions.appendChild(btn('Make rule', () => makeRule(e)));
    actions.appendChild(btn('Always ask', () => alwaysAsk(e)));
    actions.appendChild(btn('Forget', () => forgetMerchant(e), true));
    card.appendChild(actions);
    return card;
  }

  function renderLearned() {
    let entries = Array.from(buildEvidence(MEM.txns).values()).sort((a, b) => b.total - a.total);
    const q = query.toLowerCase().trim();
    if (q) entries = entries.filter(e => e.label.toLowerCase().indexOf(q) !== -1);

    listEl.replaceChildren();
    moreWrap.replaceChildren();
    if (!entries.length) {
      listEl.appendChild(el('div', 'card note', q
        ? 'No merchants match your search.'
        : 'Nothing learned yet. Categorize some transactions on the Txns tab first.'));
      return;
    }
    entries.slice(0, shown).forEach(e => listEl.appendChild(learnedCard(e)));
    if (entries.length > shown) {
      const more = el('button', 'btn', 'Show more (' + (entries.length - shown) + ' left)');
      more.addEventListener('click', () => {
        shown += PAGE;
        renderLearned();
      });
      moreWrap.appendChild(more);
    }
  }

  async function refresh() {
    try {
      await MEM.load();
      MEM.rules = await getAllRules();
      await loadActiveRules();
      const forgets = await getForgetRecords();
      const logged = await dbCount('corrections');

      summaryEl.replaceChildren();
      summaryEl.appendChild(summaryRow('Merchants learned', String(buildEvidence(MEM.txns).size)));
      summaryEl.appendChild(summaryRow('Your rules', String(MEM.rules.length)));
      summaryEl.appendChild(summaryRow('Forgotten merchants', String(forgets.length)));
      summaryEl.appendChild(summaryRow('Decisions logged', String(logged)));

      await MEM.renderRules(rulesBox);
      renderLearned();
      await MEM.renderHistory(historyBox);
    } catch (err) {
      MEM.say('Could not load memory: ' + err.message);
    }
  }
  MEM.refresh = refresh;

  let timer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      query = searchInput.value;
      shown = PAGE;
      renderLearned();
    }, 200);
  });

  const navBtn = document.querySelector('#bottom-nav button[data-page="memory"]');
  if (navBtn) navBtn.addEventListener('click', () => { refresh(); });

  refresh();
})();
