import { expect, test } from "@playwright/test";

test.describe("Public Navigation & Legal Pages", () => {
  test("terms of service page renders legal sections and branding", async ({ page }) => {
    await page.goto("/terms");
    await expect(page.getByRole("heading", { name: /terms of service/i })).toBeVisible();
    await expect(page.getByText(/eligibility and accounts/i)).toBeVisible();
  });

  test("privacy policy page renders privacy commitments", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { name: /privacy policy/i })).toBeVisible();
    await expect(page.getByText(/information we collect/i)).toBeVisible();
  });

  test("account deletion page renders instructions", async ({ page }) => {
    await page.goto("/account-deletion");
    await expect(page.getByRole("heading", { name: /account deletion/i })).toBeVisible();
  });
});
