import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { markdown, spaceOrigin, selectedPage } from "../clip.js";

test("only the popup can initiate page access", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url)));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting"]);
  for (const key of ["host_permissions", "content_scripts", "background"]) {
    assert.equal(manifest[key], undefined);
  }
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
});

test("quotes each selected line and removes source credentials, parameters and fragments", () => {
  const url = "https://name:secret@source.invalid:8090/notes?a=private#token";
  assert.equal(
    markdown({ title: "标题\n 两行", url, text: "  一\r\n\n二 " }),
    "# 标题 两行\n\n> 一\n> \n> 二\n\n来源 · <https://source.invalid:8090/notes>",
  );
  assert.equal(markdown({ title: "", url, text: "" }),
    "# source.invalid\n\n来源 · <https://source.invalid:8090/notes>");
  assert.throws(() => markdown({ title: "", url: "file:///file", text: "" }));
});

test("only an HTTPS origin can become the persistent destination", () => {
  assert.equal(spaceOrigin(" https://space.invalid:8443/ "), "https://space.invalid:8443");
  assert.equal(spaceOrigin(""), "");
  for (const input of ["http://space.invalid", "file:///file", "https://name:secret@space.invalid",
    "https://space.invalid/path", "https://space.invalid?secret", "https://space.invalid/#token",
    "https://space.invalid/../", "https://space.invalid\\other", "not a site"]) {
    assert.throws(() => spaceOrigin(input));
  }
});

test("only a regular page's normal text selection leaves the tab", () => {
  globalThis.location = new URL("https://source.invalid/path?q=private#section");
  globalThis.document = { title: "标题", activeElement: null };
  globalThis.window = { getSelection: () => "选区" };
  try {
    assert.deepEqual(selectedPage(), { title: "标题", text: "选区", url: "https://source.invalid/path" });
    document.activeElement = { matches: () => true };
    assert.equal(selectedPage().text, "");
    globalThis.location = new URL("file:///file");
    assert.equal(selectedPage(), null);
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.location;
  }
});
