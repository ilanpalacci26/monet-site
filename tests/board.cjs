const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({channel: process.env.BROWSER || 'msedge'});
  try {
    const ctx = await browser.newContext();
    const errors = [];
    await ctx.addInitScript(() => {
      let currentSubscription;
      const subscription = {
        endpoint:'https://fcm.googleapis.com/fcm/send/test',
        toJSON() { return {endpoint:this.endpoint,keys:{p256dh:'test',auth:'test'}}; },
        async unsubscribe() { currentSubscription=null; return true; }
      };
      const registration = {pushManager:{
        getSubscription:async()=>currentSubscription,
        subscribe:async()=>currentSubscription=subscription
      }};
      Object.defineProperty(navigator,'serviceWorker',{value:{
        register:async()=>registration,ready:Promise.resolve(registration)
      }});
    });
    ctx.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    await ctx.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/.netlify/functions/monet-chat') {
        if (route.request().method() === 'GET') return route.fulfill({json:{publicKey:'AQI'}});
        const data = route.request().postDataJSON();
        if (data.action === 'message') {
          const row = {id:Date.now(),user_name:data.user,message:data.message,created_at:new Date().toISOString()};
          await ctx.pages()[0].evaluate(item=>{
            const rows=JSON.parse(localStorage.monet_messages || '[]');
            localStorage.monet_messages=JSON.stringify([...rows,item]);
            statusBus.postMessage({});
          },row);
          return route.fulfill({json:{message:row}});
        }
        return route.fulfill({json:{ok:true}});
      }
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
              upsert(row) {
                this.value = {...row,published_at:new Date().toISOString()};
                return this;
              },
              maybeSingle() { return {data:this.data?.[0] || null}; },
              single() { return {data:JSON.parse(localStorage[table])[0]}; },
              order(){return this},gt(){return this},range(){return this},limit(){return this},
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
                  this.data = [{id:1}];
                  return this;
                }
                this.data = JSON.parse(localStorage[table] || '[]');
                if (table === 'monet_usage_history') {
                  this.data = JSON.parse(localStorage.monet_bookings || '[]').map(row=>({
                    ...row,started_at:row.starts_at,planned_end:row.ends_at,source:'booking'
                  }));
                }
                return this;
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
    await a.locator('.calendar-day').nth(1).locator('.calendar-slot:enabled').first().click();
    assert(await a.locator('#book button').isDisabled());
    await a.keyboard.press('Escape');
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
    await b.waitForSelector('#calendar .calendar-event.active',{state:'attached'});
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
    await b.waitForSelector('#announcement-banner');
    assert.match(await b.textContent('#chat-messages'),/<b>Monet 1\?<\/b>/);
    assert.equal(await a.locator('.chat-message').count(),1);
    await a.fill('#message','Second message');
    await a.click('#announce button');
    await b.waitForFunction(()=>document.querySelectorAll('.chat-message').length===2);
    await b.click('#push-toggle');
    await b.waitForSelector('#push-toggle:text("Disable")');
    await b.click('#push-toggle');
    await b.waitForSelector('#push-toggle:text("Enable")');
    assert.equal(await b.locator('#announcement-banner b').count(),0);
    assert.equal(await b.evaluate(()=>document.documentElement.scrollWidth),375);
    await b.reload();
    assert.match(await b.textContent('#chat-messages'),/<b>Monet 1\?<\/b>/);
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
    assert.equal(await a.locator('.calendar-day').count(),2);
    await a.locator('.calendar-day').nth(1).locator('button.calendar-slot:enabled').first().click();
    assert(await a.locator('#reservation').isVisible());
    assert.equal(await a.locator('#book [name=hours]').inputValue(),'6');
    await a.click('#book button');
    const booking = a.locator('#calendar .calendar-event.booked');
    await booking.waitFor({state:'attached'});
    assert.match(await a.textContent('#history'),/Reserved/);
    await a.evaluate(()=>{
      const row = JSON.parse(localStorage.monet_bookings)[0];
      row.starts_at = new Date(Date.now()-60000).toISOString();
      row.ends_at = new Date(Date.now()+21540000).toISOString();
      localStorage.monet_bookings = JSON.stringify([row]);
      return loadEntries();
    });
    await a.waitForSelector('#monet-status-bar .status-busy');
    assert.match(await a.textContent('#history'),/In use \(reservation\)/);
    const inUse = a.locator('.my-checkbox').first();
    assert(await inUse.isChecked());
    await inUse.click();
    await a.waitForSelector('#monet-status-bar .status-busy',{state:'detached'});
    const visitor = await ctx.newPage();
    await visitor.goto('https://board.test/');
    await visitor.waitForSelector('#monet-status-bar .monet-pill');
    assert.equal(await visitor.locator('#login').count(),0);
    assert(await visitor.locator('main').isVisible());
    assert.equal(await visitor.locator('[data-user=moshe]').getAttribute('aria-pressed'),'true');
    await visitor.waitForSelector('#announcement-banner');
    assert.equal(await visitor.locator('.chat-message').count(),2);
    assert.deepEqual(errors,[]);
    console.log('Two tabs OK');
  } finally { await browser.close(); }
})();
