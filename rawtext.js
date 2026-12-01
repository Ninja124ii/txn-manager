pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const fileInput = document.getElementById('pdf-file');
const statusEl = document.getElementById('status');
const selectEl = document.getElementById('page-select');
const outputEl = document.getElementById('output');
const copyBtn = document.getElementById('copy-btn');

let pagesText = [];

// Turn PDF.js text pieces into readable lines (grouped by vertical position)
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
  }).join('\n');
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  if (!file) return;

  pagesText = [];
  selectEl.innerHTML = '';
  outputEl.value = '';
  statusEl.textContent = 'Reading PDF...';
  let cancelled = false;

  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const task = pdfjsLib.getDocument({ data: data });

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

    const pdf = await task.promise;

    for (let i = 1; i <= pdf.numPages; i++) {
      statusEl.textContent = 'Reading page ' + i + ' of ' + pdf.numPages + '...';
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      pagesText.push(buildLines(content.items));
    }

    pagesText.forEach((_, idx) => {
      const opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = (idx + 1);
      selectEl.appendChild(opt);
    });

    const totalChars = pagesText.join('').length;
    if (totalChars === 0) {
      statusEl.textContent = 'No text found. This may be a scanned PDF (not supported yet).';
    } else {
      statusEl.textContent = 'Done: ' + pdf.numPages + ' page(s) read.';
      outputEl.value = pagesText[0];
    }
  } catch (err) {
    if (cancelled) {
      statusEl.textContent = 'Cancelled.';
    } else {
      statusEl.textContent = 'Error: ' + err.message;
    }
  }
});

selectEl.addEventListener('change', () => {
  outputEl.value = pagesText[selectEl.value] || '';
});

copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(outputEl.value);
    statusEl.textContent = 'Copied!';
  } catch (e) {
    outputEl.select();
    statusEl.textContent = 'Select all and copy manually.';
  }
});
