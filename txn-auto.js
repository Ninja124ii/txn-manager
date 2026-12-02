// txn-auto.js - automatic categorising: preview, apply and undo
(function () {
  const el = TX.el;

  TX.applyAuto = async function (results) {
    const items = results.high.map(r => ({ txn: r.txn, s: r.suggestion, source: 'auto-high' }))
      .concat(results.medium.map(r => ({ txn: r.txn, s: r.suggestion, source: 'auto-suggested' })));
    if (!items.length) return;

    const db = await openDB();
    const tx = db.transaction(['transactions', 'settings'], 'readwrite');
    const store = tx.objectStore('transactions');
    const batchId = Date.now();
    const now = new Date().toISOString();

    items.forEach(it => {
      const g = store.get(it.txn.id);
      g.onsuccess = () => {
        const rec = g.result;
        if (!rec || rec.categoryId != null) return; // never overwrite your choices
        rec.categoryId = it.s.categoryId;
        rec.categorySource = it.source;
        rec.categoryReason = it.s.reason;
        rec.categoryConfidence = it.s.level;
        rec.autoBatchId = batchId;
        rec.categorizedAt = now;
        store.put(rec);
      };
    });
    tx.objectStore('settings').put({ key: 'lastAutoBatch', batchId: batchId, at: now, count: items.length });

    await TX.waitFor(tx);

    items.forEach(it => {
      it.txn.categoryId = it.s.categoryId;
      it.txn.categorySource = it.source;
      it.txn.categoryReason = it.s.reason;
      it.txn.categoryConfidence = it.s.level;
      it.txn.autoBatchId = batchId;
      it.txn.categorizedAt = now;
    });
  };

  TX.undoLastAuto = async function () {
    try {
      const db = await openDB();
      const setting = await reqToPromise(db.transaction('settings').objectStore('settings').get('lastAutoBatch'));
      if (!setting) {
        TX.say('There is no auto-categorization to undo.');
        return;
      }
      const affected = TX.allTxns.filter(t =>
        t.autoBatchId === setting.batchId && TX.isAutoSource(t.categorySource));

      if (affected.length) {
        const ok = window.confirm(
          'Undo the last auto-categorization?\n\n' + affected.length +
          ' transaction(s) the app categorized will go back to Uncategorized. ' +
          'Anything you changed or accepted yourself stays as it is.'
        );
        if (!ok) return;
      }

      const tx = db.transaction(['transactions', 'settings'], 'readwrite');
      const store = tx.objectStore('transactions');
      affected.forEach(t => {
        const g = store.get(t.id);
        g.onsuccess = () => {
          const rec = g.result;
          if (!rec || rec.autoBatchId !== setting.batchId || !TX.isAutoSource(rec.categorySource)) return;
          rec.categoryId = null;
          rec.categorySource = null;
          rec.categoryReason = null;
          rec.categoryConfidence = null;
          rec.autoBatchId = null;
          rec.categorizedAt = null;
          store.put(rec);
        };
      });
      tx.objectStore('settings').delete('lastAutoBatch');
      await TX.waitFor(tx);

      affected.forEach(t => {
        t.categoryId = null;
        t.categorySource = null;
        t.categoryReason = null;
        t.categoryConfidence = null;
        t.autoBatchId = null;
        t.categorizedAt = null;
      });
      TX.say(affected.length
        ? 'Undone: ' + affected.length + ' transaction(s) are uncategorized again.'
        : 'Nothing left to undo (you already changed those yourself).');
      TX.renderList();
    } catch (err) {
      TX.say('Could not undo: ' + err.message);
    }
  };

  TX.startAutoCategorize = function () {
    if (!TX.categories.length) {
      TX.say('Create some categories first (Categories tab).');
      return;
    }
    const results = categorizeAll(TX.allTxns, TX.catNameOrNull, TX.formatINR);
    const total = results.high.length + results.medium.length + results.low.length;
    if (!total) {
      TX.say('Every transaction already has a category.');
      return;
    }
    openAutoPreview(results);
  };

  function openAutoPreview(results) {
    const overlay = el('div', 'sheet-overlay');
    const sheet = el('div', 'sheet');
    sheet.appendChild(el('h3', null, 'Auto-categorize preview'));
    sheet.appendChild(TX.summaryRow('High (set automatically)', String(results.high.length)));
    sheet.appendChild(TX.summaryRow('Medium (suggested, you review)', String(results.medium.length)));
    sheet.appendChild(TX.summaryRow('Low (left for you)', String(results.low.length)));

    function examples(title, arr) {
      if (!arr.length) return;
      sheet.appendChild(el('div', 'example', title));
      arr.slice(0, 3).forEach(r => {
        const name = r.txn.counterparty || r.txn.mode || 'Transaction';
        const target = r.suggestion.categoryId != null ? ' → ' + TX.catLabel(r.suggestion.categoryId) : '';
        sheet.appendChild(el('div', 'txn-title', name + target));
        sheet.appendChild(el('div', 'txn-meta', r.suggestion.reason));
      });
    }
    examples('Examples: high', results.high);
    examples('Examples: medium', results.medium);
    examples('Examples: low', results.low);

    const n = results.high.length + results.medium.length;
    if (n === 0) {
      sheet.appendChild(el('p', 'small',
        'Not enough history yet. Categorize more transactions by hand, especially merchants that repeat, then try again.'));
    }
    const apply = el('button', 'btn', n === 0 ? 'Nothing to apply' : 'Apply ' + n + ' change' + (n === 1 ? '' : 's'));
    apply.disabled = n === 0;
    apply.addEventListener('click', async () => {
      overlay.remove();
      try {
        await TX.applyAuto(results);
        TX.say('Done: ' + results.high.length + ' set automatically, ' + results.medium.length +
          ' suggested for review. Use More filters, then Status, then Suggested, to review them.');
        TX.renderList();
      } catch (err) {
        TX.say('Could not apply: ' + err.message);
      }
    });
    sheet.appendChild(apply);

    const cancel = el('button', 'btn-link', 'Cancel');
    cancel.addEventListener('click', () => overlay.remove());
    sheet.appendChild(cancel);

    overlay.appendChild(sheet);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
  }
})();
