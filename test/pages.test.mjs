// Page checks that need events: the real app.js of a page runs on a small stand-in for the browser page.
// The stand-in only knows element ids, tags and types (read from the page's index.html), event listeners and
// focus. Pictures have a size but no pixels, except the ones a test paints. Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const setTimer = globalThis.setTimeout;
const settle = () => new Promise((r) => setTimeout(r, 5));
let loads = 0;

async function openPage(slug, pixel = () => [255, 255, 255]) {
  const html = readFileSync(join(root, slug, "index.html"), "utf8");
  const downloads = [], frames = [];
  let active = null;
  class El {
    constructor(tag, attrs = "") {
      this.tagName = tag.toUpperCase(); this.on = {}; this.dataset = {}; this.style = { setProperty() {} };
      this.id = /\bid="([^"]*)"/.exec(attrs)?.[1] ?? "";
      this.type = /\btype="([^"]*)"/.exec(attrs)?.[1] ?? "";
      this.value = /\bvalue="([^"]*)"/.exec(attrs)?.[1] ?? "";
      this.children = []; this.width = 0; this.height = 0; this.clientWidth = 800; this.clientHeight = 400;
      this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    }
    get firstElementChild() { return this.children[0] ??= new El("i"); }
    addEventListener(type, f) { (this.on[type] ??= []).push(f); }
    fire(type, init = {}) {
      const e = { type, target: this, prevented: false, preventDefault() { this.prevented = true; }, ...init };
      for (const n of [this, window]) for (const f of n.on[type] ?? []) f(e);
      return e;
    }
    closest(sel) { return sel.split(", ").some((s) => s === this.tagName.toLowerCase() || s === "#" + this.id) ? this : null; }
    contains() { return false; }
    append(...c) { this.children.push(...c); }
    replaceChildren(...c) { this.children = c; }
    querySelector() { return null; }
    setAttribute() {} removeAttribute() {} scrollIntoView() {} select() {} blur() { active = null; }
    setPointerCapture() {} releasePointerCapture() {} showModal() { this.open = true; } close() { this.open = false; }
    focus() { active = this; }
    click() { if (this.download) downloads.push(this.download); else if (!this.disabled) this.fire("click"); }
    getBoundingClientRect() { return { left: 0, top: 0, width: this.width, height: this.height }; }
    getContext() { return (this.ctx ??= context()); }
    toBlob(done, type) { setTimeout(() => done(new Blob(["x"], { type }))); }
  }
  const context = () => new Proxy({ canvas: { width: 1, height: 1 } }, { get: (o, k) => (k in o ? o[k]
    : k === "measureText" ? (s) => ({ width: s.length * 10 })
    : k === "getImageData" ? (x, y, w, h) => ({ width: w, height: h, data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) =>
        (i % 4 === 3 ? 255 : pixel(x + (i >> 2) % w, y + Math.floor((i >> 2) / w))[i % 4])) })
    : () => {}) });
  const byId = new Map();
  for (const m of html.matchAll(/<(\w+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>/g)) { const el = new El(m[1], m[2]); if (el.id) byId.set(el.id, el); }
  if (byId.has("blank-size")) byId.get("blank-size").value = "1080x1080";   // a list starts on its first option
  const window = new El("window");
  const body = new El("body");
  const globals = {
    window: Object.assign(window, { devicePixelRatio: 1, Site: { t: (k) => k, toast() {}, onChange() {}, lang: "en" } }),
    document: { body, documentElement: new El("html"), get activeElement() { return active ?? body; },
      getElementById: (id) => byId.get(id), createElement: (tag) => new El(tag), querySelectorAll: () => [] },
    location: { hash: "#selftest" }, matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ getPropertyValue: () => "" }),
    requestAnimationFrame: (f) => frames.push(f), ResizeObserver: class { observe() {} }, Option: function () { return new El("option"); },
    setTimeout: (f, ms) => { const timer = setTimer(f, ms); if (ms > 1000) timer.unref(); return timer; },   // do not wait for clean-up timers
    createImageBitmap: async (f) => { await f.ready; if (!f.w) throw new Error("not a picture"); return { width: f.w, height: f.h, close() {} }; },
  };
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  await import(`../${slug}/app.js?${++loads}`);
  const $ = (id) => byId.get(id);
  return {
    $, window, downloads,
    status: () => $("status").textContent,
    key: (key, init) => (active ?? body).fire("keydown", { key, ...init }),
    // Drag a slider or pick a color: the field keeps the focus afterwards, as in a browser.
    set(id, value) { $(id).focus(); $(id).value = value; $(id).fire("input"); $(id).fire("change"); },
    draw(...pts) { pts.forEach(([x, y], i) => $("ov").fire(i ? "pointermove" : "pointerdown", { pointerId: 1, button: 0, clientX: x, clientY: y })); $("ov").fire("pointerup", { pointerId: 1 }); },
  };
}
const picture = (name, w, h, ready) => ({ name, w, h, ready, type: "image/png", size: 1 });
const slow = (name, w, h) => { let done; const f = picture(name, w, h, new Promise((r) => { done = r; })); f.decoded = async () => { done(); await settle(); }; return f; };

test("pg1. meme: undo and Delete work while a slider or a color box has the focus", async () => {
  const p = await openPage("meme"), mm = globalThis.window.memeMaker;
  mm.openBlank(); mm.addText();
  const T = () => mm.doc.layers[0], size = T().size;
  p.set("size", "40");
  assert.equal(T().size, 40);
  assert.ok(p.key("z", { ctrlKey: true }).prevented);
  assert.equal(T().size, size, "Ctrl+Z on the slider");
  assert.equal(p.$("size").value, size, "the slider shows the restored size");
  p.key("y", { ctrlKey: true });
  assert.equal(T().size, 40, "Ctrl+Y on the slider");
  p.$("size").value = "50"; p.$("size").fire("input");      // still being dragged: no history step yet
  p.key("z", { ctrlKey: true });
  assert.equal(T().size, 40, "a change that is still live is the one that is undone");
  // The arrow keys belong to the slider, all keys belong to the text box.
  const x = T().x;
  assert.ok(!p.key("ArrowRight").prevented);
  assert.equal(T().x, x);
  p.$("text-input").focus();
  for (const [k, init] of [["z", { ctrlKey: true }], ["Delete"], ["Backspace"], ["ArrowLeft"]]) assert.ok(!p.key(k, init).prevented, `${k} in the text box`);
  assert.equal(mm.doc.layers.length, 1);
  p.set("fill", "#ff0000");
  // Not behind the open handwriting dialog.
  p.$("ink-dlg").open = true; p.$("ink-t").focus();
  p.key("z", { ctrlKey: true }); p.key("Delete");
  assert.equal(T().fill, "#ff0000");
  p.$("ink-dlg").open = false; p.$("fill").focus();
  p.key("Delete");
  assert.equal(mm.doc.layers.length, 0, "Delete on the color box");
});

test("pg2. meme: a hole that misses the selected photo goes to the picture it was drawn on", async () => {
  const p = await openPage("meme"), mm = globalThis.window.memeMaker;
  await mm.openBase(picture("meme.png", 1000, 800));
  await mm.addPhoto(picture("face.png", 800, 800));       // lands on x 300-700, y 200-600, selected
  const [base, photo] = [() => mm.doc.layers[0], () => mm.doc.layers[1]];
  mm.setTool("hole");
  p.draw([800, 50], [900, 120], [950, 180]);
  assert.deepEqual([base().holes.length, photo().holes.length], [1, 0]);
  assert.equal(p.status(), "mm.holeDone");
  const { cx, cy, rx, ry } = base().holes[0];
  assert.deepEqual([cx, cy, rx, ry].map(Math.round), [875, 115, 75, 65]);
  // Starting outside the selected photo and reaching into it still marks the photo.
  mm.sel = photo().id;
  p.draw([250, 150], [400, 300], [500, 400]);
  assert.deepEqual([base().holes.length, photo().holes.length], [1, 1]);
  // On a turned photo the ellipse was drawn turned; on the background it keeps that place and shape.
  photo().rot = Math.PI / 4;
  p.draw([800, 50], [900, 90]);
  const pts = base().holes[1].pts, xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 850) < 1e-6 && Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 70) < 1e-6);
  // Nothing under it: say so instead of "Hole made".
  mm.openBlank(); await mm.addPhoto(picture("face.png", 800, 800));
  mm.setTool("hole");
  p.draw([10, 10], [60, 60]);
  assert.equal(mm.doc.layers[0].holes.length, 0);
  assert.equal(p.status(), "mm.needPicture");
});

test("pg3. meme: caption text can be read on the band, whatever the canvas color", async () => {
  const p = await openPage("meme"), mm = globalThis.window.memeMaker;
  for (const [color, text] of [["#ffffff", "#000000"], ["#000000", "#ffffff"], ["#1a2b6d", "#ffffff"], ["#ffe066", "#000000"]]) {
    p.$("blank-color").value = color;
    mm.openBlank(); mm.setCaption("top", true); mm.setCaption("bottom", true);
    assert.deepEqual(mm.doc.layers.map((L) => L.fill), [text, text], color);
  }
});

test("pg4. meme: words copied together with a picture are pasted as words in the text box, as a picture elsewhere", async () => {
  const p = await openPage("meme"), mm = globalThis.window.memeMaker;
  const paste = async (where, words) => {
    const f = picture("image.png", 200, 40), items = [{ kind: "file", type: "image/png", getAsFile: () => f }];
    if (words !== undefined) items.unshift({ kind: "string", type: "text/plain" });
    const e = where.fire("paste", { clipboardData: { files: [f], items, getData: () => words ?? "" } });
    await settle();
    return [e.prevented, mm.doc.layers.map((L) => L.kind).join()];
  };
  mm.openBlank(); mm.addText();
  assert.deepEqual(await paste(p.$("text-input"), "Mon\tTue"), [false, "text"]);
  assert.deepEqual(await paste(p.$("text-input")), [true, "text,image"], "a picture alone is still added");
  assert.deepEqual(await paste(p.$("text-input"), "image.png"), [true, "text,image,image"], "a file with its own name as text is a picture");
  assert.deepEqual(await paste(p.$("size"), "Mon\tTue"), [true, "text,image,image,image"], "a slider takes no words");
  assert.deepEqual(await paste(globalThis.document.body, "Mon\tTue"), [true, "text,image,image,image,image"]);
});

for (const [slug, hook] of [["photo-painter", "photoPainter"], ["scrollfold", "scrollfold"]]) {
  test(`pg5. ${slug}: Ctrl+S saves with Caps Lock on`, async () => {
    const p = await openPage(slug);
    await globalThis.window[hook].load(picture("a.png", 80, 40));
    const saved = async (key, init) => {
      const before = p.downloads.length, e = p.key(key, { ctrlKey: true, ...init });
      for (let i = 0; e.prevented && p.downloads.length === before && i < 2000; i++) await settle();
      return [e.prevented, p.downloads.length - before];
    };
    assert.deepEqual(await saved("s"), [true, 1]);
    for (let i = 0; p.$("save").disabled && i < 2000; i++) await settle();   // Scrollfold is still finishing the first one
    assert.deepEqual(await saved("S"), [true, 1], "Caps Lock on");
    assert.deepEqual(await saved("S", { shiftKey: true }), [false, 0], "Ctrl+Shift+S is left to the browser");
  });
}

test("pg6. a picture that finishes decoding late does not replace a newer one", async () => {
  const pages = {
    scrollfold: () => { const sf = globalThis.window.scrollfold; return [sf.load, () => sf.state.file?.name]; },
    meme: () => { const mm = globalThis.window.memeMaker; return [mm.openBase, () => ({ 1000: "big", 600: "small", 1080: "blank" })[mm.doc?.W]]; },
  };
  for (const [slug, hook] of Object.entries(pages)) {
    const p = await openPage(slug), [open, shown] = hook();
    let big = slow("big", 1000, 800), small = slow("small", 600, 400);
    open(big); open(small);
    await small.decoded(); assert.equal(shown(), "small", slug);
    const status = p.status();
    await big.decoded(); assert.equal(shown(), "small", `${slug}: the late picture`);
    assert.equal(p.status(), status);
    // In the usual order both open, and a file that is no picture does not cancel the one before it.
    big = slow("big", 1000, 800); small = slow("small", 600, 400);
    open(big); open(small);
    await big.decoded(); assert.equal(shown(), "big", slug);
    await small.decoded(); assert.equal(shown(), "small", slug);
    big = slow("big", 1000, 800);
    open(big); await open(picture("notes.txt", 0, 0));
    await big.decoded(); assert.equal(shown(), "big", `${slug}: after a file that is no picture`);
    if (slug !== "meme") continue;
    small = slow("small", 600, 400);
    open(small); globalThis.window.memeMaker.openBlank();
    await small.decoded(); assert.equal(shown(), "blank", "a blank canvas is newer too");
  }
});

test("pg7. meme: the color around a turned cover box is taken around the turned box", async () => {
  const p = await openPage("meme", (x) => (x >= 450 && x < 550 ? [20, 20, 20] : [255, 255, 255])), mm = globalThis.window.memeMaker;
  await mm.openBase(picture("poster.png", 1000, 1000));
  mm.setTool("cover"); p.draw([300, 480], [700, 520]);
  p.$("patch-auto").click();
  assert.notEqual(mm.doc.layers[1].color, "#141414", "lying across the dark banner");
  mm.doc.layers[1].rot = Math.PI / 2;
  p.$("patch-auto").click();
  assert.equal(mm.doc.layers[1].color, "#141414", "standing inside the dark banner");
});
