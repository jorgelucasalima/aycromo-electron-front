import { app, BrowserWindow, ipcMain, dialog, nativeImage } from 'electron';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import { spawn } from 'child_process';
import fs from 'fs';

// Impede múltiplas instâncias durante a instalação no Windows
if (started) {
  app.quit();
}

const createWindow = () => {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: path.join(app.getAppPath(), 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`));
  }

  if (!app.isPackaged) {
    mainWindow.webContents.openDevTools();
  }

  // Debug: log renderer console messages to main terminal
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[Renderer] ${message} (at ${sourceId}:${line})`);
  });
};

/**
 * Motor de inferência (Python/Ultralytics).
 *
 * - App empacotado (Windows, Linux e macOS): usa o executável gerado pelo
 *   PyInstaller em resources/scripts/bin/aycromo_engine/, que já traz Python,
 *   PyTorch, Ultralytics e ONNX Runtime. O usuário não precisa instalar nada.
 * - Desenvolvimento (npm start): roda src/scripts/aycromo_engine.py com o Python
 *   do sistema, ou com o interpretador indicado em AYCROMO_PYTHON.
 *
 * Retorna { command, baseArgs } para o spawn: o subcomando (detect | benchmark)
 * e os argumentos são acrescentados por quem chama.
 */
const getEngineCommand = () => {
  const exeName = process.platform === 'win32' ? 'aycromo_engine.exe' : 'aycromo_engine';
  const scriptsDir = app.isPackaged
    ? path.join(process.resourcesPath, 'scripts')
    : path.join(app.getAppPath(), 'src', 'scripts');

  const binPath = path.join(scriptsDir, 'bin', 'aycromo_engine', exeName);
  if (fs.existsSync(binPath)) {
    return { command: binPath, baseArgs: [] };
  }

  const python = process.env.AYCROMO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return { command: python, baseArgs: [path.join(scriptsDir, 'aycromo_engine.py')] };
};

const resolveModelPath = (modeloPath) => {
  if (path.isAbsolute(modeloPath)) return modeloPath;
  
  if (app.isPackaged) {
    return path.join(process.resourcesPath, modeloPath);
  }
  return path.join(app.getAppPath(), modeloPath);
};

/**
 * Datasets internos (ex.: 'datasets/yolo/images') vêm em resources/datasets no
 * app empacotado e em public/datasets durante o desenvolvimento. Se o usuário
 * escolher a pasta raiz de um dataset YOLO (com images/ e labels/ dentro),
 * usa a subpasta images/.
 */
const resolveDatasetPath = (datasetPath) => {
  let resolved = datasetPath;
  if (!path.isAbsolute(datasetPath)) {
    const candidates = app.isPackaged
      ? [path.join(process.resourcesPath, datasetPath)]
      : [path.join(app.getAppPath(), 'public', datasetPath), path.join(process.cwd(), 'public', datasetPath)];
    resolved = candidates.find((p) => fs.existsSync(p)) || candidates[0];
  }
  const imagesSubdir = path.join(resolved, 'images');
  if (fs.existsSync(imagesSubdir) && fs.statSync(imagesSubdir).isDirectory()) {
    return imagesSubdir;
  }
  return resolved;
};

/**
 * Dimensões reais da imagem, lidas no processo principal. A normalização YOLO
 * das anotações depende delas e não pode usar o tamanho da imagem que por acaso
 * está aberta na tela.
 */
const getImageSize = (imagePath, fallbackW, fallbackH) => {
  try {
    const size = nativeImage.createFromPath(imagePath).getSize();
    if (size.width > 0 && size.height > 0) return size;
  } catch (e) {
    console.error(`[Anotações] Não foi possível ler o tamanho de ${imagePath}: ${e.message}`);
  }
  return { width: fallbackW, height: fallbackH };
};

const toYoloTxt = ({ path: imagePath, width, height, boxes }) => {
  const size = getImageSize(imagePath, width, height);
  let txtContent = "";
  for (const box of boxes) {
    // Formato YOLO: class x_center y_center w h (normalizado 0.0 a 1.0)
    const x_center = (box.x + box.w / 2) / size.width;
    const y_center = (box.y + box.h / 2) / size.height;
    const w_norm = box.w / size.width;
    const h_norm = box.h / size.height;
    txtContent += `0 ${x_center.toFixed(6)} ${y_center.toFixed(6)} ${w_norm.toFixed(6)} ${h_norm.toFixed(6)}\n`;
  }
  return txtContent;
};

// --- IPC HANDLERS ---
/**
 * 1. Importação de Modelos (.pt ou .onnx)
 */
ipcMain.handle('import-model', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Selecionar Modelo de Visão',
    properties: ['openFile'],
    filters: [
      { name: 'Modelos de IA', extensions: ['onnx', 'pt'] }
    ]
  });

  if (result.canceled || result.filePaths.length === 0) return null;

  return { 
    name: path.basename(result.filePaths[0]), 
    path: result.filePaths[0] 
  };
});

/**
 * 2. Importação de Pastas de Dataset
 */
ipcMain.handle('import-dataset', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Selecionar Pasta do Dataset',
    properties: ['openDirectory'],
  });

  if (result.canceled || result.filePaths.length === 0) return null;

  return { 
    name: path.basename(result.filePaths[0]), 
    path: result.filePaths[0] 
  };
});

/**
 * 2.5 Seleção Nativa de Múltiplas Imagens (Evita problema de Segurança de Sandbox do Browser)
 */
ipcMain.handle('select-images', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Selecionar Imagens de Cromossomos',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Imagens', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] }]
  });

  if (result.canceled || result.filePaths.length === 0) return [];

  // Converte pra base64 internamente pra exibir direto no Chromium (opcional)
  // Ou melhor, retornamos os buffers criados temporariamente para obj URL nativos
  return result.filePaths.map(p => {
     // Lemos a imagem nativa como URL Data e enviamos puro para o frontend.
     // Isso resolve o problema the "Not allowed to load local resource" em algumas configs do vite.
     try {
       const b = fs.readFileSync(p);
       const ext = path.extname(p).toLowerCase().replace('.', '');
       const base64 = `data:image/${ext};base64,${b.toString('base64')}`;
       return { path: p, name: path.basename(p), url: base64 };
     } catch (e) {
       return { path: p, name: path.basename(p), url: null };
     }
  });
});

/**
 * 3. Gerenciador de Inferência Híbrido (Python ou ONNX)
 * Usado na tela de "Laboratório de Análise" para detecção visual (bounding boxes)
 */
ipcMain.handle('run-inference', async (event, data) => {
  const { modeloPath, imagens } = data;
  
  console.log(`[Inference Manager] Iniciando processamento universal no Motor Python. Modelo: ${modeloPath}`);

  try {
    // O Python via Ultralytics carrega nativamente tanto .pt quanto .onnx, 
    // lendo os metadados do modelo para descobrir se a imagem precisa ser convertida 
    // para Preto&Branco e/ou redimensionada para 224x224 automaticamente.
    return await runPythonInference(modeloPath, imagens);
  } catch (error) {
    console.error("Erro fatal na inferência:", error);
    throw error;
  }
});

/**
 * 4. Listagem de Arquivos (Imagens)
 */
ipcMain.handle('list-files', async (event, relativePath) => {
  const cleanPath = relativePath.replace(/^\/|^\\/, ''); 
  
  const searchPaths = [
    path.join(process.cwd(), 'public', cleanPath),
    path.join(app.getAppPath(), cleanPath),
    path.join(app.getAppPath(), 'public', cleanPath)
  ];

  console.log(`[ListFiles] Procurando pasta '${cleanPath}' em:`);
  
  let foundPath = null;
  for (const p of searchPaths) {
    if (fs.existsSync(p)) {
      foundPath = p;
      break;
    }
  }

  if (!foundPath) {
    console.error(`[ListFiles] ERRO: Pasta não encontrada.`);
    return [];
  }

  try {
    const files = fs.readdirSync(foundPath);
    const images = files
      .filter(file => /\.(jpg|jpeg|png|bmp|webp)$/i.test(file))
      .map(file => path.join(foundPath, file));
    return images;
  } catch (e) {
    console.error(`[ListFiles] Erro ao ler diretório: ${e.message}`);
    return [];
  }
});

/**
 * 5. BENCHMARK METRICS (FALTAVA ISSO AQUI!)
 * Calcula mAP, Precision e Recall usando benchmark.py
 */
ipcMain.handle('run-benchmark-metrics', async (event, data) => {
  const { modeloPath, datasetPath } = data;
  
  const finalModelPath = resolveModelPath(modeloPath);
  const finalDatasetPath = resolveDatasetPath(datasetPath);

  const { command, baseArgs } = getEngineCommand();
  const spawnArgs = [...baseArgs, 'benchmark', finalModelPath, finalDatasetPath];

  console.log(`[Benchmark] Iniciando teste...`);
  console.log(` - Comando: ${command}`);
  console.log(` - Modelo (Resolvido): ${finalModelPath}`);
  console.log(` - Dataset: ${finalDatasetPath}`);

  return new Promise((resolve, reject) => {
    const pythonProcess = spawn(command, spawnArgs);

    let stdoutData = "";
    let stderrData = "";

    pythonProcess.stdout.on('data', (d) => stdoutData += d.toString());
    pythonProcess.stderr.on('data', (d) => stderrData += d.toString());

    pythonProcess.on('close', (code) => {
      // O benchmark.py delimita o resultado com ___JSON_START___ / ___JSON_END___
      // (logs do Ultralytics podem vir antes). Sem os marcadores (ex.: erro
      // impresso direto), cai no primeiro '{' até o último '}'.
      const startMarker = '___JSON_START___';
      const endMarker = '___JSON_END___';
      let jsonString = null;
      const markerStart = stdoutData.indexOf(startMarker);
      const markerEnd = stdoutData.indexOf(endMarker);
      if (markerStart !== -1 && markerEnd > markerStart) {
        jsonString = stdoutData.substring(markerStart + startMarker.length, markerEnd).trim();
      } else {
        const first = stdoutData.indexOf('{');
        const last = stdoutData.lastIndexOf('}');
        if (first !== -1 && last > first) jsonString = stdoutData.substring(first, last + 1);
      }
      
      if (code === 0 && jsonString) {
        try {
          const metrics = JSON.parse(jsonString);
          console.log("[Benchmark] Sucesso:", metrics);
          resolve(metrics);
        } catch (err) {
          console.error("[Benchmark] Erro ao ler JSON:", stdoutData);
          reject(`Falha ao processar resposta do Python.`);
        }
      } else {
        console.error("[Benchmark] Falha no script:", stderrData);
        // Retornamos um objeto de erro "suave" para o React tratar sem travar
        resolve({ 
          error: `Erro no motor de inferência (código ${code}). Verifique se a pasta 'labels' existe ao lado da pasta 'images'. Detalhe: ${stderrData.trim().slice(-500)}` 
        });
      }
    });

    pythonProcess.on('error', (err) => {
      reject(`Falha ao iniciar Python: ${err.message}`);
    });
  });
});

/**
 * 6. Salvar Anotações (Curadoria Manual YOLO)
 */
ipcMain.handle('save-annotations', async (event, annotationsData) => {
  try {
    let savedCount = 0;
    for (const data of annotationsData) {
      const imagePath = data.path;
      const txtContent = toYoloTxt(data);
      
      // Detecta estrutura yolo padrão (se tiver pasta images grava na labels correspondente)
      const dirName = path.dirname(imagePath);
      const baseName = path.basename(imagePath, path.extname(imagePath));
      
      let saveDir = dirName;
      if (path.basename(dirName).toLowerCase() === 'images') {
        saveDir = path.join(path.dirname(dirName), 'labels');
        if (!fs.existsSync(saveDir)) {
          fs.mkdirSync(saveDir, { recursive: true });
        }
      }
      
      const txtPath = path.join(saveDir, `${baseName}.txt`);
      fs.writeFileSync(txtPath, txtContent);
      savedCount++;
    }
    return { success: true, saved: savedCount };
  } catch (error) {
    console.error("Erro ao salvar anotações:", error);
    return { success: false, error: error.message };
  }
});

/**
 * 7. Exportar Anotações (Para pasta específica escolhida pelo usuário)
 */
ipcMain.handle('export-annotations', async (event, annotationsData) => {
  try {
    const mainWindow = BrowserWindow.getAllWindows()[0];
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Selecione a pasta para exportar as anotações',
      properties: ['openDirectory', 'createDirectory']
    });

    if (canceled || filePaths.length === 0) {
      return { success: false, canceled: true };
    }

    const saveDir = filePaths[0];
    let savedCount = 0;

    for (const data of annotationsData) {
      const imagePath = data.path;
      const txtContent = toYoloTxt(data);
      
      const baseName = path.basename(imagePath, path.extname(imagePath));
      const txtPath = path.join(saveDir, `${baseName}.txt`);
      fs.writeFileSync(txtPath, txtContent);
      savedCount++;
    }
    return { success: true, saved: savedCount, directory: saveDir };
  } catch (error) {
    console.error("Erro ao exportar anotações:", error);
    return { success: false, error: error.message };
  }
});


// --- MOTOR ÚNICO: PYTHON ---
// Carrega arquivos .pt, .onnx nativamente com resize dinâmico
function runPythonInference(modeloPath, imagens) {
  return new Promise((resolve, reject) => {
    const finalModelPath = resolveModelPath(modeloPath);

    const { command, baseArgs } = getEngineCommand();
    const spawnArgs = [...baseArgs, 'detect', finalModelPath, ...imagens];

    const pythonProcess = spawn(command, spawnArgs);

    const stdoutChunks = [];
    const stderrChunks = [];

    pythonProcess.stdout.on('data', (d) => stdoutChunks.push(d));
    pythonProcess.stderr.on('data', (d) => stderrChunks.push(d));

    pythonProcess.on('close', (code) => {
      const stdoutData = Buffer.concat(stdoutChunks).toString('utf8');
      const stderrData = Buffer.concat(stderrChunks).toString('utf8');
      
      if (code === 0) {
        try {
          const startIndex = stdoutData.lastIndexOf('___JSON_START___');
          const endIndex = stdoutData.lastIndexOf('___JSON_END___');
          if (startIndex !== -1 && endIndex !== -1) {
             const jsonStr = stdoutData.substring(startIndex + '___JSON_START___'.length, endIndex).trim();
             resolve(JSON.parse(jsonStr));
          } else {
             reject("Resposta vazia do Python (Nenhum JSON encontrado). Log: " + stdoutData);
          }
        } catch (err) {
          console.error(`Falha ao parsear JSON do Python. Erro: ${err.message}`);
          reject(`Saída inválida do Python. Erro: ${err.message}`);
        }
      } else {
        reject(`Erro no script Python (Código ${code}): ${stderrData}`);
      }
    });

    pythonProcess.on('error', (err) => {
       reject(err.message);
    });
  });
}

// --- APP LIFECYCLE ---

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});