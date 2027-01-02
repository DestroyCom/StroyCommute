// The test app's error journal, on the watch and on the phone. Test-only, like
// that code: scripts/build-app.js leaves this file out of the appstore build.
const test = require("node:test");
const assert = require("node:assert");
const { loadPhone } = require("./helpers/phone-sim");
const { loadWatch, configItems } = require("./helpers/watch-sim");

const STOP = {
	stopRef: "STIF:StopPoint:Q:1:",
	lineRef: "STIF:Line::C01374:",
	lineName: "4",
	stopName: "Bagneux",
};
const OK = {
	itemType: "departureUpdate",
	stopRef: STOP.stopRef,
	lineRef: STOP.lineRef,
	state: "ok",
	lineName: "4",
	destination: "Porte de Clignancourt",
	minutes: 3,
	minutes2: 9,
	atStop: 0,
	cancelled: 0,
	quotaRemaining: 990,
};

/** Boots the app, connects the phone and loads `stops`. */
async function started(stops = [STOP], options) {
	const watch = await loadWatch(options);
	watch.connect();
	for (const item of configItems(stops)) watch.deliver(item);
	return watch;
}

test("an exception in a callback is journaled, sent to the phone, and the app goes on", async () => {
	const watch = await started();
	// A departureUpdate whose destination isn't a string makes the screen
	// code throw (template literal on a Symbol).
	watch.deliver({ ...OK, destination: Symbol("boom") });
	const journal = JSON.parse(watch.storage.get("diagLog") || "[]");
	const sentDiag = watch.sent.filter((m) => m.itemType === "diagReport");
	const entries = journal.length ? journal : JSON.parse(sentDiag.at(-1).diagText);
	assert.strictEqual(entries.at(-1).w, "render");
	assert.match(entries.at(-1).tr, /rx departureUpdate ok/);
	watch.deliver(OK);
	watch.advance(1600);
	assert.ok(watch.screen().includes("3 min"));
	watch.restore();
});

test("a launch that stopped during startup is reported at the next one", async () => {
	const storage = new Map([["diagSession", "boot"]]);
	const watch = await started([STOP], { storage });
	const reports = watch.sent.filter((m) => m.itemType === "diagReport");
	assert.strictEqual(reports.length, 1);
	assert.strictEqual(JSON.parse(reports[0].diagText)[0].w, "previousLaunch");
	assert.strictEqual(storage.get("diagSession"), "ready");
	watch.advance(21000);
	assert.strictEqual(storage.get("diagSession"), "ok");
	watch.restore();
});

test("what a launch cut short during startup was doing is in the next one's report", async () => {
	const storage = new Map();
	const first = await started([STOP], { storage });
	first.press("down");
	first.advance(1000);
	assert.match(storage.get("diagTrail"), /btn down/);
	first.restore(); // "frozen" here, still at "ready"
	const second = await started([STOP], { storage });
	const reports = second.sent.filter((m) => m.itemType === "diagReport");
	const entry = JSON.parse(reports[0].diagText)[0];
	assert.strictEqual(entry.w, "previousLaunch");
	assert.match(entry.tr, /rx configStop 1 > .*btn down/);
	second.restore();
});

test("a crash long after startup is reported too, a Back exit is not", async () => {
	const storage = new Map();
	const reports = (watch) => watch.sent.filter((m) => m.itemType === "diagReport");
	const first = await started([STOP], { storage });
	first.advance(25000);
	first.press("down");
	first.advance(1000);
	first.restore(); // crashed here
	const second = await started([STOP], { storage });
	const [entry] = JSON.parse(reports(second)[0].diagText);
	assert.match(entry.m, /stopped at "ok"/);
	assert.match(entry.tr, /btn down/);
	second.press("back");
	second.advance(2000);
	assert.ok(!storage.has("diagTrail"));
	second.restore();
	const third = await started([STOP], { storage });
	assert.strictEqual(reports(third).length, 0);
	third.restore();
});

test("a write that fails for good is journaled", async () => {
	const watch = await started();
	watch.deliver(OK);
	watch.advance(1600);
	watch.failNextWrite(new Error("overflow"));
	watch.press("select");
	watch.press("select");
	assert.ok(watch.sent.some((m) => m.itemType === "diagReport"));
	watch.restore();
});

test("a watch diagnostic report lands in the journal shown by the settings page", () => {
	const phone = loadPhone();
	phone.fromWatch({
		itemType: "diagReport",
		diagText: JSON.stringify([{ t: 5, w: "render", m: "TypeError: call: not a function" }]),
	});
	phone.fire("showConfiguration", {});
	const html = Buffer.from(phone.opened.split("base64,")[1], "base64").toString("utf8");
	assert.match(html, /window\.__diagLog = \[\{"t":5,"src":"watch","w":"render"/);
	phone.restore();
});
