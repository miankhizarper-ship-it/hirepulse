import { chromium } from "@playwright/test";

function mockUser(page, clerkId) {
  page.addInitScript((u) => localStorage.setItem("hp_mock_user", u), clerkId);
}
function installMocks(page) {
  page.route("**://res.cloudinary.com/**", (r) => r.fulfill({ status: 200, contentType: "application/pdf", headers: { "Content-Disposition": 'attachment; filename="eve-cv.pdf"' }, body: "%PDF-1.4 stub" }));
  page.route("**://api.cloudinary.com/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ public_id: "stub", secure_url: "https://res.cloudinary.com/e2estub/raw/authenticated/stub.pdf", bytes: 2048, format: "pdf", resource_type: "raw" }) }));
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
installMocks(page);
mockUser(page, "e2e_employer");
await page.goto("http://localhost:5173/employer/jobs", { waitUntil: "domcontentloaded" });
await page.waitForSelector("h1", { timeout: 15000 });
const openRow = page.getByRole("row").filter({ hasText: "E2E Open Job" });
await openRow.getByRole("link", { name: /applicants/i }).first().click();
await page.waitForURL(/applicants/);
await page.waitForTimeout(3000);

const info = await page.evaluate(() => {
  const out = [];
  for (const b of document.querySelectorAll("button")) {
    const t = (b.textContent || "").trim();
    if (t.includes("Eve Candidate")) {
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      out.push({ text: t.slice(0, 50), w: r.width, h: r.height, vis: cs.visibility, disp: cs.display });
    }
  }
  return out;
});
console.log("buttons with Eve text:", JSON.stringify(info, null, 1));
const loc = page.locator("button:has-text('Eve Candidate')").first();
try { await loc.click({ timeout: 5000 }); console.log("CLICK OK"); }
catch (e) { console.log("CLICK FAILED:", String(e).split("\n").slice(0,6).join(" | ")); }
console.log("dialog open after click:", await page.evaluate(() => !!document.querySelector("dialog[open]")));
await browser.close();
