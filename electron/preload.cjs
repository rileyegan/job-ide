const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("jobIdeHost", {
  kind: "electron",
  load: () => ipcRenderer.invoke("ledger:load"),
  save: (snapshot) => ipcRenderer.invoke("ledger:save", snapshot),
  path: () => ipcRenderer.invoke("ledger:path"),
  ollamaHealth: () => ipcRenderer.invoke("ollama:health"),
  ollamaAnalyze: (input) => ipcRenderer.invoke("ollama:analyze", input),
  resumeRead: (path) => ipcRenderer.invoke("resume:read", path),
  decisionsExport: (jsonl) => ipcRenderer.invoke("decisions:export", jsonl),
});
