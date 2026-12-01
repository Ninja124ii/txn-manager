// import.js - PDF import page: read PDF, parse it, show a preview (nothing is saved yet)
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

  // Group PDF text pieces into lines by vertical position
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

  async function extractLines(file) {
    const data = new Uint8Array(await file.arrayBuffer());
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

  function summaryRow(label, value) {
    const r = el('div', 'summary-row');
    r.appendChild(el('span', null, label));
    r.appendChild(el('b', null, value));
    return r;
  }

  function renderTxn(t) {
    const card = el('div', 'txn' + (t.status === 'review' ? ' txn-review' : ''));
    const top = el('div', 'txn-top');
    top.appendChild(el('span', null, t.dateText));
    const sign = t.direction === 'debit' ? '−' : (t.direction === 'credit' ? '+' : '?');
    const cls = t.direction === 'debit' ? 'txn-debit' : (t.direction === 'credit' ? 'txn-credit' : '');
    top.appendChild(el('span', cls, sign + formatINR(t.amountPaise)));
    card.appendChild(top);
    card.appendChild(el('div', 'txn-desc', t.description));
    card.appendChild(el('div', 'txn-meta',
      'Balance after: ' + formatINR(t.balancePaise) + (t.mode ? '  •  ' + t.mode : '')));
    t.flags.forEach(f => card.appendChild(el('div', 'txn-flag', '⚠️ ' + f)));
    return card;
  }

  function render(result) {
    resultsEl.replaceChildren();

    if (!result.tableFound) {
      const c = el('div', 'card',
        'I could not find the table header row (Date | Particulars | Withdrawals | Deposits | Balance). ' +
        'This PDF may use a different layout.');
      resultsEl.appendChild(c);
      return;
    }

    const txns = result.transactions;
    const review = txns.filter(t => t.status === 'review');
    const breaks = txns.filter(t => t.flags.some(f => f.indexOf('Balance does not add up') === 0));
    let debit = 0;
    let credit = 0;
    txns.forEach(t => {
      if (t.direction === 'debit') debit += t.amountPaise;
      if (t.direction === 'credit') credit += t.amountPaise;
    });

    const sum = el('div', 'card');
    sum.appendChild(el('h3', null, 'Summary'));
    sum.appendChild(summaryRow('Opening balance',
      result.openingPaise === null ? 'Not found' : formatINR(result.openingPaise)));
    sum.appendChild(summaryRow('Transactions found', String(txns.length)));
    sum.appendChild(summaryRow('Need your review', String(review.length)));
    sum.appendChild(summaryRow('Balance chain breaks', String(breaks.length)));
    sum.appendChild(summaryRow('Lines I could not read', String(result.issues.length)));
    sum.appendChild(summaryRow('Total withdrawals', formatINR(debit)));
    sum.appendChild(summaryRow('Total deposits', formatINR(credit)));
    resultsEl.appendChild(sum);

    if (result.issues.length) {
      const box = el('div', 'card');
      box.appendChild(el('h3', null, 'Lines I could not read (not imported)'));
      result.issues.forEach(i => {
        box.appendChild(el('div', 'txn-flag', '⚠️ ' + i.reason));
        box.appendChild(el('div', 'raw-line', i.line));
      });
      resultsEl.appendChild(box);
    }

    if (review.length) {
      resultsEl.appendChild(el('h3', null, 'Needs review (' + review.length + ')'));
      review.forEach(t => resultsEl.appendChild(renderTxn(t)));
    }

    const all = el('details');
    all.appendChild(el('summary', null, 'All transactions (' + txns.length + ')'));
    const list = el('div', 'scroll-list');
    txns.forEach(t => list.appendChild(renderTxn(t)));
    all.appendChild(list);
    resultsEl.appendChild(all);

    if (result.ignored.length) {
      const ig = el('details');
      ig.appendChild(el('summary', null, 'Ignored lines (' + result.ignored.length + ')'));
      result.ignored.forEach(i => {
        ig.appendChild(el('div', 'txn-meta', i.reason));
        ig.appendChild(el('div', 'raw-line', i.line));
      });
      resultsEl.appendChild(ig);
    }
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    resultsEl.replaceChildren();
    statusEl.textContent = 'Reading PDF...';
    try {
      const lines = await extractLines(file);
      if (lines.length === 0) {
        statusEl.textContent = 'No text found. This may be a scanned PDF (not supported yet).';
        return;
      }
      const result = parseStatementLines(lines);
      statusEl.textContent = 'Done. Please review the preview below.';
      render(result);
    } catch (err) {
      statusEl.textContent = err.message === 'CANCELLED' ? 'Cancelled.' : 'Error: ' + err.message;
    }
  });
})();
