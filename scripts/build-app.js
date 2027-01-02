// Builds the app, in one of two versions:
//
//   node scripts/build-app.js [project folder]         -> build/StroyCommute.pbw
//   node scripts/build-app.js --test [project folder]  -> build/StroyCommute-Test.pbw
//
// - The appstore app has the Diagnostic settings, so users can send an error
//   report: errors, and launches cut short, with the last events before them.
//   The test-only code is removed before building, and the build fails if it
//   is still in the .pbw.
// - The test app keeps that code: it follows events until the app is closed,
//   to report crashes long after startup too. It has its own UUID and name,
//   so it installs next to the appstore app instead of replacing it. The
//   phone keeps settings per UUID: TEST_UUID must never change, or every test
//   build would start unconfigured again.
//
// Test-only code is marked in MARKED_FILES with:
//   // <test-only> ... // </test-only>   whole lines
//   some code; // test-only              that line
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

const MARKED_FILES = ["src/embeddedjs/main.js"];
// Tests of the test-only code.
const TEST_ONLY_TESTS = "test/whole-session.test.js";
// A string of the test-only code, as found in a built .pbw.
const TEST_ONLY_TRACE = "closed without Back";

/** @returns {object} package.json's content with the test identity. */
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
			kept.push(line);
		}
	}
	if (inside) throw new Error("<test-only> without its </test-only>");
	return kept.join("\n");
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
	try {
		// Tracked and new files, uncommitted changes included, ignored ones not.
		const files = git("ls-files", "-z", "-co", "--exclude-standard")
			.split("\0")
			.filter((file) => file && fs.existsSync(path.join(project, file)))
			.filter((file) => isTest || file !== TEST_ONLY_TESTS);
		for (const file of files)
			fs.cpSync(path.join(project, file), path.join(copy, file));

		if (isTest) {
			edit("package.json", (text) =>
				JSON.stringify(testPackage(JSON.parse(text)), null, "\t")
			);
			edit("src/pkjs/index.js", (text) => testSettingsPage(text, revision));
		} else {
			for (const file of MARKED_FILES) edit(file, releaseSource);
		}

		execFileSync("pebble", ["build"], { cwd: copy, stdio: "inherit" });
		if (!isTest) {
			// This code differs from the repo's: it gets its own test run (after
			// the build, which installs the npm packages).
			execFileSync(process.execPath, ["--test"], { cwd: copy, stdio: "inherit" });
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
		if (unzip().includes(TEST_ONLY_TRACE) !== isTest)
			throw new Error(`Test-only code ${isTest ? "missing from" : "left in"} the .pbw`);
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
};
