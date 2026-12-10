import fs from 'node:fs';
import path from 'node:path';
import { build } from 'astro';

async function runBuild() {
  const rootDir = process.cwd();
  await build({
    root: rootDir,
    logLevel: 'warn',
  });

  // Ensure local generated image assets are present in dist/src/assets/images
  const srcAssets = path.resolve(rootDir, 'src', 'assets');
  const distAssets = path.resolve(rootDir, 'dist', 'src', 'assets');
  if (fs.existsSync(srcAssets)) {
    fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
  }
}

runBuild().catch((err) => {
  console.error('Astro build failed:', err);
  process.exit(1);
});
