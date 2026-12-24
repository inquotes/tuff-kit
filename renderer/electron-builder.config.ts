/**
 * Packaging for the viewer: a Linux AppImage and a Windows NSIS installer (both x64),
 * updated from GitHub Releases of inquotes/tuff-kit by electron-updater (src/main/update.ts).
 *
 *   pnpm dist:linux   # or dist:win, on Windows
 *
 * Only the electron-vite build output and package.json go into app.asar; electron-builder adds the
 * production `dependencies` (electron-updater) itself. Everything else the renderer uses is bundled
 * by electron-vite, which is why it is listed under `devDependencies`.
 * No game files are ever packaged: the app reads the user's own client jar at run time.
 */

import type { Configuration } from 'electron-builder';

// Same switch as electron.vite.config.ts, so a packaging run can use its own build folder.
const out = (process.env['TUFFKIT_OUT'] ?? 'out').replace(/\/+$/, '');

const config: Configuration = {
  appId: 'io.github.inquotes.tuffkit',
  productName: 'tuff-kit',
  executableName: 'tuff-kit-viewer',
  copyright: 'Copyright © 2026 the tuff-kit authors',
  directories: { output: 'release', buildResources: 'build' },

  asar: true,
  files: [`${out}/**/*`, 'package.json', '!**/*.map'],
  extraMetadata: { main: `${out}/main/index.js` },
  // Next to app.asar, in `process.resourcesPath`.
  extraResources: [
    { from: '../LICENSE', to: 'LICENSE' },
    { from: '../THIRD_PARTY_NOTICES.md', to: 'THIRD_PARTY_NOTICES.md' },
    { from: '../buildkit/gametest/Simulation.java', to: 'gametest/Simulation.java' },
    { from: 'node_modules/@mediabunny/aac-encoder', to: 'licenses/aac-encoder',
      filter: ['LICENSE', 'README.md', 'licenses/ffmpeg/**/*'] },
    { from: 'node_modules/mediabunny/LICENSE', to: 'licenses/mediabunny/LICENSE' },
    // Default Views: only the View files (this folder also holds a README).
    { from: 'views', to: 'views', filter: ['*.json'] },
  ],

  // Double-click and "Open with…" run `tuff-kit-viewer <file>`, like the command line.
  fileAssociations: [
    {
      ext: 'litematic',
      // Windows ProgID; the description is what Explorer shows as the file type.
      name: 'tuffkit.litematic',
      description: 'Litematica Schematic',
      mimeType: 'application/x-litematic',
    },
  ],

  publish: { provider: 'github', owner: 'inquotes', repo: 'tuff-kit', releaseType: 'draft' },

  linux: {
    target: [{ target: 'AppImage', arch: ['x64'] }],
    category: 'Graphics',
    synopsis: 'Litematica Schematic viewer',
    description: 'Opens a Litematica Schematic and draws it the way Minecraft does.',
  },
  appImage: {
    artifactName: 'tuff-kit-viewer-${version}-${arch}.${ext}',
  },

  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    // Unsigned for now: Windows SmartScreen warns on first install.
  },
  nsis: {
    // A one-click, per-user install: no admin rights, and updates install silently on quit.
    oneClick: true,
    perMachine: false,
    artifactName: 'tuff-kit-viewer-setup-${version}-${arch}.${ext}',
    deleteAppDataOnUninstall: false,
  },
};

export default config;
