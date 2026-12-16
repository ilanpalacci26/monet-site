const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({channel: process.env.BROWSER || 'msedge'});
  try {
    const ctx = await browser.newContext();
    const errors = [];
    ctx.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    await ctx.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'board.test') {
        return route.fulfill({path: path.resolve('.' + (url.pathname === '/' ? '/index.html' : url.pathname))});
      }
      return route.fulfill({contentType:'application/javascript', body:`
        const statusBus = new BroadcastChannel('monet_status');
        window.supabase = {createClient: () => ({
          channel(name) {
            const bus = new BroadcastChannel(name);
            return {
              on(type, filter, fn) {
                if(type === 'presence') this.sync = fn;
                else bus.addEventListener('message', e => {
                  if (type !== 'broadcast' || filter.event === e.data.event) fn(e.data);
                });
                return this;
              },
              presenceState(){return {test:this.profile ? [this.profile] : []}},
              track(profile){this.profile = profile; this.sync();},
              subscribe(fn) { fn('SUBSCRIBED'); return this; },
              send(data) { bus.postMessage(data); return Promise.resolve('ok'); }
            };
          },
          from(table) {
            return {
              insert(row) { this.value = {...row,id:1}; return this; },
              update(row) { this.value = {...JSON.parse(localStorage[table])[0],...row}; return this; },
              delete() { this.value = null; return this; },
              eq() { return this; },
              upsert(row) { localStorage[table] = JSON.stringify([row]); return {}; },
              order(){return this},gt(){return this},range(){return this},
              select() {
                if ('value' in this) {
                  const r = this.value;
                  if (r) {
                    r.updated_at = new Date().toISOString();
                    if (table === 'monet_entries') {
                      r.created_at ||= r.updated_at;
                      r.expires_at = new Date(Date.parse(r.created_at)+r.hours*3600000).toISOString();
                    }
                    if (table === 'monet_bookings') r.ends_at = new Date(Date.parse(r.starts_at)+r.hours*3600000).toISOString();
                  }
                  localStorage[table] = JSON.stringify(this.value ? [this.value] : []);
                  statusBus.postMessage({});
                  return {data:[{id:1}]};
                }
                this.data = JSON.parse(localStorage[table] || '[]'); return this;
              }
            };
          }
        })};
      `});
    });
    const a = await ctx.newPage(), b = await ctx.newPage();
    await b.setViewportSize({width:375,height:760});
    for(const p of [a,b]) {
      p.setDefaultTimeout(4000);
      await p.goto('https://board.test/');
    }
    await a.waitForSelector('.monet-pill');
    assert(await a.locator('#book button').isDisabled());
    assert(await a.locator('main').isVisible());
    await a.click('[data-user=ilanp]');
    await b.click('[data-user=moshe]');
    assert.match(await a.textContent('#presence'),/Ilanp/);
    assert.equal(await a.locator('.user-btn').count(),3);
    assert.equal(await a.locator('[data-user=janos]').count(),0);
    assert.deepEqual(await a.locator('.hours-select').evaluateAll(ls=>ls.map(s=>s.value)),['6','6','6','6']);
    await a.locator('.hours-select').first().selectOption('3');
    await a.evaluate(()=>refreshEverything());
    await a.locator('.my-checkbox').first().click();
    await b.waitForSelector('.status-busy');
    const row = () => a.evaluate(()=>JSON.parse(localStorage.monet_entries)[0]);
    const first = await row();
    assert.equal(Date.parse(first.expires_at)-Date.parse(first.created_at),10800000);
    await a.locator('textarea').first().fill('draft');
    await a.waitForFunction(()=>findEntry('ilanp','use_monet1')?.comment === 'draft' && pending.size===0);
    assert.equal((await row()).expires_at,first.expires_at);
    await a.locator('.hours-select').first().selectOption('6');
    await a.waitForFunction(()=>findEntry('ilanp','use_monet1')?.hours===6 && pending.size===0);
    assert.equal(Date.parse((await row()).expires_at)-Date.parse(first.created_at),21600000);
    await a.fill('#message','<b>Monet 1?</b>');
    await a.click('#announce button');
    await b.waitForSelector('#inbox p');
    assert.equal(await b.textContent('#inbox p'),'<b>Monet 1?</b>');
    await a.waitForFunction(()=>document.querySelector('#delivery-status').textContent === 'Displayed on another tab.');
    assert.equal(await b.locator('#inbox b').count(),0);
    assert.equal(await b.evaluate(()=>document.documentElement.scrollWidth),375);
    await b.click('#inbox button');
    await b.locator('#queues button').first().click();
    await b.waitForSelector('#queues button:text("Leave")');
    await a.evaluate(()=>{
      const r = JSON.parse(localStorage.monet_entries)[0];
      r.expires_at = new Date(Date.now()+14*60000).toISOString();
      r.created_at = new Date(Date.parse(r.expires_at)-21600000).toISOString();
      localStorage.monet_entries = JSON.stringify([r]);
      return loadEntries();
    });
    await a.click('#inbox button:text("Extend")');
    await a.waitForFunction(()=>findEntry('ilanp','use_monet1')?.hours===8 && pending.size===0);
    await a.locator('.my-checkbox').first().click();
    await b.waitForSelector('.status-busy',{state:'detached'});
    await b.waitForSelector('#inbox p:text("is free")');
    await a.fill('#book input','2032-03-11T09:00');
    await a.click('#book button');
    await a.waitForSelector('#calendar button:text("Cancel")');
    await a.click('#calendar button');
    await a.waitForSelector('#calendar button',{state:'detached'});
    const visitor = await ctx.newPage();
    await visitor.goto('https://board.test/');
    await visitor.waitForSelector('#monet-status-bar .monet-pill');
    assert.equal(await visitor.locator('#login').count(),0);
    assert(await visitor.locator('main').isVisible());
    assert.equal(await visitor.locator('[data-user=moshe]').getAttribute('aria-pressed'),'true');
    await b.close();
    await visitor.close();
    await a.fill('#message','Only one tab');
    await a.click('#announce button');
    await a.waitForFunction(() => document.querySelector('#delivery-status').textContent.includes('no other tab'),
      {}, {timeout:8000});
    assert.deepEqual(errors,[]);
    console.log('Two tabs OK');
  } finally { await browser.close(); }
})();
