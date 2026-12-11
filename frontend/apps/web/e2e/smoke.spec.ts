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
  await playback.getByRole("button", { name: /View events/ }).click();
  const eventsDialog = page.getByRole("dialog", { name: "Replayed events" });
  await expect(eventsDialog).toBeVisible();
  const events = eventsDialog.getByLabel("Replayed simulation events");
  await expect(events).toContainText("Order released");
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

test("dark mode applies without breaking the editor", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("[data-theme='dark']")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load sample" }),
  ).toBeVisible();
});
