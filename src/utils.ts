import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * Lightweight cross-platform executable lookup on PATH (avoids shelling out to `which`).
 */
export function whichSync(bin: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const pathVar = env.PATH || env.Path || "";
  const dirs = pathVar.split(delimiter).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
      : [""];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, `${bin}${ext}`);
      if (existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}
