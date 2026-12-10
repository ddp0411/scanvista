import { expect, test } from "@playwright/test";
import { ADMIN, login } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });

test("signed-out visitors are sent to the login page", async ({ page }) => {
  await page.goto("/alarms");
  await expect(page).toHaveURL(/\/login/);
});

test("wrong password shows an error", async ({ page }) => {
  await page.goto("/login");
  await page.locator("#email").fill(ADMIN.email);
  await page.locator("#password").fill("definitely-wrong-password");
  await page.locator("button[type=submit]").click();
  await expect(page.locator("form [role=alert]")).toContainText(/Wrong email or password|Too many attempts/);
});

test("admin can sign in and out", async ({ page }) => {
  await login(page);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.getByRole("button", { name: /Administrator|Admin/i }).last().click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login/);
});
