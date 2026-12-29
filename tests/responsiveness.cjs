const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

const url = process.env.BENCH_URL || 'https://board.test/';
const networkMs = 450;
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));

(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER || 'msedge'});
  try {
    const context = await browser.newContext();
    let id = 0;
    let rejectEntry = false;
    const state = {entries:[],last_used:[],bookings:[],waiting:[],history:[],last_booked:[],messages:[],online:[]};
    await context.route('**/*', async route => {
      const target = new URL(route.request().url());
      if (target.pathname.match(/\/monet-(?:board|chat)$/)) {
        const action = route.request().postDataJSON();
        if (action) {
          await sleep(networkMs);
          if (rejectEntry && action.action === 'entry') {
            return route.fulfill({status:409,json:{error:'monet_already_in_use'}});
          }
          const now = new Date().toISOString();
          const row = {id:++id,user_name:action.user,choice:action.choice,hours:action.hours};
          if (action.action === 'entry') {
            Object.assign(row,{created_at:now,updated_at:now,expires_at:new Date(Date.now()+action.hours*3600000).toISOString()});
            state.entries.push(row);
          } else if (action.action === 'book') {
            Object.assign(row,{starts_at:action.start,ends_at:new Date(Date.parse(action.start)+action.hours*3600000).toISOString()});
            state.bookings.push(row);
          } else if (action.action === 'message') {
            Object.assign(row,{message:action.message,created_at:now});
            state.messages.push(row);
            return route.fulfill({json:{message:row}});
          }
          return route.fulfill({json:{data:[{id:row.id,row}]}});
        }
        if (target.pathname.endsWith('monet-chat')) return route.fulfill({json:{publicKey:null}});
        await sleep(networkMs);
        return route.fulfill({json:state});
      }
      if (target.hostname === 'board.test') {
        return route.fulfill({path:path.resolve('.'+(target.pathname === '/' ? '/index.html' : target.pathname))});
      }
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector('.monet-pill');
    await page.click('[data-user=ilanp]');
    async function measure(button, feedback) {
      await page.evaluate(({button,feedback}) => {
        const target = document.querySelector(button);
        window.interactionTime = null;
        target.addEventListener('click', () => {
          const start = performance.now();
          function paint() {
            if (document.querySelector(feedback)) window.interactionTime = performance.now()-start;
            else requestAnimationFrame(paint);
          }
          requestAnimationFrame(paint);
        },{capture:true,once:true});
      },{button,feedback});
      await page.click(button);
      await page.waitForFunction(()=>window.interactionTime !== null);
      return Math.round(await page.evaluate(()=>window.interactionTime));
    }
    const values = {};
    values.use = await measure('.my-checkbox','#monet-status-bar .status-busy');
    await page.waitForFunction(()=>pending.size===0);
    await page.locator('.calendar-day').nth(1).locator('.calendar-slot:enabled').first().click();
    values.booking = await measure('#book button','#calendar .calendar-event.booked');
    await page.waitForFunction(()=>!document.querySelector('#reservation').open);
    await page.fill('#message','Isolated benchmark');
    values.chat = await measure('#announce button','#chat-messages .chat-message');
    await page.waitForFunction(()=>!sending);
    console.log(JSON.stringify({simulatedApiLatencyMs:networkMs,clickToVisibleFeedbackMs:values}));
    if (!process.env.BENCH_BASELINE) {
      for (const [action,ms] of Object.entries(values)) assert(ms<200,action+' took '+ms+' ms');
      rejectEntry = true;
      await page.locator('.my-checkbox').nth(1).check();
      assert.equal(await page.locator('.status-busy').count(),2);
      await page.waitForFunction(()=>document.querySelectorAll('.status-busy').length===1);
      assert.equal(await page.locator('.my-checkbox').nth(1).isChecked(),false);
      assert.match(await page.locator('#toast').textContent(),/Already in use/);
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error); process.exitCode=1;});
