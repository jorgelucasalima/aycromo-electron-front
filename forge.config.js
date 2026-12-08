const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { FuseV1Options, FuseVersion } = require('@electron/fuses');

const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = {
  packagerConfig: {
    name: 'aycromo',
    executableName: 'aycromo',
    appBundleId: 'br.ufrpe.aycromo',
    icon: 'build/icon', // a extensão (.ico, .icns, .png) é escolhida por plataforma
    asar: true,
    // Fica fora do asar, em resources/, para o motor Python conseguir ler:
    // - scripts/: código-fonte e o executável do PyInstaller (scripts/bin/aycromo_engine/)
    // - best-yolo11.pt: modelo padrão
    // - datasets/: dataset interno usado pelo Benchmark (images/ + labels/)
    extraResource: [
      './src/scripts',
      './best-yolo11.pt',
      './public/datasets',
    ],
    ignore: (file) => {
      if (!file) return false;
      if (file === '/package.json') return false;
      if (file.startsWith('/.vite')) return false;
      if (file.startsWith('/node_modules')) return false;
      // Só o ícone vai para dentro do app (usado pela janela no Linux/Windows).
      if (file === '/build' || file === '/build/icon.png') return false;
      return true;
    },
    osxSign: process.env.APPLE_ID ? {
      hardenedRuntime: true,
      entitlements: 'build/entitlements.mac.plist',
      entitlementsInherit: 'build/entitlements.mac.plist',
      gatekeeperAssess: false
    } : undefined,
    osxNotarize: (process.env.APPLE_ID && process.env.APPLE_ID_PASSWORD) ? {
      appleId: process.env.APPLE_ID,
      appleIdPassword: process.env.APPLE_ID_PASSWORD,
      teamId: process.env.APPLE_TEAM_ID
    } : undefined,
  },
  hooks: {
    // Sem certificado da Apple, assina o .app de forma ad hoc. Sem isso, o macOS
    // em Apple Silicon recusa abrir o app baixado ("está danificado"); com a
    // assinatura ad hoc, basta abrir com clique direito > Abrir na primeira vez.
    postPackage: async (forgeConfig, { platform, outputPaths }) => {
      if (platform !== 'darwin' || process.env.APPLE_ID) return;
      for (const outDir of outputPaths) {
        const appPath = path.join(outDir, 'aycromo.app');
        console.log(`[postPackage] Assinatura ad hoc: ${appPath}`);
        execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
      }
    },
  },
  rebuildConfig: {},
  makers: [
    // Windows: instalador Setup.exe (Squirrel) e versão portátil em .zip
    {
      name: '@electron-forge/maker-squirrel',
      platforms: ['win32'],
      config: {
        name: 'aycromo',
        authors: 'Jorge Lima',
        description: 'Detecção, contagem e anotação de cromossomos em imagens de metáfase',
        setupIcon: 'build/icon.ico',
        setupExe: 'aycromo-setup.exe',
        noMsi: true,
      },
    },
    {
      name: '@electron-forge/maker-zip',
      platforms: ['darwin', 'win32'],
    },
    // Linux (Debian/Ubuntu): pacote .deb
    {
      name: '@electron-forge/maker-deb',
      platforms: ['linux'],
      config: {
        options: {
          name: 'aycromo',
          productName: 'Aycromo',
          genericName: 'Análise de cromossomos',
          description: 'Detecção, contagem e anotação de cromossomos em imagens de metáfase',
          maintainer: 'Jorge Lima',
          homepage: 'https://github.com/jorgelucasalima/aycromo-electron-front',
          icon: 'build/icon-512.png',
          categories: ['Science', 'Education'],
        },
      },
    },
    // macOS: imagem de disco .dmg
    {
      name: '@electron-forge/maker-dmg',
      platforms: ['darwin'],
      config: {
        name: 'aycromo',
        icon: 'build/icon.icns',
        format: 'ULFO',
      },
    },
  ],
  plugins: [
    {
      name: '@electron-forge/plugin-auto-unpack-natives',
      config: {},
    },
    {
      name: '@electron-forge/plugin-vite',
      config: {
        // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
        // If you are familiar with Vite configuration, it will look really familiar.
        build: [
          {
            // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
            entry: 'src/main.js',
            config: 'vite.main.config.mjs',
            target: 'main',
          },
          {
            entry: 'src/preload.js',
            config: 'vite.preload.config.mjs',
            target: 'preload',
          },
        ],
        renderer: [
          {
            name: 'main_window',
            config: 'vite.renderer.config.mjs',
          },
        ],
      },
    },
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      resetAdHocDarwinSignature: true,
    }),
  ],
};
