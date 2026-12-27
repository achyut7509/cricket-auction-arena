# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: auth-refresh.spec.js >> Auction creation exposes custom bidding settings
- Location: tests\e2e\auth-refresh.spec.js:20:1

# Error details

```
Error: expect(page).toHaveURL(expected) failed

Expected pattern: /\/admin\/players$/
Received string:  "http://localhost:5173/login"
Timeout: 5000ms

Call log:
  - Expect "toHaveURL" with timeout 5000ms
    13 × locator resolved to <html lang="en">…</html>
       - unexpected value "http://localhost:5173/login"

```

```yaml
- main:
  - paragraph: CRICKET AUCTION ARENA
  - heading "Welcome back" [level=1]
  - paragraph: Sign in to join or manage your auction rooms.
  - alert: Incorrect email or password
  - text: Email or username
  - textbox "Email or username" [required]: host@123
  - text: Password
  - textbox "Password" [required]: host@123456
  - button "Sign in"
  - paragraph:
    - text: New here?
    - link "Create an account":
      - /url: /register
  - paragraph: Self-hosted account authentication. Social login and email OTP are not enabled.
- region "Notifications alt+T"
```

# Test source

```ts
  1  | import { test, expect } from "@playwright/test";
  2  | 
  3  | test("Host login persists after refresh", async ({ page }) => {
  4  |   await page.goto("/login");
  5  |   await page.getByRole("textbox", { name: "Email or username" }).fill("host@123");
  6  |   await page.getByRole("textbox", { name: "Password" }).fill("host@123456");
  7  |   await page.getByRole("button", { name: "Sign in" }).click();
  8  |   await expect(page).toHaveURL(/\/admin\/players$/);
  9  |   await page.reload();
  10 |   await expect(page).toHaveURL(/\/admin\/players$/);
  11 |   await expect(page.getByText("Player Management", { exact: true })).toBeVisible();
  12 | });
  13 | 
  14 | test("Protected route redirects signed-out visitor", async ({ page }) => {
  15 |   await page.goto("/create-auction");
  16 |   await expect(page).toHaveURL(/\/login/);
  17 |   await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  18 | });
  19 | 
  20 | test("Auction creation exposes custom bidding settings", async ({ page }) => {
  21 |   await page.goto("/login");
  22 |   await page.getByRole("textbox", { name: "Email or username" }).fill("host@123");
  23 |   await page.getByRole("textbox", { name: "Password" }).fill("host@123456");
  24 |   await page.getByRole("button", { name: "Sign in" }).click();
> 25 |   await expect(page).toHaveURL(/\/admin\/players$/);
     |                      ^ Error: expect(page).toHaveURL(expected) failed
  26 |   await page.goto("/create-auction");
  27 |   await expect(page.getByText("Enable custom bidding", { exact: true })).toBeVisible();
  28 |   await expect(page.getByText("Allow flexible custom amounts", { exact: true })).toBeVisible();
  29 |   await expect(page.getByText("Minimum custom bid increment", { exact: true })).toBeVisible();
  30 | });
  31 | 
```
