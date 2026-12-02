// memory-rules-ui.js - "Your rules", "Forgotten merchants" and "Correction history"
(function () {
  const el = MEM.el;

  function btn(label, handler, danger) {
    const b = el('button', 'btn-link' + (danger ? ' danger' : ''), label);
    b.addEventListener('click', handler);
    return b;
  }

  function rangeText(r) {
    const a = r.minPaise != null ? MEM.formatINR(r.minPaise) : null;
    const b = r.maxPaise != null ? MEM.formatINR(r.maxPaise) : null;
    if (a && b) return 'Only for amounts from ' + a + ' to ' + b;
    if (a) return 'Only for amounts of ' + a + ' or more';
    if (b) return 'Only for amounts up to ' + b;
    return 'Any amount';
  }

  async function saveAndRefresh(rule, msg) {
    try {
      await saveRule(rule);
      await loadActiveRules();
      MEM.say(msg);
      await MEM.refresh();
    } catch (err) {
      MEM.say('Could not save: ' + err.message);
    }
  }

  async function changeCategory(r) {
    const id = await MEM.pickCategory('Change category', r.label);
    if (id == null) return;
    await saveAndRefresh(Object.assign({}, r, { categoryId: id }), 'Rule updated.');
  }

  async function changeRange(r) {
    const minText = window.prompt('Minimum amount in ₹ (leave empty for no minimum):',
      r.minPaise != null ? String(r.minPaise / 100) : '');
    if (minText === null) return;
    const maxText = window.prompt('Maximum amount in ₹ (leave empty for no maximum):',
      r.maxPaise != null ? String(r.maxPaise / 100) : '');
    if (maxText === null) return;
    const minP = minText.trim() === '' ? null : MEM.parseRupees(minText);
    const maxP = maxText.trim() === '' ? null : MEM.parseRupees(maxText);
    if (Number.isNaN(minP) || Number.isNaN(maxP)) {
      MEM.say('Please type plain numbers like 5000 or 1250.50.');
      return;
    }
    if (minP != null && maxP != null && minP > maxP) {
      MEM.say('The minimum cannot be above the maximum.');
      return;
    }
    await saveAndRefresh(Object.assign({}, r, { minPaise: minP, maxPaise: maxP }), 'Amount range updated.');
  }

  async function deleteRule(r) {
    if (!window.confirm('Delete this rule for "' + r.label + '"?\n\nTransactions already categorized keep their categories.')) return;
    try {
      await removeRule(r.id);
      await loadActiveRules();
      MEM.say('Rule deleted.');
      await MEM.refresh();
    } catch (err) {
      MEM.say('Could not delete: ' + err.message);
    }
  }

  function ruleCard(r) {
    const card = el('div', 'txn' + (r.enabled === false ? ' txn-dup' : ''));
    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, r.label));
    top.appendChild(el('span', 'small', MEM.dirWord(r.direction)));
    card.appendChild(top);

    let what = 'Always ask me';
    if (r.type !== 'ask') {
      const name = MEM.catLabel(r.categoryId);
      what = name ? '→ ' + name : '→ ⚠️ that category was deleted';
    }
    card.appendChild(el('div', 'txn-title', what));
    card.appendChild(el('div', 'txn-meta', rangeText(r) + (r.enabled === false ? '  •  Turned off' : '')));

    const actions = el('div', 'cat-actions');
    if (r.type !== 'ask') actions.appendChild(btn('Change category', () => changeCategory(r)));
    actions.appendChild(btn('Amount range', () => changeRange(r)));
    actions.appendChild(btn(r.enabled === false ? 'Turn on' : 'Turn off', () =>
      saveAndRefresh(Object.assign({}, r, { enabled: r.enabled === false }), 'Rule updated.')));
    actions.appendChild(btn('Delete', () => deleteRule(r), true));
    card.appendChild(actions);
    return card;
  }

  MEM.renderRules = async function (box) {
    box.replaceChildren();
    const rules = await getAllRules();
    rules.sort((a, b) => a.label.toLowerCase().localeCompare(b.label.toLowerCase()));
    box.appendChild(el('h3', null, 'Your rules (' + rules.length + ')'));
    if (!rules.length) {
      box.appendChild(el('div', 'card note',
        'No rules yet. Create one from "Learned from your choices" below. Your rules always win over learned history.'));
    }
    rules.forEach(r => box.appendChild(ruleCard(r)));

    const forgets = await getForgetRecords();
    if (forgets.length) {
      const det = el('details');
      det.appendChild(el('summary', null, 'Forgotten merchants (' + forgets.length + ')'));
      forgets.forEach(f => {
        const row = el('div', 'summary-row');
        row.appendChild(el('span', null, f.label + ' (' + MEM.dirWord(f.direction) + ')'));
        row.appendChild(btn('Restore', async () => {
          try {
            await removeForget(f.key);
            await loadActiveRules();
            MEM.say('Restored "' + f.label + '".');
            await MEM.refresh();
          } catch (err) {
            MEM.say('Could not restore: ' + err.message);
          }
        }));
        det.appendChild(row);
      });
      box.appendChild(det);
    }
  };

  const SOURCE_TEXT = {
    'manual': 'chosen by you',
    'manual-bulk': 'applied to the same merchant',
    'accepted': 'suggestion accepted'
  };

  function historyRow(c) {
    const card = el('div', 'txn');
    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, MEM.formatDay(c.at)));
    const sign = c.direction === 'debit' ? '−' : '+';
    top.appendChild(el('span', null, sign + MEM.formatINR(c.amountPaise)));
    card.appendChild(top);
    card.appendChild(el('div', 'txn-title', c.counterparty || c.mode || 'Transaction'));
    const from = c.fromCategoryId == null ? 'Uncategorized' : (MEM.catLabel(c.fromCategoryId) || 'a deleted category');
    const to = c.toCategoryId == null ? 'Uncategorized' : (MEM.catLabel(c.toCategoryId) || 'a deleted category');
    const change = c.source === 'accepted' ? 'Accepted: ' + to : from + ' → ' + to;
    card.appendChild(el('div', 'txn-meta', change + '  •  ' + (SOURCE_TEXT[c.source] || c.source)));
    return card;
  }

  MEM.renderHistory = async function (box) {
    box.replaceChildren();
    const db = await openDB();
    const all = await reqToPromise(db.transaction('corrections').objectStore('corrections').getAll());
    all.sort((a, b) => (b.at || '').localeCompare(a.at || ''));

    const det = el('details');
    det.appendChild(el('summary', null, 'Correction history (' + all.length + ')'));
    const list = el('div', 'scroll-list');
    const moreBtn = el('button', 'btn', 'Show more');
    let shown = 0;
    const showMore = () => {
      all.slice(shown, shown + 30).forEach(c => list.appendChild(historyRow(c)));
      shown = Math.min(shown + 30, all.length);
      moreBtn.style.display = shown < all.length ? '' : 'none';
    };
    moreBtn.addEventListener('click', showMore);
    if (!all.length) list.appendChild(el('p', 'small', 'No decisions logged yet.'));
    det.appendChild(list);
    det.appendChild(moreBtn);
    box.appendChild(det);
    showMore();
  };
})();
