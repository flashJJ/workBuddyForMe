// P0 CI load guard: force every Playwright browser to be closed on abort.
// Import once at the top of any script that launches Playwright directly.
import { chromium } from 'playwright';

const browsers = new Set();
let handlersInstalled = false;

async function closeAllBrowsers() {
  const closing = [...browsers].map((browser) => Promise.resolve(browser.close()).catch(() => {}));
  browsers.clear();
  await Promise.all(closing);
}

function installHandlers() {
  if (handlersInstalled) return;
  handlersInstalled = true;
  process.once('SIGINT', () => { void closeAllBrowsers().finally(() => process.exit(130)); });
  process.once('SIGTERM', () => { void closeAllBrowsers().finally(() => process.exit(143)); });
  process.once('uncaughtException', (error) => {
    void closeAllBrowsers().finally(() => { console.error(error); process.exit(1); });
  });
  process.once('unhandledRejection', (error) => {
    void closeAllBrowsers().finally(() => { console.error(error); process.exit(1); });
  });
}

const originalLaunch = chromium.launch.bind(chromium);
chromium.launch = async (...args) => {
  const browser = await originalLaunch(...args);
  browsers.add(browser);
  browser.on?.('disconnected', () => browsers.delete(browser));
  installHandlers();
  return browser;
};

export { closeAllBrowsers };
