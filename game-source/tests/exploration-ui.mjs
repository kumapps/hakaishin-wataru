import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Supply puzzle progress through the real game module, without a production test hook.
  await page.route(/\/src\/main\.ts(?:\?|$)/, async route => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      body: (await response.text()) + `
        window.startPickupFixture = () => {
          journey(state).acquired = journey(state).acquired.filter(key => key !== "entrance");
          journey(state).practiceSeen = journey(state).practiceSeen.filter(key => key !== "entrance");
          const stone = objects.find(object => object.id === "entrance-stone");
          state.position = { x: stone.x, y: stone.y };
          investigate("entrance-stone");
        };
        window.startBattleFixture = () => testBattle(1);
        window.openPuzzleFixture = (many) => {
          journey(state).rocksCleared = false;
          journey(state).spells = many ? tutorialData.spells.map(spell => spell.id) : ["gunpowder"];
          seal(state, "s", "水");
          puzzlePrompt(MAGIC_PUZZLES[0]);
        };
      `,
    });
  });
  const capture = async name => {
    const directory = process.env.EXPLORATION_SCREENSHOTS;
    if (!directory) return;
    await mkdir(directory, { recursive: true });
    await page.locator("#app").screenshot({ path: `${directory}/${name}.png` });
  };
  await page.goto("http://localhost:5173");
  await page.locator("#test-wind").click();
  await page.waitForFunction(() => window.__explorationDemo.snapshot().mode === "explore");

  const scene = page.locator("#scene");
  const sceneHeight = () => scene.evaluate(e => e.getBoundingClientRect().height);
  const controls = page.locator("#controls");
  assert.match(await controls.evaluate(e => getComputedStyle(e).backgroundImage), /paper\.webp/);
  await page.locator("#message").waitFor({ state: "hidden" });
  const explorationHeight = await sceneHeight();
  await capture("exploration");
  const pad = page.locator("#pad");
  const rect = await pad.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .75, rect.y + rect.height / 2);
  await page.waitForFunction(() => window.__explorationDemo.snapshot().walking);
  await page.mouse.up();
  await page.waitForFunction(() => !window.__explorationDemo.snapshot().walking);

  const panel = page.locator("#panel");
  await page.locator("#menu-open").tap();
  assert.equal(await sceneHeight(), explorationHeight);
  assert.equal(await panel.locator("#panel-actions button").count(), 8);
  assert.ok(await panel.getByText("封印を解く").isDisabled());
  const exit = panel.getByText("探索に戻る");
  const [first, last, previous] = await Promise.all([
    panel.getByText("漢字図鑑").boundingBox(), exit.boundingBox(), panel.getByText("設定").boundingBox(),
  ]);
  assert.ok(Math.abs(first.height - last.height) < 1 && last.x > previous.x && Math.abs(last.y - previous.y) < 1);
  await capture("book-menu");
  await panel.getByText("設定").tap();
  assert.equal(await panel.evaluate(e => e.classList.contains("book-menu")), false);
  await panel.getByText("漢字の書に戻る").tap();
  await exit.tap();
  assert.ok(await controls.isVisible());

  for (const many of [false, true]) {
    await page.evaluate(many => window.openPuzzleFixture(many), many);
    const dialogue = page.locator("#message");
    await dialogue.getByRole("button", { name: "まほう", exact: true }).tap();
    assert.equal(await sceneHeight(), explorationHeight);
    const list = panel.locator("#panel-body");
    const back = panel.getByRole("button", { name: "戻る", exact: true });
    assert.ok(await list.locator(".spell-card:enabled").count() > 0);
    assert.ok(await list.locator(".spell-card:disabled").count() > 0);
    const unavailable = list.locator(".spell-card:disabled .spell-name").first();
    const name = await unavailable.textContent();
    await unavailable.evaluate(e => { e.textContent = "とても長い魔法の名前".repeat(8); });
    assert.ok(await list.evaluate(e => e.scrollWidth <= e.clientWidth));
    await unavailable.evaluate((e, name) => { e.textContent = name; }, name);
    const before = await back.boundingBox();
    if (many) {
      assert.ok(await list.evaluate(e => e.scrollHeight > e.clientHeight));
      await list.evaluate(e => { e.scrollTop = e.scrollHeight; });
      assert.deepEqual(await back.boundingBox(), before);
      await list.evaluate(e => { e.scrollTop = 0; });
      await capture("exploration-spells");
    }
    const bounds = await panel.boundingBox();
    assert.ok(before.y + before.height <= bounds.y + bounds.height);
    if (many) {
      await list.locator(".spell-card:enabled").first().tap();
      assert.ok(await page.locator("#quiz-panel.trace-lesson").isVisible());
      await page.locator("#quiz-panel").getByRole("button", { name: "まほうを選び直す", exact: true }).tap();
    }
    await back.tap();
    await dialogue.getByRole("button", { name: "閉じる" }).tap();
    assert.ok(await controls.isVisible());
  }
  await page.evaluate(() => window.startBattleFixture());
  await page.waitForFunction(() => window.__explorationDemo.snapshot().battle?.phase === "fight");
  assert.ok(await controls.isHidden());
  const battleHeight = await sceneHeight();
  await page.waitForFunction(() => window.__explorationDemo.snapshot().battle?.selected === "w");
  await page.getByRole("button", { name: "たたかう", exact: true }).tap();
  assert.ok(await page.locator("#quiz-panel").isVisible());
  assert.equal(await sceneHeight(), battleHeight);
  await page.locator("#battle-debug-open").tap();
  assert.equal(await sceneHeight(), battleHeight);
  await page.getByText("検証：戦闘を終了", { exact: true }).tap();
  assert.equal(await sceneHeight(), battleHeight);
  await page.locator("#result-return").tap();
  assert.ok(await controls.isVisible());
  assert.equal(await sceneHeight(), explorationHeight);
  await page.locator("#message").waitFor({ state: "hidden" });
  await page.evaluate(() => window.startPickupFixture());
  const message = page.locator("#message");
  assert.ok(await message.locator("#message-item").isVisible());
  assert.match(await message.evaluate(e => getComputedStyle(e).backgroundImage), /paper\.webp/);
  assert.equal(await sceneHeight(), explorationHeight);
  await capture("pickup-message");
  await page.locator("#pickup-float").waitFor({ state: "hidden" });
  await message.tap();
  await message.getByRole("button", { name: "書いてみる" }).tap();
  assert.ok(await page.locator("#battle-ui.kanji-trial .ink-cell").isVisible());
  assert.equal(await sceneHeight(), explorationHeight);
  await capture("kanji-trial");
  await page.getByRole("button", { name: "スキップ", exact: true }).tap();
  assert.equal(await page.locator("#battle-ui").evaluate(e => e.classList.contains("kanji-trial")), false);
  assert.equal(await sceneHeight(), explorationHeight);
  assert.deepEqual(errors, []);
  console.log("PASS exploration stick, book and settings return, puzzle spell availability, long names, scrolling and return");
} finally {
  await browser.close();
}
