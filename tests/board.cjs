const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({channel: process.env.BROWSER || 'msedge'});
  try {
    const ctx = await browser.newContext();
    const errors = [];
    const state = {entries:[],last_used:[],bookings:[],waiting:[],history:[],last_booked:[],messages:[],online:[]};
    let id = 0;
    const instant = () => new Date().toISOString();
    function change(data) {
      let saved;
      const existing = state.entries.find(row=>row.id===data.id);
      if (data.action === 'entry') {
        if (data.mode === 'release') state.entries = state.entries.filter(row=>row!==existing);
        else {
          const row = existing || {id:++id,user_name:data.user,choice:data.choice,created_at:instant()};
          row.comment = data.comment;
          row.updated_at = instant();
          if (data.hours) {
            row.hours = data.hours;
            row.expires_at = new Date(Date.parse(row.created_at)+row.hours*3600000).toISOString();
          }
          if (!existing) state.entries.push(row);
          saved = row;
        }
      }
      if (data.action === 'book') {
        saved = {id:++id,user_name:data.user,choice:data.choice,starts_at:data.start,hours:data.hours,
          ends_at:new Date(Date.parse(data.start)+data.hours*3600000).toISOString()};
        state.bookings.push(saved);
      }
      if (data.action === 'cancel_booking') state.bookings = state.bookings.filter(row=>row.id!==data.id);
      if (data.action === 'join') {
        saved = {id:++id,user_name:data.user,choice:data.choice};
        state.waiting.push(saved);
      }
      if (data.action === 'leave') state.waiting = state.waiting.filter(row=>row.id!==data.id);
      return {data:[{id,row:saved}]};
    }
    await ctx.addInitScript(() => {
      const originalInterval = window.setInterval.bind(window);
      window.setInterval = (fn,delay,...args)=>originalInterval(fn,delay===30000 ? 300 : delay,...args);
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
          const row = {id:++id,user_name:data.user,message:data.message,created_at:instant()};
          state.messages.push(row);
          return route.fulfill({json:{message:row}});
        }
        return route.fulfill({json:{ok:true}});
      }
      if (url.pathname === '/.netlify/functions/monet-board') {
        if (route.request().method() === 'POST') return route.fulfill({json:change(route.request().postDataJSON())});
        const viewer = url.searchParams.get('user');
        if (viewer && !state.online.includes(viewer)) state.online.push(viewer);
        return route.fulfill({json:{...state,history:state.bookings.map(row=>({
          ...row,started_at:row.starts_at,planned_end:row.ends_at,source:'booking'
        }))}});
      }
      return route.fulfill({path:path.resolve('.'+(url.pathname === '/' ? '/index.html' : url.pathname))});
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
    await a.waitForFunction(()=>document.querySelector('#presence').textContent.includes('Ilanp'));
    assert.equal(await a.locator('.user-btn').count(),3);
    assert.equal(await a.locator('[data-user=janos]').count(),0);
    assert.deepEqual(await a.locator('.hours-select').evaluateAll(ls=>ls.map(s=>s.value)),['6','6','6','6']);
    await a.locator('.hours-select').first().selectOption('3');
    await a.evaluate(()=>refreshEverything());
    await a.locator('.my-checkbox').first().click();
    await b.waitForSelector('.status-busy');
    await b.waitForSelector('#calendar .calendar-event.active',{state:'attached'});
    const row = () => ({...state.entries[0]});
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
    await a.waitForFunction(()=>document.querySelectorAll('.chat-message').length===1);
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
    await b.waitForSelector('#announcement-banner');
    assert.match(await b.textContent('#chat-messages'),/<b>Monet 1\?<\/b>/);
    await b.locator('#queues button').first().click();
    await b.waitForSelector('#queues button:text("Leave")');
    state.entries[0].expires_at = new Date(Date.now()+14*60000).toISOString();
    state.entries[0].created_at = new Date(Date.parse(state.entries[0].expires_at)-21600000).toISOString();
    await a.evaluate(()=>loadEntries());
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
    await a.waitForFunction(()=>document.querySelector('#history').textContent.includes('Reserved'));
    state.bookings[0].starts_at = new Date(Date.now()-60000).toISOString();
    state.bookings[0].ends_at = new Date(Date.now()+21540000).toISOString();
    await a.evaluate(()=>loadEntries());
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
