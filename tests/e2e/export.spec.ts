import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openFirstDevice } from "./helpers";

test("download page estimates rows and downloads a CSV in the logger layout", async ({ page }) => {
  const dev = await openFirstDevice(page);
  await page.goto(`/devices/${dev.id}/export`);
  await page.getByRole("button", { name: "Today" }).click();
  await page.getByRole("button", { name: "CSV" }).click();
  await expect(page.getByTestId("row-estimate")).toContainText(/\d[\d,]* rows?/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download").click()]);
  expect(download.suggestedFilename()).toMatch(/^ScanVista_.*\.csv$/);
  const text = (await readFile((await download.path())!, "utf8")).replace(/^﻿/, "");
  const [header, first] = text.split(/\r\n/);
  expect(header.startsWith("Date,Time,")).toBe(true);
  expect(header.endsWith(",Ambient")).toBe(true);
  expect(first).toMatch(/^\d{2}-\d{2}-\d{4},\d{2}:\d{2}:\d{2},/);
});

test("download page offers XLSX", async ({ page }) => {
  const dev = await openFirstDevice(page);
  await page.goto(`/devices/${dev.id}/export?format=xlsx`);
  await page.getByRole("button", { name: "Yesterday" }).click();
  await expect(page.getByTestId("row-estimate")).toContainText(/\d/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download").click()]);
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
});
