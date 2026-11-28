import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import next from "next";

test("signed-out GETs serve both app-association documents as JSON with HTTP 200 and no redirect", { timeout: 60_000 }, async (t) => {
  const app = next({ dev: true, dir: process.cwd() });
  await app.prepare();
  const server = createServer((req, res) => app.getRequestHandler()(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await app.close();
  });
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  for (const path of ["/.well-known/assetlinks.json", "/.well-known/apple-app-site-association"]) {
    const response = await fetch(base + path, { redirect: "manual" });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/i, path);
    assert.equal(response.headers.get("location"), null, path);
    assert.doesNotThrow(() => JSON.parse(readFileSync(`public${path}`, "utf8")), path);
  }
  const android = await (await fetch(base + "/.well-known/assetlinks.json")).json();
  assert.equal(android[0].target.package_name, "com.donnydey.openlounge");
  assert.deepEqual(android[0].target.sha256_cert_fingerprints, ["__RELEASE_CERT_SHA256__"]);
  const apple = await (await fetch(base + "/.well-known/apple-app-site-association")).json();
  assert.deepEqual(apple.applinks.details[0].appIDs, ["__TEAM_ID__.com.donnydey.openlounge"]);
  assert.deepEqual(apple.applinks.details[0].components, [{ "/": "/call/*" }]);
});
