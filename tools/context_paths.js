import os from 'os';
import path from 'path';
import fs from 'fs';

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getContextDirectory() {
  const homeDir = os.homedir();
  const documentsDir = path.join(homeDir, 'Documents');
  let baseDir = documentsDir;
  try {
    ensureDir(baseDir);
  } catch (error) {
    baseDir = homeDir;
  }
  const contextDir = path.join(baseDir, 'coffeeinabit_context');
  ensureDir(contextDir);
  return contextDir;
}

