# Aycromo - Laboratório de Análise Cromossômica 🧬

Bem-vindo ao repositório oficial do Aycromo, um aplicativo desktop focado na detecção e curadoria de cromossomos através de modelos avançados de Inteligência Artificial (YOLO/PyTorch).

## 📥 Download da Última Versão

Os instaladores são gerados automaticamente pelo GitHub Actions a cada atualização da branch `main` e publicados na release [**latest**](https://github.com/jorgelucasalima/aycromo-electron-front/releases/tag/latest). O motor de inferência (Python, PyTorch, Ultralytics e ONNX Runtime) já vem embutido: não é preciso instalar Python nem usar linha de comando.

| Plataforma | Arquivo | Como instalar |
| --- | --- | --- |
| **Windows 10/11 (64 bits)** | `aycromo-setup-*.exe` | Execute o instalador. Também há a versão portátil `aycromo-win32-x64-*.zip`: extraia e abra `aycromo.exe`. |
| **Linux (Debian/Ubuntu, 64 bits)** | `aycromo_*_amd64.deb` | `sudo apt install ./aycromo_*_amd64.deb` e abra o Aycromo pelo menu de aplicativos. |
| **macOS (Apple Silicon)** | `aycromo-*-arm64.dmg` | Abra o `.dmg` e arraste o Aycromo para Aplicativos. |

> ⚠️ **macOS:** o app não é assinado com certificado da Apple. Na primeira vez, clique com o botão direito no Aycromo em Aplicativos e escolha **Abrir** (ou vá em *Ajustes do Sistema > Privacidade e Segurança > Abrir Mesmo Assim*).
>
> ⚠️ **Windows:** o SmartScreen pode avisar que o editor é desconhecido. Clique em **Mais informações > Executar assim mesmo**.

A inferência roda na CPU, localmente; nenhuma imagem sai do computador.

---

## 🛠️ Para Desenvolvedores

Se você deseja rodar o projeto localmente:

1. **Clone o repositório:**
   ```bash
   git clone https://github.com/jorgelucasalima/aycromo-electron-front.git
   cd aycromo-electron-front
   ```

2. **Instale as dependências:**
   ```bash
   npm install
   ```

3. **Inicie o ambiente de desenvolvimento:**
   ```bash
   npm start
   ```

Em desenvolvimento, o app chama `src/scripts/aycromo_engine.py` com o Python do sistema (ou o indicado na variável `AYCROMO_PYTHON`), que precisa ter as dependências de `src/scripts/requirements-engine.txt` e o PyTorch instalados.

### 📦 Compilação Local
Os instaladores só podem ser gerados para o sistema em que você está, porque o motor Python é compilado pelo PyInstaller na própria máquina:
```bash
pip install torch torchvision
pip install -r src/scripts/requirements-engine.txt
npm run build:python   # gera src/scripts/bin/aycromo_engine/

npm run make       # .exe/.zip no Windows, .deb no Linux, .dmg/.zip no macOS
```
