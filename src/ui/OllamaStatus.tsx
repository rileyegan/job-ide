import { ollamaSetupCopy, type OllamaHealth } from "../host/ollamaHealth";

export function OllamaStatus({ health }: { health: OllamaHealth | null }) {
  if (!health) {
    return (
      <p className="ollama-status" role="status">
        Checking Ollama at 127.0.0.1:11434…
      </p>
    );
  }

  const setup = ollamaSetupCopy(health);
  if (setup) {
    return (
      <p className="ollama-status down" role="status">
        {setup}
      </p>
    );
  }

  return (
    <p className="ollama-status ready" role="status">
      Ollama is running at 127.0.0.1:11434 with qwen2.5:7b.
    </p>
  );
}
