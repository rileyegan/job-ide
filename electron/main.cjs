const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("fs");
const path = require("path");

function ledgerFile() {
  return path.join(app.getPath("userData"), "ledger.json");
}

function readLedger() {
  const file = ledgerFile();
  if (!fs.existsSync(file)) return { snapshot: null, error: null };
  try {
    return { snapshot: JSON.parse(fs.readFileSync(file, "utf8")), error: null };
  } catch {
    return {
      snapshot: null,
      error: "The ledger file on this Mac could not be read. Job IDE did not change it.",
    };
  }
}

function writeLedger(snapshot) {
  const file = ledgerFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(snapshot));
  fs.renameSync(temporary, file);
}

const OLLAMA_ORIGIN = "http://127.0.0.1:11434";
const OLLAMA_DEFAULT_MODEL = "qwen2.5:7b";
const OLLAMA_HEALTH_TIMEOUT_MS = 2000;

function downHealth(error) {
  return { reachable: false, modelPresent: false, models: [], error };
}

function modelNames(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.models)) return [];
  const names = [];
  for (const item of payload.models) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name : typeof item.model === "string" ? item.model : "";
    if (name) names.push(name);
  }
  return names;
}

async function checkOllamaHealth() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OLLAMA_HEALTH_TIMEOUT_MS);
  try {
    const response = await fetch(`${OLLAMA_ORIGIN}/api/tags`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!response.ok) {
      return downHealth(`Ollama returned ${response.status} at ${OLLAMA_ORIGIN}.`);
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      return downHealth("Ollama returned a response this app could not read.");
    }
    const models = modelNames(payload);
    const modelPresent = models.some(
      (name) => name === OLLAMA_DEFAULT_MODEL || name.startsWith(`${OLLAMA_DEFAULT_MODEL}-`),
    );
    return { reachable: true, modelPresent, models, error: null };
  } catch {
    return downHealth("Ollama is not reachable at 127.0.0.1:11434.");
  } finally {
    clearTimeout(timer);
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: "Job IDE",
    backgroundColor: "#12110e",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  const devServer = process.env.JOB_IDE_DEV_SERVER;
  if (devServer) window.loadURL(devServer);
  else window.loadFile(path.join(__dirname, "../dist/index.html"));
}

app.whenReady().then(() => {
  ipcMain.handle("ledger:load", () => readLedger());
  ipcMain.handle("ledger:save", (_event, snapshot) => {
    writeLedger(snapshot);
  });
  ipcMain.handle("ledger:path", () => ledgerFile());
  ipcMain.handle("ollama:health", () => checkOllamaHealth());
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
