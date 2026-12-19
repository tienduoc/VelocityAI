import { expect, test } from "@playwright/test";

test.describe("Smoke Suite @smoke", () => {
  test("home page redirects a signed-out user to sign-in", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL(/.*\/sign-in/);
    await expect(page).toHaveTitle(/VelocityAI/i);
    await expect(page.getByRole("heading", { name: /sign in and ship exactly/i })).toBeVisible();
  });

  test("theme toggle button is interactable", async ({ page }) => {
    await page.goto("/terms");

    // Locate theme toggle button in the legal page header
    const themeBtn = page.getByRole("button", { name: /toggle theme/i });
    await expect(themeBtn).toBeVisible();
    await expect(themeBtn).toBeEnabled();
  });
});
