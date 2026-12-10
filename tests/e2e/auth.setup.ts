import { test as setup } from "@playwright/test";
import { STATE, login } from "./helpers";

// Sign in once and save the session; the other tests reuse it (sign-in is rate-limited to 10/min).
setup("sign in as admin", async ({ page }) => {
  await login(page);
  await page.context().storageState({ path: STATE });
});
