// txn-picker.js - the "choose a category" bottom sheet
(function () {
  const el = TX.el;

  TX.openPicker = function (t) {
    const overlay = el('div', 'sheet-overlay');
    const sheet = el('div', 'sheet');
    sheet.appendChild(el('h3', null, 'Choose a category'));
    sheet.appendChild(el('div', 'txn-meta',
      (t.counterparty || t.mode || 'Transaction') + '  •  ' + TX.formatDate(t) + '  •  ' + TX.formatINR(t.amountPaise)));

    function item(label, newId, extra) {
      const current = t.categoryId === newId || (newId == null && t.categoryId == null);
      const b = el('button', 'sheet-item' + (extra ? ' ' + extra : '') + (current ? ' sheet-current' : ''), label);
      b.addEventListener('click', () => chooseCategory(t, newId, overlay));
      return b;
    }

    sheet.appendChild(item('Uncategorized', null, 'sheet-none'));

    if (!TX.categories.length) {
      sheet.appendChild(el('p', 'small', 'You have no categories yet. Create some in the Categories tab.'));
    }
    TX.sortedTops().forEach(top => {
      sheet.appendChild(item(top.name, top.id));
      TX.subsOf(top.id).forEach(sub => sheet.appendChild(item('› ' + sub.name, sub.id, 'sheet-sub')));
    });

    const cancel = el('button', 'btn-link', 'Cancel');
    cancel.addEventListener('click', () => overlay.remove());
    sheet.appendChild(cancel);

    overlay.appendChild(sheet);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.remove();
    });
    document.body.appendChild(overlay);
  };

  async function chooseCategory(t, newId, overlay) {
    overlay.remove();
    try {
      await TX.applyCategory([t], newId, 'manual');
      if (newId != null) await TX.offerSameMerchant(t, newId);
      TX.say(newId == null ? 'Category removed.' : 'Saved as ' + TX.catLabel(newId) + '.');
      TX.renderList();
    } catch (err) {
      TX.say('Could not save: ' + err.message);
    }
  }
})();
