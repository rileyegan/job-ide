const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("fs");
const path = require("path");
const { parseMatchAnalysis } = require("./matchAnalysis.cjs");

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

const OLLAMA_CHAT_TIMEOUT_MS = 60000;

function failChat(error) {
  return { ok: false, error };
}

function fieldOrUnchecked(value) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.toLowerCase() === "unknown") return "unchecked";
  return trimmed;
}

function payOrUnchecked(compMin, compText) {
  const note = typeof compText === "string" ? compText.trim() : "";
  const hasMin = typeof compMin === "number" && Number.isFinite(compMin);
  if (!hasMin && !note) return "unchecked";
  if (hasMin && note) return `${compMin} (${note})`;
  if (hasMin) return String(compMin);
  return note;
}

function buildAnalyzeUserMessage(input) {
  const resumeText = typeof input.resumeText === "string" ? input.resumeText.trim() : "";
  const postingText = typeof input.postingText === "string" ? input.postingText.trim() : "";
  return [
    "Analyze this resume against this job posting.",
    "",
    `Resume version: ${fieldOrUnchecked(input.resumeVersion)}`,
    "Resume:",
    resumeText || "(empty)",
    "",
    "Posting:",
    postingText || "(empty)",
    "",
    "Role fields:",
    `title: ${fieldOrUnchecked(input.title)}`,
    `company: ${fieldOrUnchecked(input.company)}`,
    `location: ${fieldOrUnchecked(input.location)}`,
    `remote: ${fieldOrUnchecked(input.remote)}`,
    `department: ${fieldOrUnchecked(input.department)}`,
    `pay: ${payOrUnchecked(input.compMin, input.compText)}`,
    `visa: ${fieldOrUnchecked(input.visa)}`,
  ].join("\n");
}

function readMatchPrompt() {
  return fs.readFileSync(path.join(__dirname, "../prompts/job-match.md"), "utf8");
}

function assistantContent(payload) {
  if (!payload || typeof payload !== "object" || !payload.message || typeof payload.message !== "object") {
    return null;
  }
  if (typeof payload.message.content !== "string") return null;
  return {
    model: typeof payload.model === "string" && payload.model ? payload.model : null,
    content: payload.message.content,
  };
}

async function chatOllama(messages, timeoutMs = OLLAMA_CHAT_TIMEOUT_MS) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return failChat("Ollama chat needs at least one message.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${OLLAMA_ORIGIN}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_DEFAULT_MODEL,
        messages,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return failChat(`Ollama returned ${response.status} at ${OLLAMA_ORIGIN}.`);
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      return failChat("Ollama returned a chat response this app could not read.");
    }
    const parsed = assistantContent(payload);
    if (!parsed) {
      return failChat("Ollama chat reply had no assistant message.");
    }
    return {
      ok: true,
      model: parsed.model ?? OLLAMA_DEFAULT_MODEL,
      content: parsed.content,
    };
  } catch (error) {
    const aborted =
      controller.signal.aborted || (error && typeof error === "object" && error.name === "AbortError");
    if (aborted) return failChat(`Ollama chat timed out after ${timeoutMs}ms.`);
    return failChat("Ollama is not reachable at 127.0.0.1:11434.");
  } finally {
    clearTimeout(timer);
  }
}

function matchAnalysisContextFromInput(input) {
  return {
    resumeText: typeof input.resumeText === "string" ? input.resumeText : "",
    postingText: typeof input.postingText === "string" ? input.postingText : "",
    payUnchecked: payOrUnchecked(input.compMin, input.compText) === "unchecked",
    visaUnchecked: fieldOrUnchecked(input.visa) === "unchecked",
  };
}

function buildRepairUserMessage(previousReply) {
  return [
    "The previous reply was not valid match JSON.",
    "Return only one JSON object in the required shape.",
    "Do not invent pay or visa when those fields were unchecked.",
    "Do not add markdown fences, a preamble, or a score outside that object.",
    "",
    "Previous reply:",
    (typeof previousReply === "string" ? previousReply.trim() : "") || "(empty)",
  ].join("\n");
}

function parsedAnalyzeSuccess(chat, context) {
  const parsed = parseMatchAnalysis(chat.content, context);
  if (!parsed.ok) return failChat(parsed.error);
  return {
    ok: true,
    model: chat.model,
    content: chat.content,
    analysis: parsed.analysis,
  };
}

async function analyzeMatchOnHost(input) {
  const payload = input && typeof input === "object" ? input : {};
  let systemPrompt = "";
  try {
    systemPrompt = readMatchPrompt();
  } catch {
    return failChat("The match prompt could not be read.");
  }
  if (!systemPrompt.trim()) {
    return failChat("The match prompt could not be read.");
  }
  const context = matchAnalysisContextFromInput(payload);
  const first = await chatOllama([
    { role: "system", content: systemPrompt },
    { role: "user", content: buildAnalyzeUserMessage(payload) },
  ]);
  if (!first.ok) return first;
  const parsedFirst = parsedAnalyzeSuccess(first, context);
  if (parsedFirst.ok) return parsedFirst;

  const repair = await chatOllama([
    { role: "system", content: systemPrompt },
    { role: "user", content: buildRepairUserMessage(first.content) },
  ]);
  if (!repair.ok) return repair;
  return parsedAnalyzeSuccess(repair, context);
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
  ipcMain.handle("ollama:analyze", (_event, input) => analyzeMatchOnHost(input));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
