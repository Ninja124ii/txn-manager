// backup.js - the Backup and Restore cards on the Home page
(function () {
  const root = document.getElementById('backup-root');
  if (!root) return;
  const el = TX.el;

  function pwInput(placeholder) {
    const i = document.createElement('input');
    i.type = 'password';
    i.className = 'text-input';
    i.placeholder = placeholder;
    i.autocomplete = 'new-password';
    i.style.marginBottom = '8px';
    return i;
  }

  const statusCard = el('div', 'card');
  const msgEl = el('p', 'small', '');
  function say(msg) {
    msgEl.textContent = msg;
  }

  // ----- Create backup -----
  const createBox = el('details', 'card');
  createBox.appendChild(el('summary', null, 'Create encrypted backup'));
  createBox.appendChild(el('p', 'small',
    'Your data lives only in this browser. If Chrome data is cleared, it is gone. ' +
    'The backup file is locked with your password. If you forget the password, nobody can recover the file, not even this app. ' +
    'Your original PDF statements are not included, so keep them separately. ' +
    'Nothing is uploaded: the file goes to your Downloads folder, and you copy it somewhere safe yourself.'));
  const pw1 = pwInput('Choose a backup password (8+ characters)');
  const pw2 = pwInput('Type the password again');
  const createBtn = el('button', 'btn', 'Create backup file');
  createBox.appendChild(pw1);
  createBox.appendChild(pw2);
  createBox.appendChild(createBtn);

  // ----- Restore -----
  const restoreBox = el('details', 'card');
  restoreBox.appendChild(el('summary', null, 'Restore from a backup'));
  restoreBox.appendChild(el('p', 'small',
    'Restoring REPLACES everything currently in this browser with the contents of the backup. ' +
    'It also works on another phone: open this same website there and restore.'));
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.style.marginBottom = '8px';
  const restorePw = pwInput('Backup password');
  const restoreBtn = el('button', 'btn', 'Restore backup');
  restoreBox.appendChild(fileInput);
  restoreBox.appendChild(restorePw);
  restoreBox.appendChild(restoreBtn);

  root.appendChild(statusCard);
  root.appendChild(createBox);
  root.appendChild(restoreBox);
  root.appendChild(msgEl);

  // ----- Status and reminder -----
  async function renderStatus() {
    statusCard.replaceChildren();
    statusCard.appendChild(el('h3', null, 'Backup'));
    let last = null;
    let count = 0;
    try {
      last = await bkGetLast();
      count = await dbCount('transactions');
    } catch (e) {
      statusCard.appendChild(el('p', 'small', 'Could not read backup status.'));
      return;
    }
    if (!last) {
      statusCard.appendChild(el('p', count ? 'txn-flag' : 'small', count
        ? '⚠️ No backup yet. Your data exists only in this browser, and clearing Chrome data would erase it.'
        : 'No backup yet. Make one after you import your first statement.'));
      return;
    }
    const days = Math.floor((Date.now() - new Date(last.at).getTime()) / 86400000);
    const when = new Date(last.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    statusCard.appendChild(el('p', 'small',
      'Last backup: ' + when + ' (' + (days <= 0 ? 'today' : days + ' day' + (days === 1 ? '' : 's') + ' ago') +
      ')' + (last.restored ? ', restored from a file' : '') + '.'));
    if (days >= 7) {
      statusCard.appendChild(el('p', 'txn-flag', '⚠️ It has been a week or more. Time for a new backup.'));
    }
  }

  function download(bytes, filename) {
    const blob = new Blob([bytes], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function createBackup() {
    if (pw1.value.length < 8) { say('Please use at least 8 characters for the password.'); return; }
    if (pw1.value !== pw2.value) { say('The two passwords do not match.'); return; }
    if (!window.crypto || !crypto.subtle) { say('Encryption is not available in this browser (it needs HTTPS).'); return; }

    createBtn.disabled = true;
    try {
      say('Encrypting... this can take a few seconds.');
      const data = await bkExportAll();
      const plain = new TextEncoder().encode(JSON.stringify(data));
      const out = await bkEncrypt(plain, pw1.value);

      say('Checking that the backup can be opened...');
      const check = await bkDecrypt(out, pw1.value);
      if (check.length !== plain.length) throw new Error('The check failed. Please try again.');

      download(out, 'txn-backup-' + new Date().toISOString().slice(0, 10) + '.txnbackup');
      await bkSetLast({ at: data.createdAt, txnCount: data.stores.transactions.length });
      pw1.value = '';
      pw2.value = '';
      say('Backup created and checked (' + data.stores.transactions.length +
        ' transactions). Find it in your Downloads folder, then copy it somewhere safe outside Chrome.');
      await renderStatus();
    } catch (err) {
      say('Backup failed: ' + err.message);
    } finally {
      createBtn.disabled = false;
    }
  }

  async function restoreBackup() {
    const file = fileInput.files[0];
    if (!file) { say('Choose a backup file first.'); return; }
    if (!restorePw.value) { say('Type the backup password.'); return; }

    restoreBtn.disabled = true;
    try {
      say('Decrypting...');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const plain = await bkDecrypt(bytes, restorePw.value);
      const obj = JSON.parse(new TextDecoder().decode(plain));
      bkValidate(obj);

      const s = obj.stores;
      const current = await dbCount('transactions');
      const ok = window.confirm(
        'Restore this backup?\n\n' +
        'Made on: ' + new Date(obj.createdAt).toLocaleString() + '\n' +
        'Contains: ' + s.transactions.length + ' transactions, ' + s.categories.length +
        ' categories, ' + s.rules.length + ' rules.\n\n' +
        'This will REPLACE everything now in this browser (' + current + ' transactions). It cannot be undone.' +
        (current ? '\n\nIf you might need your current data, cancel and create a backup first.' : ''));
      if (!ok) { say('Restore cancelled. Nothing was changed.'); return; }

      await bkRestoreAll(obj);
      say('Restored. Reloading...');
      setTimeout(() => location.reload(), 800);
    } catch (err) {
      say('Restore failed, nothing was changed: ' + err.message);
    } finally {
      restoreBtn.disabled = false;
    }
  }

  createBtn.addEventListener('click', createBackup);
  restoreBtn.addEventListener('click', restoreBackup);

  const homeBtn = document.querySelector('#bottom-nav button[data-page="dashboard"]');
  if (homeBtn) homeBtn.addEventListener('click', () => { renderStatus(); });

  renderStatus();
})();
