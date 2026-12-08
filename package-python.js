// Compila o motor Python do Aycromo (src/scripts/aycromo_engine.py) com o
// PyInstaller, gerando src/scripts/bin/aycromo_engine/ (modo --onedir).
//
// O executável precisa ser gerado em cada sistema operacional (Windows, Linux e
// macOS), porque o PyInstaller não faz compilação cruzada. No CI isso é feito
// pela matriz de .github/workflows/build.yml.
//
// Interpretador: AYCROMO_PYTHON, ou "python" (Windows) / "python3" (demais).
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const scriptsDir = path.join(__dirname, 'src', 'scripts');
const binDir = path.join(scriptsDir, 'bin');
const workDir = path.join(__dirname, 'build', 'pyinstaller-work');
const entry = path.join(scriptsDir, 'aycromo_engine.py');
const python = process.env.AYCROMO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

fs.rmSync(path.join(binDir, 'aycromo_engine'), { recursive: true, force: true });
fs.mkdirSync(binDir, { recursive: true });

// Só copia metadados de pacotes que estão de fato instalados (a lista de
// dependências do Ultralytics muda entre versões).
function installed(pkgs) {
  const code = 'import sys, importlib.metadata as m\n' +
    'for p in sys.argv[1:]:\n' +
    '    try:\n        m.distribution(p); print(p)\n' +
    '    except m.PackageNotFoundError:\n        pass\n';
  const r = spawnSync(python, ['-c', code, ...pkgs], { encoding: 'utf8' });
  if (r.status !== 0) return pkgs;
  return r.stdout.split(/\r?\n/).filter(Boolean);
}

const args = [
  '-m', 'PyInstaller',
  '--noconfirm',
  '--clean',
  '--onedir',
  '--console',
  '--name', 'aycromo_engine',
  '--distpath', binDir,
  '--workpath', workDir,
  '--specpath', workDir,
  '--paths', scriptsDir,
  '--collect-all', 'ultralytics',
  '--collect-all', 'torch',
  '--collect-all', 'torchvision',
  '--collect-all', 'onnxruntime',
  // O Ultralytics confere versões de pacotes via importlib.metadata; sem os
  // metadados ele tenta instalar o pacote com pip em tempo de execução.
  ...installed(['ultralytics', 'torch', 'torchvision', 'onnxruntime', 'opencv-python',
      'opencv-python-headless', 'numpy', 'pillow', 'tqdm', 'requests', 'packaging',
      'filelock', 'pyyaml', 'py-cpuinfo', 'polars', 'psutil', 'scipy', 'matplotlib'])
    .flatMap((pkg) => ['--copy-metadata', pkg]),
  ...['detect_chromosomes', 'benchmark', 'detection_metrics', 'ultralytics', 'torch',
      'torchvision', 'onnxruntime', 'cv2', 'numpy', 'yaml']
    .flatMap((mod) => ['--hidden-import', mod]),
  entry,
];

console.log(`Compilando o motor Python com PyInstaller (${python})...`);
const result = spawnSync(python, args, { stdio: 'inherit' });

if (result.error || result.status !== 0) {
  console.error('Erro durante a compilação do PyInstaller:', result.error ? result.error.message : `código ${result.status}`);
  process.exit(1);
}

const exe = path.join(binDir, 'aycromo_engine', process.platform === 'win32' ? 'aycromo_engine.exe' : 'aycromo_engine');
if (!fs.existsSync(exe)) {
  console.error(`Executável não encontrado após a compilação: ${exe}`);
  process.exit(1);
}
console.log(`Motor compilado em: ${exe}`);
