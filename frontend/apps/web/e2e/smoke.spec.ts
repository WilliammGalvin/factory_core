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
  await expect(
    page.getByRole("status").filter({ hasText: "Run response received." }),
  ).toContainText("Run response received.", { timeout: 60_000 });

  const playback = page.getByRole("region", { name: "Simulation playback" });
  await expect(playback).toBeVisible();
  const events = playback.getByLabel("Replayed simulation events");
  await expect(events).toContainText("Order released");

  await playback.getByRole("button", { name: "Play replay" }).click();
  await expect(playback.getByText(/events$/)).toContainText(/\d+\/\d+ events/);
});
