import { expect, test } from "@playwright/test";

// Covers the supervisor demo path end to end: sample -> save -> run ->
// playback. Needs the Go API on :8080 and the web app on :3000
// (see playwright.config.ts); run `make run` first.
test("demo path: load sample, save, run, and replay events", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Load sample" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Load sample" }).click();
  await page.getByRole("button", { name: "Replace grid" }).click();

  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "saved on this device" }),
  ).toContainText("saved on this device", { timeout: 30_000 });

  await page
    .getByRole("group", { name: "Simulation mode" })
    .getByRole("button", { name: "Run" })
    .click();
  const playback = page.getByRole("region", { name: "Simulation playback" });
  await expect(playback).toBeVisible({ timeout: 60_000 });
  // Real simulator streams start at day 0 with no events yet; step into day 1
  // so the events dialog has played events to show. (The pre-overhaul demo
  // fallback emitted an order at time 0, which a real run does not.)
  await playback.getByRole("button", { name: "Next day" }).click();
  await playback.getByRole("button", { name: /View events/ }).click();
  const eventsDialog = page.getByRole("dialog", { name: "Replayed events" });
  await expect(eventsDialog).toBeVisible();
  const events = eventsDialog.getByLabel("Replayed simulation events");
  await expect(events).toContainText("Stock out");
  await eventsDialog.getByRole("button", { name: "Close replayed events" }).click();
  await expect(eventsDialog).toBeHidden();

  const eventCounter = playback.getByText(/\d+\/\d+ events/);
  await expect(eventCounter).toContainText(/\d+\/\d+ events/);
  const eventsBeforePlay =
    ((await eventCounter.first().textContent()) ?? "").trim();

  await playback.getByRole("button", { name: "Play replay" }).click();
  await expect
    .poll(
      async () => ((await eventCounter.first().textContent()) ?? "").trim(),
      { timeout: 5_000 },
    )
    .not.toBe(eventsBeforePlay);

  // Leaving Run mode clears playback visuals from the grid.
  await page
    .getByRole("group", { name: "Simulation mode" })
    .getByRole("button", { name: "Edit" })
    .click();
  await expect(page.getByLabel(/Workpiece/)).toBeHidden();

  // Dragging a picked-up block onto the trash deletes it (undoable).
  await expect(page.getByText("3 placed")).toBeVisible();
  const block = page.locator("[data-simulation-block]").first();
  const box = await block.boundingBox();
  if (!box) {
    throw new Error("expected a draggable block on the grid");
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 80, { steps: 5 });
  await expect(page.getByText("Drop here to delete")).toBeVisible();
  const trash = page.getByText(/Drop here to delete|Release to delete/);
  const trashBox = await trash.boundingBox();
  if (!trashBox) {
    throw new Error("expected the trash drop-zone while dragging");
  }
  await page.mouse.move(
    trashBox.x + trashBox.width / 2,
    trashBox.y + trashBox.height / 2,
    { steps: 5 },
  );
  await expect(page.getByText("Release to delete")).toBeVisible();
  await page.mouse.up();
  await expect(page.getByText("2 placed")).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Deleted" }),
  ).toContainText("Press Ctrl+Z to undo");

  await page.keyboard.press("Control+z");
  await expect(page.getByText("3 placed")).toBeVisible();

  // Full screen grid keeps build controls floating and exits cleanly.
  await page.getByRole("button", { name: "Enter full screen grid" }).click();
  await expect(
    page.locator('[data-simulation-grid][data-fullscreen="true"]'),
  ).toBeVisible();
  const fsInspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(fsInspector).toBeVisible();
  const fsInspectorBox = await fsInspector.boundingBox();
  expect(fsInspectorBox?.width).toBeGreaterThan(300);
  expect(fsInspectorBox?.height).toBeGreaterThan(500);
  await expect(
    page.getByRole("button", { name: "Load sample" }),
  ).toBeVisible();
  await expect(
    page.getByRole("complementary", { name: "Inspector" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Exit full screen grid" }).click();
  await expect(
    page.locator('[data-simulation-grid][data-fullscreen="false"]'),
  ).toBeVisible();

  // Full screen Run keeps grid, inspector, and playback controls.
  await page
    .getByRole("group", { name: "Simulation mode" })
    .getByRole("button", { name: "Run" })
    .click();
  await expect(
    page.getByRole("region", { name: "Simulation playback" }),
  ).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Enter full screen grid" }).click();
  await expect(
    page.locator('[data-simulation-grid][data-fullscreen="true"]'),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Simulation playback" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Exit full screen grid" }).click();
});

// Overhaul golden path (U11): schedule -> simulator run -> day seek ->
// stacks -> results -> keyboard playback. Same server assumptions as
// playwright.config.ts. The horizons stay tiny so the run is quick, and
// every assertion is deterministic (no timing thresholds beyond polling
// for the day counter to advance while playing).
test("overhaul path: schedule, run, seek, stacks, results, keyboard", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Load sample" }).click();
  await page.getByRole("button", { name: "Replace grid" }).click();

  // Schedule surface: short horizon plus one seeded order. Blank numeric
  // fields would use backend defaults; setting horizon 5 keeps the run fast.
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await page.getByLabel("Horizon days").fill("5");
  await page.getByRole("button", { name: "Add order" }).click();
  await page.getByLabel("Order 1 item").fill("finished-widget");
  await page.getByLabel("Order 1 quantity").fill("2");
  await page.getByLabel("Order 1 due day").fill("4");
  await expect(page.getByLabel("Horizon days")).toHaveValue("5");
  // AE5: the budget meter appears once the estimate endpoint answers.
  await expect(
    page.getByRole("meter", { name: "Estimated run output budget" }),
  ).toBeVisible({ timeout: 15_000 });

  await page
    .getByRole("group", { name: "Simulation mode" })
    .getByRole("button", { name: "Run" })
    .click();
  const playback = page.getByRole("region", { name: "Simulation playback" });
  await expect(playback).toBeVisible({ timeout: 60_000 });

  // Provenance: real simulator output never carries the demo badge, and
  // the results strip reports backend-computed KPIs from run_summary.
  await expect(playback.getByText("Demo/sample events")).toHaveCount(0);
  const overview = page.getByRole("region", { name: "Run results overview" });
  await expect(overview).toBeVisible();
  await expect(overview).toContainText("0 done · 0 late");
  await expect(overview).toContainText("backend-computed");

  // Day seek: the label moves and the grid carries that day's stock-out
  // badge (AE3). Day 1's stream has stock-outs at the assembler input.
  const dayLabel = playback.getByText(/^Day \d+ \/ \d+$/).first();
  await expect(dayLabel).toBeVisible();
  const dayBefore = ((await dayLabel.textContent()) ?? "").trim();
  await playback.getByRole("button", { name: "Next day" }).click();
  await expect
    .poll(async () => ((await dayLabel.textContent()) ?? "").trim())
    .not.toBe(dayBefore);
  await expect(
    page.locator('[data-simulation-block][data-block-id="assembler"]'),
  ).toHaveAttribute("aria-label", /stock-outs/);

  // Stacks dialog: small multiples render one panel per snapshot buffer.
  await playback.getByRole("button", { name: "Stacks over time" }).click();
  const stacksDialog = page.getByRole("dialog", { name: "Stacks over time" });
  await expect(stacksDialog).toBeVisible();
  await expect(
    stacksDialog.getByRole("group", { name: "Chart scale" }),
  ).toBeVisible();
  await expect(
    stacksDialog.getByRole("img", { name: /buffer level in units/ }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await stacksDialog
    .getByRole("button", { name: "Close stacks over time" })
    .click();
  await expect(stacksDialog).toBeHidden();

  // Results board: the seeded order is listed, and the completed count
  // agrees with the backend summary (0 completed; fulfilled 0/2).
  await playback.getByRole("button", { name: "Results" }).click();
  const resultsDialog = page.getByRole("dialog", { name: "Run results" });
  await expect(resultsDialog).toBeVisible();
  await expect(
    resultsDialog.getByRole("heading", { name: "Orders" }),
  ).toBeVisible();
  await expect(resultsDialog).toContainText(
    "0 completed · 0 late · 1 open",
  );
  await expect(
    resultsDialog.getByRole("rowheader", { name: "order-1" }),
  ).toBeVisible();
  await expect(resultsDialog).toContainText("0/2");
  await resultsDialog
    .getByRole("button", { name: "Close run results" })
    .click();
  await expect(resultsDialog).toBeHidden();

  // Keyboard playback: Space/K toggle play/pause on the focused run bar,
  // and the day counter advances while playing (1 day/sec at 1x).
  await playback.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await expect(
    playback.getByRole("button", { name: "Pause replay" }),
  ).toBeVisible();
  const playingFrom = ((await dayLabel.textContent()) ?? "").trim();
  await expect
    .poll(async () => ((await dayLabel.textContent()) ?? "").trim(), {
      timeout: 5_000,
    })
    .not.toBe(playingFrom);
  await page.keyboard.press("k");
  await expect(
    playback.getByRole("button", { name: "Play replay" }),
  ).toBeVisible();
});

test("dark mode applies without breaking the editor", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("[data-theme='dark']")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load sample" }),
  ).toBeVisible();
});
