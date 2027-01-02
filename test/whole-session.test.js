// The test app follows events until it is closed. Test-only, like that code:
// scripts/build-app.js leaves this file out of the appstore build.
const test = require("node:test");
const assert = require("node:assert");
const { loadWatch, configItems } = require("./helpers/watch-sim");

test("a crash long after startup is reported, a Back exit is not", async () => {
	const storage = new Map();
	const launch = async () => {
		const watch = await loadWatch({ storage });
		watch.connect();
		for (const item of configItems([])) watch.deliver(item);
		watch.advance(25000);
		return watch;
	};
	const reports = (watch) => watch.sent.filter((m) => m.itemType === "diagReport");
	const first = await launch();
	first.press("down");
	first.advance(1000);
	first.restore(); // crashed here
	const second = await launch();
	const [entry] = JSON.parse(reports(second)[0].diagText);
	assert.match(entry.m, /stopped at "ok"/);
	assert.match(entry.tr, /btn down/);
	second.press("back");
	second.advance(2000);
	assert.ok(!storage.has("diagTrail"));
	second.restore();
	const third = await launch();
	assert.strictEqual(reports(third).length, 0);
	third.restore();
});
