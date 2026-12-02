// backup-crypto.js - password-based encryption for backup files (AES-GCM, in your browser)
const BK_MAGIC = 'TXNBK1';
const BK_ITERATIONS = 600000;

async function bkDeriveKey(password, salt, iterations) {
  const baseKey = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// File layout: MAGIC + iterations (4 bytes) + salt (16) + iv (12) + encrypted data
async function bkEncrypt(plainBytes, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await bkDeriveKey(password, salt, BK_ITERATIONS);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, plainBytes));

  const magic = new TextEncoder().encode(BK_MAGIC);
  const out = new Uint8Array(magic.length + 4 + 16 + 12 + cipher.length);
  let pos = 0;
  out.set(magic, pos);
  pos += magic.length;
  new DataView(out.buffer).setUint32(pos, BK_ITERATIONS);
  pos += 4;
  out.set(salt, pos);
  pos += 16;
  out.set(iv, pos);
  pos += 12;
  out.set(cipher, pos);
  return out;
}

async function bkDecrypt(fileBytes, password) {
  const magic = new TextEncoder().encode(BK_MAGIC);
  if (fileBytes.length < magic.length + 4 + 16 + 12 + 16) {
    throw new Error('This file is too small to be a backup.');
  }
  for (let i = 0; i < magic.length; i++) {
    if (fileBytes[i] !== magic[i]) throw new Error('This is not a backup file from this app.');
  }
  let pos = magic.length;
  const view = new DataView(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength);
  const iterations = view.getUint32(pos);
  pos += 4;
  if (iterations < 1000 || iterations > 5000000) throw new Error('Unsupported backup settings.');
  const salt = fileBytes.slice(pos, pos + 16);
  pos += 16;
  const iv = fileBytes.slice(pos, pos + 12);
  pos += 12;
  const cipher = fileBytes.slice(pos);

  const key = await bkDeriveKey(password, salt, iterations);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, cipher));
  } catch (e) {
    throw new Error('Wrong password, or the file is damaged.');
  }
}
