import { test, expect, type Page } from "@playwright/test";
import { signIn } from "./support/session";

/**
 * The method editor as a full-screen workspace. It opens a new, unsaved
 * method so nothing is written to the database.
 *
 * Needs the seeded demo admin (`make seed`); skipped when it is missing or
 * when the editor route redirects because projects are switched off.
 */
async function openEditor(page: Page): Promise<boolean> {
  if (!(await signIn(page, "demo_admin"))) return false;
  await page.goto("/manage/process/new/edit");
  await page.waitForLoadState("networkidle");
  return page.url().includes("/manage/process/new/edit");
}

test.describe("Process editor workspace", () => {
  test("opens on the diagram and fills the window", async ({ page }) => {
    test.skip(!(await openEditor(page)), "demo admin unavailable");

    await expect(page.getByRole("button", { name: "Diagram" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".react-flow__node").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "Palette" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Checks" })).toBeVisible();

    const scrolls = await page.evaluate(
      () => document.scrollingElement!.scrollHeight > window.innerHeight + 1,
    );
    expect(scrolls).toBe(false);
  });

  test("opens a method list in the side panel and returns with Escape", async ({
    page,
  }) => {
    test.skip(!(await openEditor(page)), "demo admin unavailable");

    const settings = page.getByRole("group", { name: "Method settings" });
    await settings.getByRole("button", { name: "Fields" }).click();
    const panel = page.locator("[data-editor-panel]");
    await expect(
      panel.getByRole("heading", { level: 2, name: /Fields/ }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      panel.getByRole("heading", { level: 2, name: /Nothing selected/ }),
    ).toBeVisible();
  });

  test("renames a phase in place and undoes it", async ({ page }) => {
    test.skip(!(await openEditor(page)), "demo admin unavailable");

    const phase = page.locator(".react-flow__node-phase").first();
    const label = (await phase.locator("span").nth(1).textContent()) ?? "";
    await phase.locator("span").nth(1).dblclick();
    const input = page.getByLabel(`New name for ${label}`);
    await input.fill("Renamed phase");
    await input.press("Enter");
    await expect(phase).toContainText("Renamed phase");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(phase).toContainText(label);
  });

  test("switches to the outline, which keeps the tabs", async ({ page }) => {
    test.skip(!(await openEditor(page)), "demo admin unavailable");

    await page.getByRole("button", { name: "Outline" }).click();
    await expect(page.getByRole("tab", { name: /Flow/ })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: /Self-assessments/ }),
    ).toBeVisible();
  });
});
