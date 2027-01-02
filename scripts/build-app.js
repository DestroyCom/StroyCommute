// Builds the app, in one of two versions:
//
//   node scripts/build-app.js [project folder]         -> build/StroyCommute.pbw
//   node scripts/build-app.js --test [project folder]  -> build/StroyCommute-Test.pbw
//
// - The appstore app records nothing about its use: the test-only code (error
//   journal, trail of recent events, Diagnostic settings) is removed before
//   building, and the build fails if any is left in the .pbw.
// - The test app keeps it, and has its own UUID and name so it installs next
//   to the appstore app instead of replacing it. The phone keeps settings per
//   UUID: TEST_UUID must never change, or every test build would start
//   unconfigured again.
//
// Code is marked in the sources (src/, config/index.html) with:
//   // <test-only> ... // </test-only>   whole lines, any comment style
//   some code; // test-only              that line
//   // release-only: some code;          commented out in the test app
//
// The build runs in a temporary copy, which a plain `pebble build` doesn't:
// that one gives the test code the appstore identity, never hand it out.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const TEST_UUID = "5daea657-e799-4537-a73f-838d8f9d4519";
// "Test" first: the watch menu cuts the name after about 14 characters.
const TEST_NAME = "Test StroyCommute";

const MARKED_FILES = [
	"src/embeddedjs/main.js",
	"src/pkjs/index.js",
	"config/index.html",
];
const TEST_ONLY_FILES = ["src/pkjs/diag.js", /^test\/diag.*\.test\.js$/];
const TEST_ONLY_MESSAGE_KEYS = ["diagText"];
// What the appstore app may still name: the keys older versions stored their
// journal under, to erase them.
const ERASED_KEYS = /stroycommuteDiag|diagLog|diagSession|diagTrail/g;
const TEST_ONLY_TRACES = /.{0,40}(?:diag|previousLaunch|btn down|test-only).{0,40}/i;

/** @returns {object} package.json's content with the test identity. */
function testPackage(pkg) {
	return {
		...pkg,
		displayName: TEST_NAME,
		pebble: { ...pkg.pebble, displayName: TEST_NAME, uuid: TEST_UUID },
	};
}

/** @returns {object} package.json's content without the test-only keys. */
function releasePackage(pkg) {
	const messageKeys = pkg.pebble.messageKeys.filter(
		(key) => !TEST_ONLY_MESSAGE_KEYS.includes(key)
	);
	return { ...pkg, pebble: { ...pkg.pebble, messageKeys } };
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

/** @returns {string} `source` as the appstore app has it (see the top). */
function releaseSource(source) {
	const kept = [];
	let inside = false;
	for (const line of source.split("\n")) {
		if (line.includes("</test-only>")) {
			if (!inside) throw new Error(`Unexpected: ${line.trim()}`);
			inside = false;
		} else if (line.includes("<test-only>")) {
			if (inside) throw new Error(`Nested: ${line.trim()}`);
			inside = true;
		} else if (!inside && !/\/\/ test-only\s*$/.test(line)) {
			kept.push(line.replace(/^(\s*)\/\/ release-only: /, "$1"));
		}
	}
	if (inside) throw new Error("<test-only> without its </test-only>");
	return kept.join("\n");
}

/** @returns {?string} The first trace of test-only code in `text`, if any. */
function testOnlyTrace(text) {
	const found = text.replace(ERASED_KEYS, "").match(TEST_ONLY_TRACES);
	return found && found[0];
}

function build(project, isTest) {
	const git = (...args) =>
		execFileSync("git", ["-C", project, ...args], { encoding: "utf8" });
	const revision =
		git("rev-parse", "--short", "HEAD").trim() +
		(git("status", "--porcelain").trim() ? "+" : "");
	const copy = fs.mkdtempSync(path.join(os.tmpdir(), "stroycommute-build-"));
	const edit = (file, change) => {
		const full = path.join(copy, file);
		fs.writeFileSync(full, change(fs.readFileSync(full, "utf8")));
	};
	const editPackage = (change) =>
		edit("package.json", (text) =>
			JSON.stringify(change(JSON.parse(text)), null, "\t")
		);
	const isTestOnly = (file) =>
		TEST_ONLY_FILES.some((f) => (f instanceof RegExp ? f.test(file) : f === file));
	try {
		// Tracked and new files, uncommitted changes included, ignored ones not.
		const files = git("ls-files", "-z", "-co", "--exclude-standard")
			.split("\0")
			.filter((file) => file && fs.existsSync(path.join(project, file)))
			.filter((file) => isTest || !isTestOnly(file));
		for (const file of files)
			fs.cpSync(path.join(project, file), path.join(copy, file));

		if (isTest) {
			editPackage(testPackage);
			edit("src/pkjs/index.js", (text) => testSettingsPage(text, revision));
		} else {
			editPackage(releasePackage);
			for (const file of MARKED_FILES) edit(file, releaseSource);
		}

		execFileSync("pebble", ["build"], { cwd: copy, stdio: "inherit" });
		if (!isTest) {
			// This code differs from the repo's: it gets its own test run (after
			// the build, which installs the npm packages).
			for (const args of [["--test"], ["scripts/check-config-script.js"]])
				execFileSync(process.execPath, args, { cwd: copy, stdio: "inherit" });
		}

		const pbw = path.join(
			copy,
			"build",
			fs.readdirSync(path.join(copy, "build")).find((f) => f.endsWith(".pbw"))
		);
		const unzip = (...args) =>
			execFileSync("unzip", ["-p", pbw, ...args], {
				encoding: "latin1",
				maxBuffer: 64 * 1024 * 1024,
			});
		const trace = testOnlyTrace(unzip());
		if (!isTest && trace)
			throw new Error(`Test-only code left in the .pbw: ${trace}`);
		const { uuid } = JSON.parse(unzip("appinfo.json"));
		if ((uuid === TEST_UUID) !== isTest) throw new Error(`Wrong UUID: ${uuid}`);

		const name = isTest ? "StroyCommute-Test.pbw" : "StroyCommute.pbw";
		const out = path.join(project, "build", name);
		fs.mkdirSync(path.dirname(out), { recursive: true });
		fs.copyFileSync(pbw, out);
		console.log(`${isTest ? TEST_NAME : "StroyCommute"} (${revision}): ${out}`);
	} finally {
		fs.rmSync(copy, { recursive: true, force: true });
	}
}

if (require.main === module) {
	const args = process.argv.slice(2);
	const folder = args.find((arg) => !arg.startsWith("--"));
	const unknown = args.find((arg) => arg.startsWith("--") && arg !== "--test");
	if (unknown) throw new Error(`Unknown option ${unknown}`);
	build(path.resolve(folder || path.join(__dirname, "..")), args.includes("--test"));
}

module.exports = {
	TEST_UUID,
	testPackage,
	testSettingsPage,
	releaseSource,
	testOnlyTrace,
};
