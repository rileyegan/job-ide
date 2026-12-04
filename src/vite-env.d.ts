/// <reference types="vite/client" />

declare global {
  interface Window {
    jobIdeHost?: import("./host/persistence").JobIdeHost;
  }
}

export {};
