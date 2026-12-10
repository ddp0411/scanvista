import { expect, test } from "@playwright/test";
import { openFirstDevice } from "./helpers";

test("overview lists devices with status", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await expect(page.getByText(/Online|Offline|No data/).first()).toBeVisible();
});

test("live page shows one tile per channel and keeps updating", async ({ page }) => {
  const dev = await openFirstDevice(page);
  const tiles = page.getByTestId("channel-tile");
  await expect(tiles).toHaveCount(dev.channelCount);
  const updated = page.getByTestId("last-updated");
  await expect(updated).toBeVisible();
  // Every tile is in a known state; faults are drawn in red with the fault code.
  for (const state of await tiles.evaluateAll((els) => els.map((e) => e.getAttribute("data-state")))) {
    expect(["ok", "warn", "alarm", "fault", "disabled", "offline", "nodata"]).toContain(state);
  }
  const faults = page.locator('[data-testid="channel-tile"][data-state="fault"]');
  for (const t of await faults.all()) await expect(t).toContainText(/OPEN|OVER|UNDER|SKIP|BAD/);
  // With the simulator running, the reading time moves on within ~2 polls.
  if (dev && (await page.getByText("Online").first().isVisible())) {
    const before = await updated.innerText();
    await expect.poll(async () => updated.innerText(), { timeout: 15_000 }).not.toBe(before);
  }
});

test("trends page draws a chart", async ({ page }) => {
  const dev = await openFirstDevice(page);
  await page.goto(`/devices/${dev.id}/trends`);
  await expect(page.getByRole("heading", { name: /Trends/ })).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 20_000 });
});
