// The appstore app and the test build live side by side on the phone, each
// with its own settings, only as long as neither UUID ever changes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadWatch, configItems } = require("./helpers/watch-sim.js");
const {
	testPackage,
	testSettingsPage,
	releaseSource,
} = require("../scripts/build-app.js");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

test("package.json keeps the appstore identity", () => {
	assert.strictEqual(pkg.pebble.uuid, "1536ae22-1710-418b-9ddb-e43eda1842aa");
	assert.strictEqual(pkg.pebble.displayName, "StroyCommute");
});

test("the test build changes the identity and nothing else", () => {
	const built = testPackage(pkg);
	assert.strictEqual(built.pebble.uuid, "5daea657-e799-4537-a73f-838d8f9d4519");
	assert.strictEqual(built.pebble.displayName, "Test StroyCommute");
	assert.deepStrictEqual(
		{
			...built,
			displayName: pkg.displayName,
			pebble: {
				...built.pebble,
				uuid: pkg.pebble.uuid,
				displayName: pkg.pebble.displayName,
			},
		},
		pkg
	);
});

test("the test build's settings page names the build", () => {
	const source = fs.readFileSync(path.join(root, "src", "pkjs", "index.js"), "utf8");
	assert.match(
		testSettingsPage(source, "abc1234"),
		/<h2>Test StroyCommute \(abc1234\)<\/h2>/
	);
});

test("the appstore app's source loses the test-only code", () => {
	const source = [
		"a();",
		"	// <test-only>",
		"	record();",
		"	// </test-only>",
		"note(1); // test-only",
		"b();",
	].join("\n");
	assert.strictEqual(releaseSource(source), "a();\nb();");
	assert.throws(() => releaseSource("// <test-only>\na();"));
	assert.throws(() => releaseSource("// </test-only>"));
});

test("the appstore app stops following events once startup is over", async () => {
	const main = path.join(os.tmpdir(), `stroycommute-release-${process.pid}.js`);
	const source = fs.readFileSync(path.join(root, "src", "embeddedjs", "main.js"), "utf8");
	fs.writeFileSync(main, releaseSource(source));
	const storage = new Map();
	const launch = async () => {
		const watch = await loadWatch({ storage, main });
		watch.connect();
		for (const item of configItems([])) watch.deliver(item);
		return watch;
	};
	try {
		const first = await launch();
		first.press("down");
		first.advance(1000);
		assert.match(storage.get("diagTrail"), /btn down/);
		first.advance(20000);
		assert.ok(!storage.has("diagTrail"));
		first.press("down");
		first.advance(2000);
		assert.ok(!storage.has("diagTrail"));
		first.restore(); // closed without Back, long after startup
		const second = await launch();
		assert.ok(!second.sent.some((m) => m.itemType === "diagReport"));
		second.restore();
	} finally {
		fs.unlinkSync(main);
	}
});
