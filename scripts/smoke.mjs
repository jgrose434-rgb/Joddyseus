#!/usr/bin/env node
// smoke.mjs: check a running site in about ten seconds.
//
//   node scripts/smoke.mjs https://your-site.onrender.com
//   HQ_PASSCODE=yourpass node scripts/smoke.mjs http://127.0.0.1:3000
//
// Every check prints PASS or FAIL. The script exits with 1 if any check fails,
// so a deploy script can stop on a broken site.
// Only set HQ_PASSCODE when you know it is right: a wrong one counts as a
// failed login on the server.

const BASE = (process.argv[2] || process.env.SMOKE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const PASSCODE = process.env.HQ_PASSCODE || "";
const TIMEOUT_MS = 20_000;

let passed = 0;
let failed = 0;
let cookie = "";

function pass(name, detail = "") {
  passed += 1;
  console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
}

function fail(name, detail = "") {
  failed += 1;
  console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
}

function check(name, condition, detail = "") {
  if (condition) pass(name, detail);
  else fail(name, detail);
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.Cookie = cookie;
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "manual",
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  return response;
}

async function getText(path) {
  const response = await request(path);
  return { response, body: await response.text() };
}

async function main() {
  console.log(`Checking ${BASE}\n`);

  // 1. The host says the app is up.
  try {
    const response = await request("/api/health");
    const body = await response.json().catch(() => ({}));
    check("health endpoint", response.status === 200 && body.ok === true, `status ${response.status}`);
  } catch (error) {
    fail("health endpoint", error.message);
  }

  // 2. The pages answer.
  for (const [path, needle] of [
    ["/", "Jorden Grose"],
    ["/about", "About"],
    ["/experience", "DHL Supply Chain"],
    ["/fit", "Fit"],
    ["/contact", "Contact"],
    ["/sonia", "Sonia"],
  ]) {
    try {
      const { response, body } = await getText(path);
      check(`page ${path}`, response.status === 200 && body.includes(needle), `status ${response.status}`);
    } catch (error) {
      fail(`page ${path}`, error.message);
    }
  }

  // 3. The resume, its print page and the PDF hold the real facts.
  try {
    const { response, body } = await getText("/resume");
    const hasJob = body.includes("Warehouse and Logistics Associate");
    const noGap = !body.includes("Caring for family");
    check("resume page", response.status === 200 && hasJob && noGap, `status ${response.status}`);
  } catch (error) {
    fail("resume page", error.message);
  }

  try {
    const { response, body } = await getText("/resume-print");
    check("resume print page", response.status === 200 && body.includes("Warehouse and Logistics"), `status ${response.status}`);
  } catch (error) {
    fail("resume print page", error.message);
  }

  try {
    const response = await request("/resume.pdf");
    const bytes = (await response.arrayBuffer()).byteLength;
    const type = response.headers.get("content-type") || "";
    check("resume PDF", response.status === 200 && type.includes("pdf") && bytes > 3000, `${bytes} bytes, ${type}`);
  } catch (error) {
    fail("resume PDF", error.message);
  }

  // 4. The Fit Check route is awake. A short ad stops before the model call,
  //    so this check costs nothing.
  try {
    const response = await request("/api/match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ job: "too short" }),
    });
    check("fit check route", response.status === 400, `status ${response.status}`);
  } catch (error) {
    fail("fit check route", error.message);
  }

  // 5. Sonia's tools read the real profile, so the database is open.
  try {
    const response = await request("/api/tools", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "get_profile", arguments: {} }),
    });
    const body = await response.json().catch(() => ({}));
    check("Sonia's tools", response.status === 200 && body.owner?.name === "Jorden Grose", `status ${response.status}`);
  } catch (error) {
    fail("Sonia's tools", error.message);
  }

  // 6. The private inbox stays private.
  try {
    const response = await request("/api/hq/inbox");
    check("HQ is locked", response.status === 401, `status ${response.status}`);
  } catch (error) {
    fail("HQ is locked", error.message);
  }

  // 7. Search engines stay out of the private page.
  try {
    const { response, body } = await getText("/robots.txt");
    check("robots.txt hides /hq", response.status === 200 && body.includes("Disallow: /hq"), `status ${response.status}`);
  } catch (error) {
    fail("robots.txt hides /hq", error.message);
  }

  // 8. The passcode works, when you give it.
  if (PASSCODE) {
    try {
      const response = await request("/api/hq/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: PASSCODE }),
      });
      check("HQ passcode", response.status === 200, `status ${response.status}`);

      const inbox = await request("/api/hq/inbox");
      const inboxBody = await inbox.json().catch(() => ({}));
      check("HQ inbox loads", inbox.status === 200 && Array.isArray(inboxBody.conversations), `status ${inbox.status}`);

      const lists = await request("/api/hq/lists");
      const listsBody = await lists.json().catch(() => ({}));
      check(
        "HQ lists load",
        lists.status === 200 && Array.isArray(listsBody.followups) && Array.isArray(listsBody.messages),
        `status ${lists.status}`,
      );
    } catch (error) {
      fail("HQ passcode", error.message);
    }
  } else {
    console.log("SKIP  HQ passcode (set HQ_PASSCODE to check the private pages)");
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(`The check stopped: ${error.message}`);
  process.exit(1);
});
