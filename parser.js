// parser.js - turns extracted PDF text lines into transactions
// Layout: Date | Particulars | Withdrawals | Deposits | Balance
// All money is stored as whole paise (integers) to avoid decimal errors.

const MONTHS = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };
const TXN_START = /^(\d{2}-(?:\d{2}|[A-Za-z]{3})-(?:\d{4}|\d{2}))\s\|\s/;
const DATE_LIKE_START = /^\d{2}-(?:\d{2}|[A-Za-z]{3})-(?:\d{4}|\d{2})\b/;
const FOOTER = /^(page\s*\d+|closing balance|total\b|grand total|statement summary|end of statement|\*+|this is a computer|generated on|disclaimer)/i;
const FLAG_BALANCE = 'Balance does not add up (possible missing or misread transaction)';

function parseAmountToPaise(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.trim().replace(/\s*(cr|dr)\.?$/i, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(parseFloat(cleaned) * 100);
}

function parseDateToISO(text) {
  let d, m, y;
  const t = text.trim();
  let match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(t);
  if (match) {
    d = +match[1]; m = +match[2]; y = +match[3];
  } else {
    match = /^(\d{2})-([A-Za-z]{3})-(\d{2}|\d{4})$/.exec(t);
    if (!match) return null;
    d = +match[1];
    m = MONTHS[match[2].toLowerCase()];
    y = +match[3];
    if (!m) return null;
    if (y < 100) y += 2000;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

function parseDescription(desc) {
  const info = { mode: null, directionHint: null, reference: null, counterparty: null };
  const upi = /^UPI\/(DR|CR)\/([^/]*)\/([^/]*)/i.exec(desc);
  if (upi) {
    info.mode = 'UPI';
    info.directionHint = upi[1].toUpperCase() === 'DR' ? 'debit' : 'credit';
    if (/^\d{6,}$/.test(upi[2].trim())) info.reference = upi[2].trim();
    info.counterparty = upi[3].trim() || null;
  } else {
    const m = /^([A-Za-z]+)/.exec(desc);
    if (m) info.mode = m[1].toUpperCase();
  }
  return info;
}

function isHeaderRow(line) {
  return /date/i.test(line) && /particulars/i.test(line) && /balance/i.test(line);
}

function parseStatementLines(lines) {
  const result = {
    tableFound: false,
    openingPaise: null,
    transactions: [],
    issues: [],   // lines that look important but could not be read
    ignored: [],  // footers and extras
    skippedBeforeTable: 0
  };
  const rawTxns = [];
  let current = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (!result.tableFound) {
      if (isHeaderRow(line)) result.tableFound = true;
      else result.skippedBeforeTable++;
      continue;
    }

    // Header row repeated at the top of the next page
    if (isHeaderRow(line)) { current = null; continue; }

    if (/^opening balance\b/i.test(line)) {
      const parts = line.split(' | ');
      const val = parseAmountToPaise(parts[parts.length - 1]);
      if (result.openingPaise === null && parts.length >= 2 && val !== null) {
        result.openingPaise = val;
      } else {
        result.ignored.push({ line: line, reason: 'Extra or unreadable opening balance line' });
      }
      current = null;
      continue;
    }

    if (TXN_START.test(line)) {
      const parts = line.split(' | ').map(s => s.trim());
      const amount = parseAmountToPaise(parts[parts.length - 2]);
      const balance = parseAmountToPaise(parts[parts.length - 1]);
      if (parts.length >= 4 && amount !== null && balance !== null) {
        current = {
          dateText: parts[0],
          descParts: [parts.slice(1, -2).join(' ')],
          amountPaise: amount,
          balancePaise: balance,
          rawLines: [line]
        };
        rawTxns.push(current);
      } else {
        result.issues.push({ line: line, reason: 'Looks like a transaction but the amounts could not be read' });
        current = null;
      }
      continue;
    }

    if (DATE_LIKE_START.test(line)) {
      result.issues.push({ line: line, reason: 'Starts with a date but the columns were not recognised' });
      current = null;
      continue;
    }

    if (FOOTER.test(line)) {
      result.ignored.push({ line: line, reason: 'Footer or summary line' });
      current = null;
      continue;
    }

    if (current && !line.includes(' | ')) {
      current.descParts.push(line);   // wrapped description line
      current.rawLines.push(line);
      continue;
    }

    result.issues.push({
      line: line,
      reason: current ? 'Unexpected multi-column line after a transaction' : 'Line outside any transaction'
    });
  }

  // Build final transactions and decide debit/credit using the balance
  let prev = result.openingPaise;
  rawTxns.forEach((t, idx) => {
    const flags = [];
    const sep = /^UPI\//i.test(t.descParts[0]) ? '' : ' ';
    const description = t.descParts.join(sep).replace(/\s+/g, ' ').trim();
    const iso = parseDateToISO(t.dateText);
    if (!iso) flags.push('Date could not be read');

    const info = parseDescription(description);
    let direction = null;

    if (prev !== null) {
      const delta = t.balancePaise - prev;
      if (delta === -t.amountPaise) direction = 'debit';
      else if (delta === t.amountPaise) direction = 'credit';
      else flags.push(FLAG_BALANCE);
    } else if (idx === 0) {
      flags.push('Opening balance not found, so direction is based on the description only');
    }

    const hint = info.directionHint;
    if (direction && hint && direction !== hint) {
      flags.push('Description says ' + hint + ' but the balance says ' + direction);
    }
    if (!direction) {
      if (hint) direction = hint;
      else flags.push('Debit or credit could not be determined');
    }

    prev = t.balancePaise;

    result.transactions.push({
      date: iso,
      dateText: t.dateText,
      description: description,
      rawLines: t.rawLines,
      amountPaise: t.amountPaise,
      direction: direction,
      balancePaise: t.balancePaise,
      mode: info.mode,
      reference: info.reference,
      counterparty: info.counterparty,
      flags: flags,
      status: flags.length ? 'review' : 'ok',
      fingerprint: [
        iso || t.dateText,
        direction || '?',
        t.amountPaise,
        t.balancePaise,
        info.reference || description.toLowerCase().replace(/\s+/g, '')
      ].join('|')
    });
  });

  return result;
        }
