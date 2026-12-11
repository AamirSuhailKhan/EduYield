import fs from 'node:fs';
import path from 'node:path';

const MAX_CHUNK_BYTES = 490_000;
const assetsDir = path.resolve('dist/assets');
if (!fs.existsSync(assetsDir)) {
  console.error('dist/assets not found. Run `vite build` first.');
  process.exit(1);
}

const legacyEnabled =
  process.env.LEGACY_FIRESTORE_FALLBACK === 'true' ||
  process.env.VITE_LEGACY_FIRESTORE_FALLBACK === 'true';

const jsFiles = fs.readdirSync(assetsDir).filter((name) => name.endsWith('.js'));
const oversized = [];
const leakedFirestoreSymbols = [];

for (const name of jsFiles) {
  const fullPath = path.join(assetsDir, name);
  const stat = fs.statSync(fullPath);
  if (stat.size > MAX_CHUNK_BYTES) {
    oversized.push({ file: name, bytes: stat.size, maxBytes: MAX_CHUNK_BYTES });
  }
  if (!legacyEnabled) {
    const body = fs.readFileSync(fullPath, 'utf8');
    for (const marker of [
      'getDocsFromServer',
      'fetchWorkspaceData',
      'syncUserProfile',
      'commitChanges',
      'writeBatch',
      'runTransaction',
      'firestoreStore',
      'firestore.googleapis.com/google.firestore',
    ]) {
      if (body.includes(marker)) {
        leakedFirestoreSymbols.push({ file: name, marker });
      }
    }
  }
}

if (oversized.length > 0) {
  console.error('Bundle chunk threshold exceeded:', JSON.stringify(oversized));
  process.exit(1);
}

if (leakedFirestoreSymbols.length > 0) {
  console.error(
    'Production bundle includes legacy client Firestore tenant logic while LEGACY_FIRESTORE_FALLBACK is disabled:',
    JSON.stringify(leakedFirestoreSymbols),
  );
  process.exit(1);
}

const largest = jsFiles
  .map((name) => ({ file: name, bytes: fs.statSync(path.join(assetsDir, name)).size }))
  .sort((a, b) => b.bytes - a.bytes)
  .slice(0, 5);

console.log(
  JSON.stringify({
    ok: true,
    chunksChecked: jsFiles.length,
    maxChunkBytes: MAX_CHUNK_BYTES,
    legacyFirestoreFallback: legacyEnabled,
    topChunks: largest,
  }),
);
