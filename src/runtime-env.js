import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const ENV_PATH_VAR = "SOCKET_IO_MONITOR_ENV";
const moduleDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(moduleDir, "..");

export function loadRuntimeEnv() {
  const explicitPath = cleanPath(process.env[ENV_PATH_VAR]);
  const candidates = buildEnvCandidates(explicitPath);

  if (explicitPath && !existsSync(candidates[0].path)) {
    throw new Error(`${ENV_PATH_VAR} points to a missing file: ${candidates[0].path}`);
  }

  const selected = candidates.find((candidate) => existsSync(candidate.path));
  if (selected) {
    dotenv.config({ path: selected.path });
  }

  return {
    loadedPath: selected?.path || "",
    candidates: candidates.map((candidate) => candidate.path),
    packaged: isPackaged()
  };
}

export function isPackaged() {
  return Boolean(process.pkg);
}

function buildEnvCandidates(explicitPath) {
  const candidates = [];

  if (explicitPath) {
    candidates.push({
      source: ENV_PATH_VAR,
      path: resolveMaybeRelative(explicitPath, process.cwd())
    });
  }

  if (isPackaged()) {
    candidates.push({
      source: "exe",
      path: resolve(dirname(process.execPath), ".env")
    });
  }

  candidates.push(
    {
      source: "cwd",
      path: resolve(process.cwd(), ".env")
    },
    {
      source: "project",
      path: resolve(projectRoot, ".env")
    }
  );

  return dedupeCandidates(candidates);
}

function resolveMaybeRelative(value, baseDir) {
  return isAbsolute(value) ? value : resolve(baseDir, value);
}

function cleanPath(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function dedupeCandidates(candidates) {
  const seen = new Set();
  return candidates.filter((candidate) => {
    const key = candidate.path.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
