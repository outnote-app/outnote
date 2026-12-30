import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const outDir = path.join(repoRoot, "docs", "screenshots");
const distDir = path.join(repoRoot, "dist");
const port = 4173;
const baseUrl = `http://127.0.0.1:${port}`;

function findExecutablePath() {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  const defaultPath = chromium.executablePath();
  if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;

  const cacheRoot = path.join(os.homedir(), ".cache", "ms-playwright");
  if (!fs.existsSync(cacheRoot)) return undefined;

  const candidates = [];
  for (const entry of fs.readdirSync(cacheRoot).sort().reverse()) {
    if (!entry.startsWith("chromium")) continue;
    const base = path.join(cacheRoot, entry);
    for (const rel of [
      "chrome-linux/chrome",
      "chrome-linux64/chrome",
      "chrome-headless-shell-linux64/chrome-headless-shell",
      "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
    ]) {
      const full = path.join(base, rel);
      if (fs.existsSync(full)) candidates.push(full);
    }
  }
  return candidates[0];
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Wait for preview server to start
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function ensureBuilt() {
  if (fs.existsSync(path.join(distDir, "index.html"))) return;
  throw new Error("dist/index.html not found — run `pnpm build` before `pnpm screenshots`.");
}

async function main() {
  ensureBuilt();
  fs.mkdirSync(outDir, { recursive: true });

  const preview = spawn(
    "pnpm",
    ["preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: repoRoot,
      stdio: "ignore",
      detached: true,
    },
  );

  try {
    await waitForServer(baseUrl);
    const executablePath = findExecutablePath();
    const browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
    });

    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
      });
      const page = await context.newPage();
      await page.goto(baseUrl, { waitUntil: "networkidle" });
      await page.waitForTimeout(500);

      // 1. Default Paper Light 3-pane workspace with sample Markdown notes
      await page.screenshot({ path: path.join(outDir, "hero-light.png") });

      // 2. Dark Graphite theme (close Appearance popover so full 3-pane canvas shines)
      await page.getByLabel("Appearance").click();
      await page.waitForTimeout(150);
      await page.getByRole("button", { name: "Graphite" }).click();
      await page.waitForTimeout(150);
      await page.mouse.click(460, 200);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, "hero-dark.png") });

      // 3. Paper Light with Bear x Things 3 Todoist Tasks mode
      await page.getByLabel("Appearance").click();
      await page.waitForTimeout(150);
      await page.getByRole("button", { name: "Paper" }).click();
      await page.waitForTimeout(150);
      await page.mouse.click(460, 200);
      await page.waitForTimeout(200);
      await page.getByLabel("Toggle Tasks").click();
      await page.waitForTimeout(280);
      await page.screenshot({ path: path.join(outDir, "tasks-light.png") });

      // 4. Return to Notes view & open Ctrl+K Command Palette cross-workspace search
      await page.getByLabel("Toggle Tasks").click();
      await page.waitForTimeout(200);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.waitForTimeout(150);
      await page.keyboard.type("runbook");
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(outDir, "command-palette.png") });

      console.log(`Captured 4 Retina screenshots in ${path.relative(repoRoot, outDir)}/`);
    } finally {
      await browser.close();
    }
  } finally {
    try {
      if (preview.pid) process.kill(-preview.pid, "SIGTERM");
    } catch {
      preview.kill("SIGTERM");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
