// The appstore app and the test build live side by side on the phone, each
// with its own settings, only as long as neither UUID ever changes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { testPackage, testSettingsPage } = require("../scripts/test-build.js");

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
