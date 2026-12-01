const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const WEBSITE = process.argv[2];
const CONDITION = process.argv[3];
const TRIAL = process.argv[4] || "1";

const INITIAL_WAIT_MS = 10000;
const AFTER_CONSENT_WAIT_MS = 10000;
const AFTER_BROWSING_WAIT_MS = 10000;
const RETURN_WAIT_MS = 10000;

if (!WEBSITE || !["accept", "reject"].includes(CONDITION)) {
    console.log("Usage: node persistence.js <website> <accept/reject> <trial>");
    process.exit(1);
}

let parsedURL;

try {
    parsedURL = new URL(WEBSITE);

    if (!["http:", "https:"].includes(parsedURL.protocol)) {
        throw new Error("Invalid protocol");
    }
} catch {
    console.log("Invalid website URL.");
    process.exit(1);
}

if (!/^[a-zA-Z0-9_-]+$/.test(TRIAL)) {
    console.log("Invalid trial number.");
    process.exit(1);
}

const hostname = parsedURL.hostname.replace(/^www\./, "");

const resultDirectory = path.join(
    "persistence-results",
    hostname,
    "chrome",
    CONDITION,
    `trial-${TRIAL}`
);

const profileDirectory = path.resolve(
    "browser-profiles",
    hostname,
    CONDITION,
    `trial-${TRIAL}`
);

if (fs.existsSync(resultDirectory) ||
    fs.existsSync(profileDirectory)) {
    console.log("Trial already exists. Use another trial number.");
    process.exit(1);
}

fs.mkdirSync(resultDirectory, { recursive: true });
fs.mkdirSync(profileDirectory, { recursive: true });

function ask(message) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    return new Promise(resolve => {
        rl.question(message, answer => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

function saveJSON(filename, data) {
    fs.writeFileSync(
        path.join(resultDirectory, filename),
        JSON.stringify(data, null, 2)
    );
}

function cookieKey(cookie) {
    return JSON.stringify([
        cookie.name,
        cookie.domain,
        cookie.path,
        cookie.partitionKey || null
    ]);
}

function compareCookies(before, after) {
    const beforeMap = new Map(
        before.map(cookie => [cookieKey(cookie), cookie])
    );

    const afterMap = new Map(
        after.map(cookie => [cookieKey(cookie), cookie])
    );

    const added = after.filter(
        cookie => !beforeMap.has(cookieKey(cookie))
    );

    const removed = before.filter(
        cookie => !afterMap.has(cookieKey(cookie))
    );

    const retained = after.filter(
        cookie => beforeMap.has(cookieKey(cookie))
    );

    return {
        added: added.length,
        removed: removed.length,
        retained: retained.length,
        addedCookies: added.map(cookie => cookie.name),
        removedCookies: removed.map(cookie => cookie.name)
    };
}

(async () => {
    let context;
    let page;

    const checkpoints = [];
    const errors = [];
    const startTime = new Date().toISOString();

    let requestCount = 0;

    async function openBrowser() {
        context = await chromium.launchPersistentContext(
            profileDirectory,
            {
                channel: "chrome",
                headless: false
            }
        );

        context.on("request", () => {
            requestCount++;
        });

        page = context.pages()[0] || await context.newPage();

        await page.goto(WEBSITE, {
            waitUntil: "domcontentloaded",
            timeout: 60000
        });
    }

    async function saveSnapshot(label) {
        const cookies = await context.cookies();

        saveJSON(`${label}-cookies.json`, cookies);

        try {
            const storage = await page.evaluate(() => ({
                localStorage: Object.fromEntries(
                    Object.entries(localStorage)
                ),
                sessionStorage: Object.fromEntries(
                    Object.entries(sessionStorage)
                )
            }));

            saveJSON(`${label}-storage.json`, storage);
        } catch (error) {
            errors.push(`${label} storage: ${error.message}`);
        }

        try {
            await page.screenshot({
                path: path.join(resultDirectory, `${label}.png`),
                fullPage: false,
                timeout: 10000
            });
        } catch (error) {
            errors.push(`${label} screenshot: ${error.message}`);
        }

        checkpoints.push({
            label: label,
            timestamp: new Date().toISOString(),
            cookieCount: cookies.length,
            requestCountSoFar: requestCount
        });

        console.log(`${label}: ${cookies.length} cookies`);

        return cookies;
    }

    try {
        console.log("\nCOOKIE CONSENT PERSISTENCE EXPERIMENT");
        console.log(`Website: ${WEBSITE}`);
        console.log(`Condition: ${CONDITION}`);
        console.log(`Trial: ${TRIAL}`);

        console.log("\nVISIT 1: INITIAL VISIT");

        await openBrowser();

        console.log("Waiting 10 seconds...");

        await page.waitForTimeout(INITIAL_WAIT_MS);

        const beforeCookies = await saveSnapshot(
            "before-consent"
        );

        console.log(`\nPlease ${CONDITION} cookies.`);

        await ask("Press ENTER after making your choice: ");

        console.log("Waiting 10 seconds...");

        await page.waitForTimeout(AFTER_CONSENT_WAIT_MS);

        console.log("\nYou may now browse the website.");

        await ask("Press ENTER when you are finished browsing: ");

        console.log("Waiting 10 seconds...");

        await page.waitForTimeout(AFTER_BROWSING_WAIT_MS);

        const afterCookies = await saveSnapshot(
            "after-consent"
        );

        console.log("\nClosing Chrome...");

        await context.close();
        context = null;

        console.log("Browser profile saved.");

        console.log("\nVISIT 2: RETURNING VISIT");

        await openBrowser();

        console.log("Waiting 10 seconds...");

        await page.waitForTimeout(RETURN_WAIT_MS);

        const returningCookies = await saveSnapshot(
            "returning-visit"
        );

        console.log("\nDo not accept or reject cookies again.");

        const bannerAnswer = await ask(
            "Did the cookie banner reappear? (yes/no/unknown): "
        );

        const banner = bannerAnswer.toLowerCase();

        const comparison = compareCookies(
            afterCookies,
            returningCookies
        );

        const metadata = {
            website: WEBSITE,
            browser: "Chrome",
            condition: CONDITION,
            trial: TRIAL,
            startTime: startTime,
            endTime: new Date().toISOString(),
            requestCount: requestCount,
            cookieCount: returningCookies.length,

            beforeConsent: beforeCookies.length,
            afterConsent: afterCookies.length,
            returningVisit: returningCookies.length,

            cookieBannerReappeared:
                banner === "yes" ? true :
                banner === "no" ? false : null,

            cookieComparison: comparison,

            waitTimesMs: {
                initial: INITIAL_WAIT_MS,
                afterConsent: AFTER_CONSENT_WAIT_MS,
                afterBrowsing: AFTER_BROWSING_WAIT_MS,
                returningVisit: RETURN_WAIT_MS
            },

            checkpoints: checkpoints,
            errors: errors
        };

        saveJSON("metadata.json", metadata);

        console.log("\n================================");
        console.log("EXPERIMENT COMPLETE");
        console.log("================================");

        console.log(`Before consent: ${beforeCookies.length}`);
        console.log(`After consent: ${afterCookies.length}`);
        console.log(`Returning visit: ${returningCookies.length}`);

        console.log(`Cookies added: ${comparison.added}`);
        console.log(`Cookies removed: ${comparison.removed}`);
        console.log(`Cookies retained: ${comparison.retained}`);

        console.log(`Banner reappeared: ${banner}`);

        console.log(`\nResults saved to: ${resultDirectory}`);

    } catch (error) {
        console.log("Experiment failed:");
        console.log(error.message);
        process.exitCode = 1;

    } finally {
        if (context) {
            await context.close().catch(() => {});
        }

        console.log("\nChrome closed.");
    }
})();