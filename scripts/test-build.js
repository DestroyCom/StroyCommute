// Builds the test version of the app, which installs next to the appstore
// one instead of replacing it: same code, but its own UUID and name, and
// a diagnostic log that also covers crashes long after startup. The
// phone keeps settings per UUID, so TEST_UUID must never change, or every
// test build would start unconfigured again.
//
//   node scripts/test-build.js [project folder, default: this repo]
//
// Another folder (e.g. a git worktree of a branch without this script) builds
// that code instead. The build runs in a temporary copy, so package.json keeps
// the appstore identity and the Release workflow can't pick up this one.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TEST_UUID = "5daea657-e799-4537-a73f-838d8f9d4519";
// "Test" first: the watch menu cuts the name after about 14 characters.
const TEST_NAME = "Test StroyCommute";

/** @returns {object} A copy of package.json's content with the test identity. */
function testPackage(pkg) {
	return {
		...pkg,
		displayName: TEST_NAME,
		pebble: { ...pkg.pebble, displayName: TEST_NAME, uuid: TEST_UUID },
	};
}

/**
 * @param {string} source - src/pkjs/index.js, which embeds the settings page.
 * @param {string} revision - Shown in the page's heading, to tell builds apart.
 * @returns {string} The source with the test name as the page's heading.
 */
function testSettingsPage(source, revision) {
	const heading = "<h2>StroyCommute</h2>";
	if (!source.includes(heading))
		throw new Error(`${heading} not found in src/pkjs/index.js`);
	return source.replace(heading, `<h2>${TEST_NAME} (${revision})</h2>`);
}

// The store app saves its trail of recent events during startup only, to spare
// the flash, and ignores a later crash. The test app does both all session.
const WATCH_EDITS = [
	[
		'if ((stage === "ok" || stage === "exit") && trailSaved !== null) {',
		'if (stage === "exit" && trailSaved !== null) {',
	],
	[
		'if (previousSession === "boot" || previousSession === "ready") {',
		'if (previousSession && previousSession !== "exit") {',
	],
	["or closed while loading)", "or closed without Back)"],
];

/**
 * @param {string} source - src/embeddedjs/main.js.
 * @returns {string} The source reporting a crash at any time, not only during
 *   startup. Unchanged for code older than the saved trail (DIAG_TRAIL_KEY).
 */
function testWatchCode(source) {
	if (!source.includes("DIAG_TRAIL_KEY")) return source;
	return WATCH_EDITS.reduce((text, [from, to]) => {
		if (text.split(from).length !== 2)
			throw new Error(`Expected once in src/embeddedjs/main.js: ${from}`);
		return text.replace(from, to);
	}, source);
}

function build(project) {
	const git = (...args) =>
		execFileSync("git", ["-C", project, ...args], { encoding: "utf8" });
	const revision =
		git("rev-parse", "--short", "HEAD").trim() +
		(git("status", "--porcelain").trim() ? "+" : "");
	const copy = fs.mkdtempSync(path.join(os.tmpdir(), "stroycommute-test-"));
	try {
		// Tracked and new files, uncommitted changes included, ignored ones not.
		const files = git("ls-files", "-z", "-co", "--exclude-standard")
			.split("\0")
			.filter((file) => file && fs.existsSync(path.join(project, file)));
		for (const file of files)
			fs.cpSync(path.join(project, file), path.join(copy, file));

		const edit = (file, change) => {
			const full = path.join(copy, file);
			fs.writeFileSync(full, change(fs.readFileSync(full, "utf8")));
		};
		edit("package.json", (text) =>
			JSON.stringify(testPackage(JSON.parse(text)), null, "\t")
		);
		edit("src/embeddedjs/main.js", testWatchCode);
		edit("src/pkjs/index.js", (text) => testSettingsPage(text, revision));

		execFileSync("pebble", ["build"], { cwd: copy, stdio: "inherit" });

		const info = JSON.parse(
			fs.readFileSync(path.join(copy, "build", "appinfo.json"), "utf8")
		);
		if (info.uuid !== TEST_UUID)
			throw new Error(`Built with UUID ${info.uuid}, expected ${TEST_UUID}`);
		const pbw = fs
			.readdirSync(path.join(copy, "build"))
			.find((file) => file.endsWith(".pbw"));
		const out = path.join(project, "build", "StroyCommute-Test.pbw");
		fs.mkdirSync(path.dirname(out), { recursive: true });
		fs.copyFileSync(path.join(copy, "build", pbw), out);
		console.log(`${TEST_NAME} (${revision}): ${out}`);
	} finally {
		fs.rmSync(copy, { recursive: true, force: true });
	}
}

if (require.main === module)
	build(path.resolve(process.argv[2] || path.join(__dirname, "..")));

module.exports = { TEST_UUID, testPackage, testSettingsPage, testWatchCode };
