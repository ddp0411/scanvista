import "dotenv/config";
import { expect, type Page } from "@playwright/test";

export const STATE = "test-results/.auth/admin.json";

export const ADMIN = { email: process.env.ADMIN_EMAIL ?? "admin@example.com", password: process.env.ADMIN_PASSWORD ?? "" };

export async function login(page: Page, email = ADMIN.email, password = ADMIN.password) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
  await expect(page).toHaveURL(/\/$/);
}

/** First device's live page, via the overview card. */
export async function openFirstDevice(page: Page) {
  const res = await page.request.get("/api/v1/devices");
  const { devices } = await res.json();
  expect(devices.length).toBeGreaterThan(0);
  await page.goto(`/devices/${devices[0].id}`);
  return devices[0] as { id: string; name: string; channelCount: number; enabledChannels: number };
}
