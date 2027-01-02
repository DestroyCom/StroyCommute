// The appstore app and the test build live side by side on the phone, each
// with its own settings, only as long as neither UUID ever changes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { loadWatch, configItems } = require("./helpers/watch-sim.js");
const {
	testPackage,
	testSettingsPage,
	testWatchCode,
} = require("../scripts/test-build.js");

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

const watchSource = fs.readFileSync(path.join(root, "src", "embeddedjs", "main.js"), "utf8");

test(
	"the test build reports a crash long after startup, not a Back exit",
	{ skip: !watchSource.includes("DIAG_TRAIL_KEY") && "watch code without a saved trail" },
	async () => {
		const main = path.join(os.tmpdir(), `stroycommute-test-build-${process.pid}.js`);
		fs.writeFileSync(main, testWatchCode(watchSource));
		const storage = new Map();
		const launch = async () => {
			const watch = await loadWatch({ storage, main });
			watch.connect();
			for (const item of configItems([{ stopRef: "S", lineRef: "L", lineName: "A", stopName: "Stop" }]))
				watch.deliver(item);
			watch.advance(25000);
			return watch;
		};
		const reports = (watch) =>
			watch.sent
				.filter((m) => m.itemType === "diagReport")
				.flatMap((m) => JSON.parse(m.diagText));
		try {
			const first = await launch();
			first.press("down");
			first.advance(1000);
			first.restore(); // crashed here, well after startup

			const second = await launch();
			const [entry] = reports(second);
			assert.strictEqual(entry.w, "previousLaunch");
			assert.match(entry.m, /stopped at "ok"/);
			assert.match(entry.tr, /btn down/);
			second.press("back");
			second.restore();

			const third = await launch();
			assert.deepStrictEqual(reports(third), []);
			third.restore();
		} finally {
			fs.unlinkSync(main);
		}
	}
);
