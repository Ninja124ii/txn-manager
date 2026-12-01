// import.js - PDF import page: read PDF, parse, check duplicates, save
(function () {
  const fileInput = document.getElementById('import-file');
  const statusEl = document.getElementById('import-status');
  const resultsEl = document.getElementById('import-results');
  if (!fileInput) return;

  if (typeof pdfjsLib === 'undefined') {
    statusEl.textContent = 'The PDF reader could not load. Connect to the internet once and reload.';
    fileInput.disabled = true;
    return;
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  const historyEl = document.createElement('div');
  resultsEl.insertAdjacentElement('afterend', historyEl);

  // Safe element builder: uses textContent, so statement text can never run as code
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function formatINR(paise) {
    return '₹' + (paise / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  async function refreshCounts() {
    const set = (id, v) => {
      const n = document.getElementById(id);
      if (n) n.textContent = v;
    };
    set('count-transactions', await dbCount('transactions'));
    set('count-categories', await dbCount('categories'));
    set('count-rules', await dbCount('rules'));
  }

  // ---------- Reading the PDF ----------
  function buildLines(items) {
    const rows = [];
    items.forEach(it => {
      if (!it.str || !it.str.trim()) return;
      const x = it.transform[4];
      const y = it.transform[5];
      let row = rows.find(r => Math.abs(r.y - y) < 3);
      if (!row) {
        row = { y: y, parts: [] };
        rows.push(row);
      }
      row.parts.push({ x: x, w: it.width, s: it.str.trim() });
    });
    rows.sort((a, b) => b.y - a.y);
    return rows.map(r => {
      r.parts.sort((a, b) => a.x - b.x);
      let line = '';
      let prevEnd = null;
      r.parts.forEach(p => {
        if (prevEnd !== null) {
          const gap = p.x - prevEnd;
          line += gap > 8 ? ' | ' : (gap > 1 ? ' ' : '');
        }
        line += p.s;
        prevEnd = p.x + p.w;
      });
      return line;
    });
  }

  async function extractLines(data) {
    const task = pdfjsLib.getDocument({ data: data });
    let cancelled = false;

    task.onPassword = (updatePassword, reason) => {
      const wrong = reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD;
      const pw = window.prompt(
        wrong ? 'Wrong password. Try again:' : 'This PDF is password-protected. Enter password:'
      );
      if (pw === null) {
        cancelled = true;
        task.destroy();
      } else {
        updatePassword(pw);
      }
    };

    let pdf;
    try {
      pdf = await task.promise;
    } catch (err) {
      if (cancelled) throw new Error('CANCELLED');
      throw err;
    }

    const lines = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      statusEl.textContent = 'Reading page ' + i + ' of ' + pdf.numPages + '...';
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      buildLines(content.items).forEach(l => lines.push(l));
    }
    return lines;
  }

  // ---------- Showing things ----------
  function summaryRow(label, value) {
    const r = el('div', 'summary-row');
    r.appendChild(el('span', null, label));
    r.appendChild(el('b', null, value));
    return r;
  }

  function renderTxn(t, chip, extraCls) {
    const card = el('div', 'txn' + (t.status === 'review' ? ' txn-review' : '') + (extraCls ? ' ' + extraCls : ''));
    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, t.dateText));
    const sign = t.direction === 'debit' ? '−' : (t.direction === 'credit' ? '+' : '?');
    const cls = t.direction === 'debit' ? 'txn-debit' : (t.direction === 'credit' ? 'txn-credit' : '');
    top.appendChild(el('span', cls, sign + formatINR(t.amountPaise)));
    card.appendChild(top);
    if (chip) card.appendChild(el('div', 'chip', chip));
    card.appendChild(el('div', 'txn-desc', t.description));
    card.appendChild(el('div', 'txn-meta',
      'Balance after: ' + formatINR(t.balancePaise) + (t.mode ? '  •  ' + t.mode : '')));
    t.flags.forEach(f => card.appendChild(el('div', 'txn-flag', '⚠️ ' + f)));
    return card;
  }

  function toRecord(t) {
    return {
      date: t.date,
      dateText: t.dateText,
      description: t.description,
      rawLines: t.rawLines,
      amountPaise: t.amountPaise,
      direction: t.direction,
      balancePaise: t.balancePaise,
      mode: t.mode,
      reference: t.reference,
      counterparty: t.counterparty,
      flags: t.flags,
      needsReview: t.status === 'review',
      fingerprint: t.fingerprint,
      categoryId: null,
      categorySource: null
    };
  }

  function render(result, classified, info) {
    resultsEl.replaceChildren();

    if (!result.tableFound) {
      resultsEl.appendChild(el('div', 'card',
        'I could not find the table header row (Date | Particulars | Withdrawals | Deposits | Balance). ' +
        'This PDF may use a different layout.'));
      return;
    }

    const txns = result.transactions;
    const newOnes = classified.filter(c => c.status === 'new');
    const dups = classified.filter(c => c.status === 'duplicate');
    const possibles = classified.filter(c => c.status === 'possible');
    const breaks = txns.filter(t => t.flags.some(f => f.indexOf('Balance does not add up') === 0));
    let debit = 0;
    let credit = 0;
    txns.forEach(t => {
      if (t.direction === 'debit') debit += t.amountPaise;
      if (t.direction === 'credit') credit += t.amountPaise;
    });

    // Summary of the file
    const sum = el('div', 'card');
    sum.appendChild(el('h3', null, 'This file'));
    sum.appendChild(summaryRow('Opening balance',
      result.openingPaise === null ? 'Not found' : formatINR(result.openingPaise)));
    sum.appendChild(summaryRow('Transactions found', String(txns.length)));
    sum.appendChild(summaryRow('Balance chain breaks', String(breaks.length)));
    sum.appendChild(summaryRow('Lines I could not read', String(result.issues.length)));
    sum.appendChild(summaryRow('Total withdrawals', formatINR(debit)));
    sum.appendChild(summaryRow('Total deposits', formatINR(credit)));
    resultsEl.appendChild(sum);

    // Import plan + save button
    const plan = el('div', 'card');
    plan.appendChild(el('h3', null, 'Import plan'));
    plan.appendChild(summaryRow('New (will be saved)', String(newOnes.length)));
    plan.appendChild(summaryRow('Already imported (skipped)', String(dups.length)));
    plan.appendChild(summaryRow('Possible duplicates (your choice)', String(possibles.length)));
    if (info.previousImport) {
      plan.appendChild(el('div', 'txn-flag',
        '⚠️ This exact file was already imported on ' +
        new Date(info.previousImport.importedAt).toLocaleString() + '.'));
    }
    if (result.issues.length) {
      plan.appendChild(el('div', 'txn-flag',
        '⚠️ ' + result.issues.length + ' line(s) could not be read and will not be saved as transactions. ' +
        'They are kept in the import history.'));
    }
    const saveBtn = el('button', 'btn');
    plan.appendChild(saveBtn);
    resultsEl.appendChild(plan);

    function selected() {
      return classified.filter(c => c.status === 'new' || (c.status === 'possible' && c.import));
    }
    function updateSaveButton() {
      const n = selected().length;
      saveBtn.disabled = n === 0;
      saveBtn.textContent = n === 0 ? 'Nothing to save' : 'Save ' + n + ' transaction' + (n === 1 ? '' : 's');
    }
    updateSaveButton();

    // Unreadable lines
    if (result.issues.length) {
      const box = el('div', 'card');
      box.appendChild(el('h3', null, 'Lines I could not read'));
      result.issues.forEach(i => {
        box.appendChild(el('div', 'txn-flag', '⚠️ ' + i.reason));
        box.appendChild(el('div', 'raw-line', i.line));
      });
      resultsEl.appendChild(box);
    }

    // Possible duplicates: you decide
    if (possibles.length) {
      resultsEl.appendChild(el('h3', null, 'Possible duplicates (' + possibles.length + ')'));
      possibles.forEach(c => {
        const card = renderTxn(c.txn, c.note, 'txn-possible');
        const row = el('label', 'check-row');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.addEventListener('change', () => {
          c.import = box.checked;
          updateSaveButton();
        });
        row.appendChild(box);
        row.appendChild(el('span', null, 'Import anyway'));
        card.appendChild(row);
        resultsEl.appendChild(card);
      });
    }

    // New transactions that need review
    const reviewNew = newOnes.filter(c => c.txn.status === 'review');
    if (reviewNew.length) {
      resultsEl.appendChild(el('h3', null, 'New, needs review (' + reviewNew.length + ')'));
      reviewNew.forEach(c => resultsEl.appendChild(renderTxn(c.txn, 'Will be saved with a review mark')));
    }

    // Everything in the file
    const all = el('details');
    all.appendChild(el('summary', null, 'All transactions in this file (' + txns.length + ')'));
    const list = el('div', 'scroll-list');
    classified.forEach(c => {
      const chip = c.status === 'new' ? 'New' : c.note;
      const extra = c.status === 'duplicate' ? 'txn-dup' : (c.status === 'possible' ? 'txn-possible' : '');
      list.appendChild(renderTxn(c.txn, chip, extra));
    });
    all.appendChild(list);
    resultsEl.appendChild(all);

    // Ignored lines
    if (result.ignored.length) {
      const ig = el('details');
      ig.appendChild(el('summary', null, 'Ignored lines (' + result.ignored.length + ')'));
      result.ignored.forEach(i => {
        ig.appendChild(el('div', 'txn-meta', i.reason));
        ig.appendChild(el('div', 'raw-line', i.line));
      });
      resultsEl.appendChild(ig);
    }

    // Save
    saveBtn.addEventListener('click', async () => {
      const chosen = selected();
      if (!chosen.length) return;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';

      const dates = txns.map(t => t.date).filter(Boolean).sort();
      const reviewCount = chosen.filter(c => c.txn.status === 'review').length;
      const possibleSkipped = possibles.filter(c => !c.import).length;
      const importInfo = {
        fileName: info.file.name,
        fileSize: info.file.size,
        fileHash: info.fileHash,
        openingPaise: result.openingPaise,
        firstDate: dates.length ? dates[0] : null,
        lastDate: dates.length ? dates[dates.length - 1] : null,
        foundCount: txns.length,
        savedCount: chosen.length,
        duplicateCount: dups.length,
        possibleSkippedCount: possibleSkipped,
        reviewCount: reviewCount,
        ignoredCount: result.ignored.length,
        issues: result.issues
      };

      try {
        await saveImport(importInfo, chosen.map(c => toRecord(c.txn)));
        fileInput.value = '';
        statusEl.textContent = 'Saved.';
        resultsEl.replaceChildren();
        const done = el('div', 'card');
        done.appendChild(el('h3', null, 'Saved ✅'));
        done.appendChild(summaryRow('Transactions saved', String(chosen.length)));
        done.appendChild(summaryRow('Skipped as already imported', String(dups.length)));
        done.appendChild(summaryRow('Possible duplicates not imported', String(possibleSkipped)));
        done.appendChild(summaryRow('Saved with a review mark', String(reviewCount)));
        resultsEl.appendChild(done);
        await refreshCounts();
        await renderHistory();
      } catch (err) {
        statusEl.textContent = 'Save failed, nothing was saved: ' + err.message;
        updateSaveButton();
      }
    });
  }

  // ---------- Import history ----------
  async function renderHistory() {
    historyEl.replaceChildren();
    let imports;
    try {
      imports = await getImports();
    } catch (e) {
      return;
    }
    if (!imports.length) return;
    imports.sort((a, b) => (b.importedAt || '').localeCompare(a.importedAt || ''));

    historyEl.appendChild(el('h3', null, 'Import history'));
    imports.forEach(imp => {
      const card = el('div', 'card');
      card.appendChild(el('div', 'txn-top', imp.fileName || 'Statement'));
      card.appendChild(el('div', 'txn-meta', 'Imported ' + new Date(imp.importedAt).toLocaleString()));
      card.appendChild(el('div', 'txn-meta',
        'Period: ' + (imp.firstDate || '?') + ' to ' + (imp.lastDate || '?')));
      card.appendChild(el('div', 'txn-meta',
        'Saved ' + imp.savedCount + ' of ' + imp.foundCount +
        '  •  duplicates skipped ' + imp.duplicateCount +
        '  •  review ' + imp.reviewCount +
        '  •  unreadable lines ' + (imp.issues ? imp.issues.length : 0)));
      const undo = el('button', 'btn btn-small', 'Undo this import');
      undo.addEventListener('click', async () => {
        const ok = window.confirm(
          'Undo this import?\n\nThis deletes the ' + imp.savedCount +
          ' transactions saved from it, including any categories you set on them. ' +
          'Transactions that later imports skipped as duplicates will be removed too. ' +
          'This cannot be undone.');
        if (!ok) return;
        try {
          const removed = await deleteImport(imp.id);
          statusEl.textContent = 'Removed ' + removed + ' transactions.';
          resultsEl.replaceChildren();
          await refreshCounts();
          await renderHistory();
        } catch (err) {
          statusEl.textContent = 'Undo failed: ' + err.message;
        }
      });
      card.appendChild(undo);
      historyEl.appendChild(card);
    });
  }

  // ---------- Choosing a file ----------
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    resultsEl.replaceChildren();
    statusEl.textContent = 'Reading PDF...';
    try {
      const bytes = await file.arrayBuffer();
      const fileHash = await sha256Hex(bytes);
      const previousImport = fileHash ? await findImportByHash(fileHash) : null;

      const lines = await extractLines(new Uint8Array(bytes.slice(0)));
      if (lines.length === 0) {
        statusEl.textContent = 'No text found. This may be a scanned PDF (not supported yet).';
        return;
      }
      const result = parseStatementLines(lines);
      statusEl.textContent = 'Checking for duplicates...';
      const classified = await classifyTransactions(result.transactions);
      classified.forEach(c => { c.import = false; });
      statusEl.textContent = 'Done. Please review, then save.';
      render(result, classified, { file: file, fileHash: fileHash, previousImport: previousImport });
    } catch (err) {
      statusEl.textContent = err.message === 'CANCELLED' ? 'Cancelled.' : 'Error: ' + err.message;
    }
  });

  renderHistory();
})();
