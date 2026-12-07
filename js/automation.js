// Whether the page is driven by a script (Playwright, Puppeteer, Selenium, a headless check) and not
// played by a person: the browser says so in navigator.webdriver. No browser or webpack needed:
// tests/unit/automation.test.mjs runs it in Node.

/**
 * @param {{ webdriver?: boolean }} [nav] the navigator to ask (tests pass their own)
 * @returns {boolean}
 */
export function isAutomated(nav = globalThis.navigator) {
    return !!nav && nav.webdriver === true;
}
