// Ephemeral capture script (removed after this session): the session cookie comes from a real POST /auth/login
// (already performed; the token is valid for 8h). The local API may be down — the session guard fails open and the
// rendered layout is captured either way; live data placeholders are expected when the API is offline.
import { chromium } from 'playwright-core';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const token = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiI4ZWVhYWVjOC1mOWE0LTRiNzctYjJiZC0yOGFlODVjZTEyY2IiLCJ0ZW5hbnRJZCI6IjE1ZGE5YmI4LTJhYTAtNDkzNS05NGE1LTc2MjA0YWNmYjcxMyIsInVuaXRJZCI6bnVsbCwicm9sZSI6IkFETUlOIiwiYXV0aFZlcnNpb24iOjAsImNsaWVudCI6IkFQSSIsImlhdCI6MTc5Nzg2MDA5OSwiZXhwIjoxNzk3ODg4ODk5LCJpc3MiOiJybS1yZXN0YXVyYW50LWFwaSJ9.zSYAS6xSpGNhEFQ2gYFFStnRa4qnH4BQI5N0I9FuBCU';
const user = { id: '8eeaaec8-f9a4-4b77-b2bd-28ae85ce12cb', name: 'Operador Dev', email: 'operador@example.com', role: 'ADMIN', tenantId: '15da9bb8-2aa0-4935-94a5-76204acfb713', unitId: null, mustChangePassword: false };

const browser = await chromium.launch({ headless: true, executablePath: edge });
const context = await browser.newContext({ viewport: { width: 1680, height: 1050 } });
await context.addCookies([{ name: 'rm_restaurant_token', value: token, url: 'http://localhost:3000' }]);
const page = await context.newPage();
await page.addInitScript(session => {
  localStorage.setItem('rm_restaurant_user', JSON.stringify(session.user));
  localStorage.setItem('rm_restaurant_token', session.accessToken);
}, { accessToken: token, user });

const shot = async (path, file) => {
  await page.goto(`http://localhost:3000${path}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(10000);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`OK ${path}`);
};

await shot('/integrations', 'captura-integracoes.png');
await browser.close();
console.log('CAPTURES_OK');

