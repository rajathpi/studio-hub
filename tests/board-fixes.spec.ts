import { test, expect } from '@playwright/test';

// Board Studio: one check per fixed issue (#18–#40) and per new feature.
const ST = (page) => page.evaluate(() => (window as any).__board.state);
const SEL = (page) => page.evaluate(() => { const B = (window as any).__board.state, s = (window as any).__board.selection(); return [...s.nodes].map((id) => B.nodes.find((n) => n.id === id)?.title); });
async function open(page, boards: Record<string, any> | null = null, current?: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/board-studio.html');
  await page.evaluate(([b, c]) => {
    localStorage.clear();
    const ex = (window as any).__board.examples;
    const boards = b || { 'Online shop checkout': ex['Online shop checkout'] };
    localStorage.setItem('board-studio-v1', JSON.stringify({ current: c || Object.keys(boards)[0], boards }));
  }, [boards, current]);
  await page.reload(); await page.waitForTimeout(350);
}
const empty = { nodes: [], edges: [], groups: [] };
async function chain(page, text) { await page.keyboard.press('/'); await page.keyboard.type(text); await page.keyboard.press('Enter'); }
const pick = (page, title) => page.evaluate((t) => { const B = (window as any).__board.state; (window as any).__board.select([B.nodes.find((n) => n.title === t).id]); }, title);
const node = async (page, title) => (await ST(page)).nodes.find((n) => n.title === title);

test('#18 0 fits the view and never changes the selected block', async ({ page }) => {
  await open(page);
  await pick(page, 'Orders');
  await page.evaluate(() => { (window as any).__board.view().k = 2.5; });
  await page.keyboard.press('0');
  expect((await node(page, 'Orders')).type).toBe('service');
  expect(await page.evaluate(() => (window as any).__board.view().k)).toBeLessThan(2.5);
});

test('#19 deleting the block you connect from leaves no orphan arrow', async ({ page }) => {
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await open(page);
  await pick(page, 'Orders');
  for (const k of ['c', 'ArrowRight', 'ArrowLeft', 'Delete', 'ArrowRight', 'Enter', 'a']) await page.keyboard.press(k);
  const s = await ST(page), ids = new Set(s.nodes.map((n) => n.id));
  expect(s.edges.every((e) => ids.has(e.a) && ids.has(e.b))).toBe(true);
  expect(errs).toEqual([]);
});

test('#20 a failed save says so; two tabs keep each other\'s boards', async ({ page, context }) => {
  const ex = { A: empty, B: empty };
  await open(page, ex, 'A');
  const p2 = await context.newPage(); await p2.setViewportSize({ width: 1440, height: 900 });
  await p2.goto('/board-studio.html'); await p2.waitForTimeout(300);
  await page.keyboard.press('n'); await page.keyboard.type('From tab one'); await page.keyboard.press('Enter');
  await p2.keyboard.press(']'); // tab two goes to board B
  await p2.keyboard.press('n'); await p2.keyboard.type('From tab two'); await p2.keyboard.press('Enter');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('board-studio-v1')).boards);
  expect(stored.A.nodes.map((n) => n.title)).toContain('From tab one');
  expect(stored.B.nodes.map((n) => n.title)).toContain('From tab two');
  // storage that refuses writes
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); }; });
  await page.keyboard.press('Escape'); await page.keyboard.press('n'); await page.keyboard.type('Lost?'); await page.keyboard.press('Enter');
  await expect(page.locator('#warn')).toBeVisible();
  await expect(page.locator('#warn')).toContainText("Couldn't save");
});

test('#21 a broken board file is refused and never stored', async ({ page }) => {
  await open(page);
  page.once('dialog', (d) => d.accept());
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#openBtn')]);
  await fc.setFiles({ name: 'bad.board.json', mimeType: 'application/json', buffer: Buffer.from('{"nodes":[null,5,"x"],"edges":[],"groups":[]}') });
  await page.waitForTimeout(300);
  const names = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('board-studio-v1')).boards));
  expect(names).toEqual(['Online shop checkout']);
  // a stored board missing its lists still loads
  await page.evaluate(() => localStorage.setItem('board-studio-v1', JSON.stringify({ current: 'x', boards: { x: { nodes: [{ id: 'a', type: 'service', title: 'Alone', x: 0, y: 0 }], edges: [{ id: 'e', a: 'a', b: 'gone' }] } } })));
  await page.reload(); await page.waitForTimeout(300);
  const s = await ST(page);
  expect(s.nodes.length).toBe(1); expect(s.edges.length).toBe(0); expect(s.groups).toEqual([]);
});

test('#22 a huge board exports PNG at a smaller scale instead of failing silently', async ({ page }) => {
  const nodes = []; for (let i = 0; i < 40; i++) for (let j = 0; j < 25; j++) nodes.push({ id: `n${i}_${j}`, type: 'service', title: `B ${i}.${j}`, x: i * 260, y: j * 200 });
  await open(page, { Big: { nodes, edges: [], groups: [] } });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.keyboard.press('Control+e')]);
  expect(dl.suggestedFilename()).toBe('Big.png');
});

test('#23 after the dropdown, arrow keys move between blocks', async ({ page }) => {
  const ex = await page.goto('/board-studio.html').then(() => page.evaluate(() => (window as any).__board.examples));
  await open(page, { One: ex['Chat app'], Two: ex['Photo upload'] });
  await page.selectOption('#boardSel', 'Two');
  await page.keyboard.press('ArrowDown');
  expect(await page.inputValue('#boardSel')).toBe('Two');
  expect((await SEL(page)).length).toBe(1);
});

test('#24 board names: blank refused, taken name numbered, order kept, Å Ä Ö kept in files', async ({ page }) => {
  await open(page, { First: empty, Second: empty, Third: empty }, 'Second');
  page.once('dialog', (d) => d.accept('   ')); await page.click('#newBtn');
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('board-studio-v1')).boards))).toEqual(['First', 'Second', 'Third']);
  page.once('dialog', (d) => d.accept('Third')); await page.click('#renBtn');
  expect(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('board-studio-v1')).boards))).toEqual(['First', 'Third 2', 'Third']);
  page.once('dialog', (d) => d.accept('Översikt Göteborg')); await page.click('#renBtn');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  expect(dl.suggestedFilename()).toBe('Översikt-Göteborg.board.json');
});

test('#25 one action is one undo step; undo survives switching boards', async ({ page }) => {
  await open(page, { A: { nodes: [{ id: 'a', type: 'service', title: 'Start', x: 0, y: 0 }], edges: [], groups: [] }, B: empty }, 'A');
  await pick(page, 'Start');
  await page.keyboard.press('Tab'); await page.keyboard.type('Next'); await page.keyboard.press('Enter');
  expect((await ST(page)).nodes.length).toBe(2);
  await page.keyboard.press('Control+z');
  expect((await ST(page)).nodes.length).toBe(1);
  await page.keyboard.press('Control+y');
  await pick(page, 'Next'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); // no change, no step
  await page.keyboard.press(']'); await page.keyboard.press('[');
  await page.keyboard.press('Control+z');
  expect((await ST(page)).nodes.length, 'undo still works after switching boards').toBe(1);
});

test('#26 empty space inside a frame pans; a block dragged out leaves its frame', async ({ page }) => {
  await open(page);
  const s0 = await ST(page), before = s0.nodes.map((n) => [n.x, n.y]);
  const fr = await page.locator('#world rect[stroke-dasharray="5 5"]').first().boundingBox();
  await page.mouse.move(fr.x + fr.width - 12, fr.y + fr.height - 12); await page.mouse.down();
  await page.mouse.move(fr.x + fr.width - 112, fr.y + fr.height - 62, { steps: 5 }); await page.mouse.up();
  expect((await ST(page)).nodes.map((n) => [n.x, n.y]), 'blocks did not move').toEqual(before);
  // drag Email far below: it leaves "Shop backend"
  const email = await page.locator(`#world [data-node="n8"] rect`).boundingBox();
  await page.mouse.move(email.x + 20, email.y + 20); await page.mouse.down();
  await page.mouse.move(email.x + 20, email.y + 420, { steps: 6 }); await page.mouse.up();
  expect((await ST(page)).groups[0].members).not.toContain('n8');
});

test('#27 the chain box reads => → <- labels without spaces and |x| after a space', async ({ page }) => {
  await open(page, { Empty: empty });
  await chain(page, 'User => API');
  await chain(page, 'API → Orders');
  await chain(page, 'Orders->Payments: charge');
  await chain(page, 'Payments -> |refund| Bank');
  await chain(page, 'Mail <- Orders');
  const s = await ST(page), t = (id) => s.nodes.find((n) => n.id === id).title, edges = s.edges.map((e) => `${t(e.a)}>${t(e.b)}${e.label ? ':' + e.label : ''}`);
  expect(s.nodes.map((n) => n.title).sort()).toEqual(['API', 'Bank', 'Mail', 'Orders', 'Payments', 'User']);
  expect(edges).toEqual(expect.arrayContaining(['User>API', 'API>Orders', 'Orders>Payments:charge', 'Payments>Bank:refund', 'Orders>Mail']));
  // re-typing a link updates it; the reverse link makes it two-way
  await chain(page, 'User -->|login| API'); await chain(page, 'Orders -> API');
  const s2 = await ST(page), id = (n) => s2.nodes.find((q) => q.title === n).id;
  const ua = s2.edges.find((e) => e.a === id('User') && e.b === id('API')), ao = s2.edges.filter((e) => [e.a, e.b].includes(id('API')) && [e.a, e.b].includes(id('Orders')));
  expect(ua.dashed && ua.label === 'login').toBe(true);
  expect(ao.length === 1 && ao[0].two).toBe(true);
});

test('#28 chains extend beside the blocks they connect to, and A -> X -> B inserts X', async ({ page }) => {
  await open(page);
  const pay = await node(page, 'Payments');
  await chain(page, 'Payments -> Fraud check');
  const f = await node(page, 'Fraud check');
  expect(Math.abs(f.y - pay.y), 'same row area as Payments').toBeLessThan(260);
  expect(f.x).toBeGreaterThan(pay.x);
  await chain(page, 'Orders -> Stock -> Payments');
  const s = await ST(page), id = (n) => s.nodes.find((q) => q.title === n).id;
  expect(s.edges.some((e) => e.a === id('Orders') && e.b === id('Payments')), 'old Orders→Payments arrow replaced').toBe(false);
  // N with nothing selected never lands on top of a block
  await page.keyboard.press('Escape'); await page.keyboard.press('0'); await page.keyboard.press('n'); await page.keyboard.type('Loose'); await page.keyboard.press('Enter');
  const s3 = await ST(page), L = s3.nodes.find((n) => n.title === 'Loose');
  expect(s3.nodes.filter((n) => n !== L).every((n) => Math.abs(n.x - L.x) > 100 || Math.abs(n.y - L.y) > 50)).toBe(true);
});

test('#29 the type follows the last word, renames re-guess, #tags force it', async ({ page }) => {
  await open(page, { Empty: empty });
  const g = (t) => page.evaluate((t) => (window as any).__board.guessType(t), t);
  expect(await g('user service')).toBe('service');
  expect(await g('admin dashboard')).toBe('board');
  expect(await g('Customer portal')).toBe('board');
  expect(await g('Kafka topic')).toBe('queue');
  expect(await g('Stripe')).toBe('external');
  expect(await g('Mobile app')).toBe('mobile');
  expect(await g('Ranking model')).toBe('model');
  await chain(page, 'Postgres -> Stripe #db // payments');
  expect((await node(page, 'Postgres')).type).toBe('database');
  expect((await node(page, 'Stripe')).type, '#db tag wins').toBe('database');
  expect((await node(page, 'Stripe')).sub).toBe('payments');
  await pick(page, 'Postgres'); await page.keyboard.press('Enter'); await page.keyboard.press('Control+a'); await page.keyboard.type('Billing'); await page.keyboard.press('Enter');
  expect((await node(page, 'Billing')).type, 'renamed to a name with no type word: back to service').toBe('service');
});

test('#30 new types and highlight', async ({ page }) => {
  await open(page, { Empty: empty });
  await chain(page, 'Clicks #dataset -> Ranker #model -> iOS app #mobile -> Okta #ext');
  const s = await ST(page);
  expect(s.nodes.map((n) => n.type)).toEqual(['dataset', 'model', 'mobile', 'external']);
  await pick(page, 'Ranker'); await page.keyboard.press('h');
  expect((await node(page, 'Ranker')).hl).toBe(true);
  await page.keyboard.press('8');
  expect((await node(page, 'Ranker')).type, 'key 8 = External').toBe('external');
});

test('#31 Shift+drag selects an area', async ({ page }) => {
  await open(page);
  const a = await page.locator('#world [data-node="n3"] rect').boundingBox(), b = await page.locator('#world [data-node="n7"] rect').boundingBox();
  await page.keyboard.down('Shift');
  // from below-right of Order placed up to above-left of Orders (the frame's label sits at its top-left)
  await page.mouse.move(b.x + b.width + 20, b.y + b.height + 15); await page.mouse.down(); await page.mouse.move(a.x - 6, a.y - 6, { steps: 6 }); await page.mouse.up();
  await page.keyboard.up('Shift');
  expect((await SEL(page)).sort()).toEqual(['Order placed', 'Orders', 'Orders DB', 'Payments']);
});

test('#32 T lines blocks up with even gaps; Ctrl+Shift+arrow aligns edges', async ({ page }) => {
  await open(page, { T: { nodes: [{ id: 'a', type: 'service', title: 'One', x: 0, y: 0 }, { id: 'b', type: 'service', title: 'Two', x: 300, y: 37 }, { id: 'c', type: 'service', title: 'Three', x: 520, y: -21 }], edges: [], groups: [] } });
  await page.keyboard.press('Control+a'); await page.keyboard.press('t');
  const s = await ST(page);
  expect(new Set(s.nodes.map((n) => n.y)).size, 'one row').toBe(1);
  await page.keyboard.press('Control+Shift+ArrowUp'); // already aligned: stays one row
  expect(new Set((await ST(page)).nodes.map((n) => n.y)).size).toBe(1);
  await page.keyboard.press('Shift+t');
  expect(new Set((await ST(page)).nodes.map((n) => n.x)).size, 'one column').toBe(1);
});

test('#33 #34 Shift+arrows pan with nothing selected; a 500-block board stays quick', async ({ page }) => {
  const nodes = [], edges = [];
  for (let i = 0; i < 500; i++) nodes.push({ id: 'n' + i, type: 'service', title: 'Block ' + i, x: (i % 25) * 260, y: Math.floor(i / 25) * 160 });
  for (let i = 1; i < 500; i++) edges.push({ id: 'e' + i, a: 'n' + (i - 1), b: 'n' + i });
  await open(page, { Big: { nodes, edges, groups: [] } });
  await page.keyboard.press('Escape');
  const x0 = await page.evaluate(() => (window as any).__board.view().x);
  await page.keyboard.press('Shift+ArrowRight'); await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).__board.view().x)).toBeLessThan(x0 - 100);
  await page.keyboard.press('ArrowRight');
  const ms = await page.evaluate(() => { const t = performance.now(); for (let i = 0; i < 20; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); return (performance.now() - t) / 20; });
  expect(ms, `arrow key at 500 blocks took ${ms.toFixed(1)} ms`).toBeLessThan(34);
});

test('#35 long titles wrap instead of growing wide', async ({ page }) => {
  await open(page, { Empty: empty });
  await chain(page, 'Authentication and session service for every customer facing application');
  const r = await page.locator('#world [data-node] rect').first().boundingBox(), k = await page.evaluate(() => (window as any).__board.view().k);
  expect(r.width / k).toBeLessThan(300);
  expect(r.height / k).toBeGreaterThan(60);
});

test('#36 Keys dialog is a dialog and Tab stays inside it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('?');
  expect(await page.getAttribute('#help', 'role')).toBe('dialog');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement.closest('#help'))).toBe(true);
  await page.keyboard.press('Escape');
  expect(await page.isVisible('#help')).toBe(false);
});

test('#37 a share link opens a copy of the board; backups hold every board', async ({ page, context }) => {
  await open(page);
  const url = await page.evaluate(async () => (window as any).__board.linkFor((window as any).__board.state, 'Shop'));
  const p2 = await context.newPage(); await p2.goto(url); await p2.waitForTimeout(600);
  expect(await p2.inputValue('#boardSel')).toBe('Shop (shared)');
  expect((await ST(p2)).nodes.length).toBe(8);
  expect(p2.url()).not.toContain('#b=');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+Shift+s')]);
  expect(dl.suggestedFilename()).toMatch(/^board-studio-backup-.*\.json$/);
});

test('#38 Ctrl+F finds a block by part of its name; #db selects every database', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Control+f'); await page.keyboard.type('paym'); await page.keyboard.press('Enter');
  expect(await SEL(page)).toEqual(['Payments']);
  await page.keyboard.press('Control+f'); await page.keyboard.type('ordrs db'); await page.keyboard.press('Enter');
  expect(await SEL(page)).toEqual(['Orders DB']);
  await page.keyboard.press('Control+f'); await page.keyboard.type('#db'); await page.keyboard.press('Enter');
  expect(await SEL(page)).toEqual(['Orders DB']);
  await page.keyboard.press('Control+a'); await page.keyboard.press('Enter');
  await expect(page.locator('#toast')).toBeVisible(); // "works on one block"
});

test('#39 speed round: clock, key count, done when the board matches', async ({ page }) => {
  await open(page);
  await page.evaluate(() => (window as any).__board.startRace('Tiny', { nodes: [{ id: 'a', type: 'person', title: 'User', x: 0, y: 0 }, { id: 'b', type: 'gateway', title: 'API', x: 200, y: 0 }], edges: [{ id: 'e', a: 'a', b: 'b', label: 'login' }], groups: [] }));
  await expect(page.locator('#target')).toBeVisible();
  await chain(page, 'User -> API : login');
  await page.waitForTimeout(250);
  const r = await page.evaluate(() => (window as any).__board.race());
  expect(r.done).toBeGreaterThan(0);
  expect(r.keys).toBeGreaterThan(15);
  await expect(page.locator('#racebar')).toHaveClass(/done/);
  const best = await page.evaluate(() => JSON.parse(localStorage.getItem('board-studio-races')).Tiny[0]);
  expect(best.keys).toBe(r.keys);
  await page.keyboard.press('Alt+c'); await expect(page.locator('#racepick')).toBeVisible();
  await expect(page.locator('#raceList')).toContainText('Photo upload');
});

test('#40 Esc keeps a typed name; IME Enter does not close the editor', async ({ page }) => {
  await open(page);
  await pick(page, 'Orders');
  await page.keyboard.press('Tab'); await page.keyboard.type('Half typed'); await page.keyboard.press('Escape');
  expect(await node(page, 'Half typed')).toBeTruthy();
  await page.keyboard.press('Enter');
  await page.evaluate(() => document.getElementById('edit').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
  expect(await page.isVisible('#edit')).toBe(true);
});

test('cheat sheet page renders every section', async ({ page }) => {
  await page.goto('/board-studio.html?cheatsheet');
  const heads = await page.locator('#cheat h3').allTextContents();
  expect(heads).toEqual(['Build', 'Move around', 'Connect & group', 'Tidy', 'Boards & files']);
});
