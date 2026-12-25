import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

// START: the page to test ("/next" for a version not served yet).
const START = process.env.START || "/";

async function open(page: Page) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" || /Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  await page.goto(START);
  await expect(page.locator("#solve")).toBeVisible();
  await expect(page.locator("#preset option").first()).toBeAttached();
  return problems;
}

// Sets the page's spot: the board, and a stop after a number of iterations or seconds.
async function setSpot(page: Page, board: string, stop: "iterations" | "seconds", amount: number, preset = "") {
  await page.evaluate(([board, stop, amount, preset]) => {
    const s = JSON.parse(localStorage.getItem("solver-setup") || "null");
    if (!s) throw new Error("no setup yet");
    if (preset) {
      const all = (window as any).presetsForTest;
      const p = all.find((x: any) => x.id === preset);
      Object.assign(s, { pot: p.pot / 100, stack: p.stack / 100, ranges: p.ranges, names: [p.oop_name, p.ip_name], preset });
    }
    Object.assign(s, { board: String(board).match(/../g), stop, [String(stop)]: amount });
    localStorage.setItem("solver-setup", JSON.stringify(s));
  }, [board, stop, amount, preset] as const);
  await page.reload();
}

async function ready(page: Page, board: string, stop: "iterations" | "seconds", amount: number, preset = "") {
  const problems = await open(page);
  await page.evaluate(async () => { (window as any).presetsForTest = (await (await fetch("/api/presets")).json()).presets; });
  if (!(await page.evaluate(() => !!localStorage.getItem("solver-setup")))) await page.locator("#random").click();
  await setSpot(page, board, stop, amount, preset);
  problems.length = 0; // that reload cancels downloads, which Safari reports; the first smoke test covers the first load
  return problems;
}

async function solve(page: Page) {
  await page.locator("#solve").click();
  await expect(page.locator("#solved")).toBeVisible();
  await expect(page.locator("#live")).toBeHidden();
  await expect(page.locator("#error")).toBeHidden();
}

// The root's numbers for the solve on screen, from the app's own export.
async function exported(page: Page) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#json").click()]);
  return { name: file.suggestedFilename(), data: JSON.parse(readFileSync((await file.path())!, "utf8")) };
}

test("smoke: the page is isolated, strict and compressed", async ({ page, request }) => {
  const problems = await open(page);
  const r = await request.get(START);
  expect(r.headers()["content-security-policy"]).not.toContain("unsafe-inline");
  expect(r.headers()["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(r.headers()["set-cookie"]).toBeUndefined();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  const wasm = await page.evaluate(async () => {
    const r = await fetch(new URL("engine/solve.wasm", document.baseURI));
    return { type: r.headers.get("content-type"), encoding: r.headers.get("content-encoding"), cache: r.headers.get("cache-control"), magic: [...new Uint8Array(await r.arrayBuffer()).slice(0, 4)] };
  });
  expect(wasm).toMatchObject({ type: "application/wasm", magic: [0, 0x61, 0x73, 0x6d] });
  expect(wasm.encoding).toMatch(/^(br|gzip)$/);
  expect(wasm.cache).toContain("immutable");
  await page.waitForFunction(() => document.documentElement.dataset.solver === "ready");
  expect(problems).toEqual([]);
});

test("smoke: a river solves to the engine's known answer, exports and survives a reload", async ({ page }) => {
  const problems = await ready(page, "AsKd7c2c9d", "iterations", 200, "6max-250-BTN-srp");
  await solve(page);
  const { name, data } = await exported(page);
  expect(name).toBe("AsKd7c2c9d.json");
  // Native Riffle's answer for this spot: check 78.35%.
  const root = data.nodes[0];
  let checks = 0, all = 0;
  for (const [hand, mix] of Object.entries<number[]>(root.strategy)) { checks += mix[0] * root.reach[hand]; all += root.reach[hand]; }
  expect(checks / all).toBeGreaterThan(0.76);
  expect(checks / all).toBeLessThan(0.81);
  const [csv] = await Promise.all([page.waitForEvent("download"), page.locator("#csv").click()]);
  expect(readFileSync((await csv.path())!, "utf8")).toMatch(/^hand,class,weight,equity,/);
  await page.waitForTimeout(1500); // stored in the background
  await page.reload();
  await page.locator("#recent").selectOption({ index: 1 });
  await expect(page.locator("#solved")).toBeVisible();
  await expect(page.locator("#error")).toBeHidden();
  expect(problems).toEqual([]);
});

test("a turn: walk the tree, accuracy, filters, and it is kept", async ({ page }) => {
  const problems = await ready(page, "AsKd7c2c", "seconds", 2, "6max-250-BTN-4bp");
  await solve(page);
  await page.locator("#actions > *").first().click();
  await expect(page.locator("#line")).toContainText(/check/i);
  await expect(page.locator("#facts")).toContainText(/expl [0-9.]+% pot/);
  await page.keyboard.press("b");
  await expect(page.locator("#inspect")).toContainText(/two pair|top pair/i);
  await page.waitForTimeout(4000);
  await page.reload();
  await page.locator("#recent").selectOption({ index: 1 });
  await expect(page.locator("#solved")).toBeVisible();
  expect(problems).toEqual([]);
});

test("a wide three-bet flop is priced, a decision can be locked", async ({ page }) => {
  const problems = await ready(page, "AsKd7c", "seconds", 6, "6max-250-BTN-3bp");
  await solve(page);
  await page.keyboard.press("l");
  await expect(page.locator("#lock")).toBeVisible();
  await page.getByRole("button", { name: /whole range/i }).click();
  await page.getByRole("button", { name: /re-solve/i }).click();
  await expect(page.locator("#live")).toBeVisible();
  await expect(page.locator("#live")).toBeHidden({ timeout: 90_000 });
  await expect(page.locator("#error")).toBeHidden();
  await expect(page.locator("#lock")).toContainText(/unlock/i);
  expect(problems).toEqual([]);
});

test("a single-raised flop, then a turn card dealt on it", async ({ page }) => {
  const problems = await ready(page, "AsKd7c", "seconds", 4, "6max-250-BTN-srp");
  await solve(page);
  const actions = page.locator("#actions > *");
  await actions.first().click();
  await expect(page.locator("#line")).toContainText(/check/i);
  await actions.first().click();
  await expect(page.locator("#deal-dialog")).toBeVisible();
  await page.locator("#deal-deck button:not([disabled])").nth(20).click();
  await expect(page.locator("#live")).toBeVisible();
  await expect(page.locator("#live")).toBeHidden({ timeout: 90_000 });
  await expect(page.locator("#error")).toBeHidden();
  expect((await exported(page)).data.street).toBe("turn");
  expect(problems).toEqual([]);
});

test("a runout report fills in while the page stays usable, and stops", async ({ page }) => {
  const problems = await ready(page, "AsKd7c2c", "seconds", 1, "6max-250-BTN-4bp");
  await solve(page);
  await page.locator("#actions > *").first().click();
  await page.keyboard.press("u");
  const seconds = page.locator("#inspect input[type=number]");
  await seconds.fill("2");
  await seconds.press("Tab");
  await page.getByRole("button", { name: /after check/i }).click();
  await expect(page.locator("#inspect")).toContainText(/[2-9] \/ \d+ cards solved/);
  await page.keyboard.press("b"); // another panel, with a filter worked out by the same Python
  await page.locator("#inspect").getByText(/top pair|two pair/i).first().click();
  await expect(page.locator("#filter-note button")).toBeVisible();
  await page.keyboard.press("u");
  await page.locator("#inspect").getByRole("button", { name: "Stop" }).click({ force: true }); // redrawn as cards come in
  await expect(page.locator("#inspect").getByRole("button", { name: "Continue" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a solve can be stopped, and the next one runs", async ({ page }) => {
  await ready(page, "AsKd7c", "seconds", 60, "6max-250-BTN-srp");
  await page.locator("#solve").click();
  await expect(page.locator("#live-count")).toContainText(/\d/);
  const t = Date.now();
  await page.locator("#stop-solve").click();
  await expect(page.locator("#error")).toHaveText("Stopped.");
  expect(Date.now() - t).toBeLessThan(5000);
  await setSpot(page, "AsKd7c2c9d", "iterations", 50);
  await solve(page);
});

test("two visitors see nothing of each other", async ({ browser, page }) => {
  await ready(page, "AsKd7c2c9d", "iterations", 20, "6max-250-BTN-srp");
  const calls: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" || r.url().includes("/api/")) calls.push(r.url()); });
  await solve(page);
  expect(calls).toEqual([]); // nothing left the browser
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem("solver-recent")!)[0].id);
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto(new URL(START, page.url()).href);
  await other.waitForFunction(() => document.documentElement.dataset.solver === "ready");
  expect(await other.locator("#recent option").count()).toBe(1);
  expect(await other.evaluate(async (id) => (await (await fetch("/api/solve?id=" + id)).json()).error, id)).toBe("Unknown solve");
  await context.close();
});

test("works offline after a first solve", async ({ page, context }) => {
  test.skip(START !== "/", "only the version being served is kept for offline use");
  await ready(page, "AsKd7c2c9d", "iterations", 50, "6max-250-BTN-srp");
  await solve(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.reload(); // what the first load fetched before the service worker ran is now kept
  await page.waitForFunction(() => document.documentElement.dataset.solver === "ready");
  await context.setOffline(true);
  await page.reload();
  await setSpot(page, "AsKd7c2c8d", "iterations", 50);
  await solve(page);
  await context.setOffline(false);
});
