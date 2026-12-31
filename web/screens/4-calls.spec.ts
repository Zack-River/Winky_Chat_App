import { type Browser, expect, type Page } from '@playwright/test';
import { fits, kinds } from './looks.ts';
import { bubble, join, type Kind, meet, pair, type Person, test, write } from './people.ts';

const press = ({ page }: Person, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
const status = ({ page }: Person) => page.locator('.call header [role=status]');
const talking = (person: Person) => expect(status(person)).toHaveText(/^\d+:\d\d$/, { timeout: 20_000 });
const calls = async (from: Person, to: Person, withVideo = false) => {
  await press(from, withVideo ? 'Video call' : 'Voice call');
  await to.page.getByRole('button', { name: 'Answer', exact: true }).click({ timeout: 20_000 });
  await Promise.all([from, to].map(talking));
};

/** The loudest moment of what this person hears within some seconds. */
const loudness = (page: Page, ms = 2500) =>
  page.evaluate(async (time) => {
    const context = new AudioContext();
    const ear = context.createAnalyser();
    for (const sound of document.querySelectorAll('body > audio')) {
      const stream = (sound as HTMLAudioElement).srcObject as MediaStream;
      context.createMediaStreamSource(stream).connect(ear);
    }
    const wave = new Float32Array(ear.fftSize);
    let most = 0;
    for (const end = Date.now() + time; Date.now() < end; await new Promise((done) => setTimeout(done, 20))) {
      ear.getFloatTimeDomainData(wave);
      most = Math.max(most, ...wave.map(Math.abs));
    }
    await context.close();
    return most;
  }, ms);

/** Whether a picture moves: its clock goes on, and it has a size. */
const moves = async (page: Page, selector: string) => {
  const look = () =>
    page
      .locator(selector)
      .first()
      .evaluate((one) => ({ at: (one as HTMLVideoElement).currentTime, width: (one as HTMLVideoElement).videoWidth }));
  await expect
    .poll(
      async () => {
        const before = await look();
        await page.waitForTimeout(400);
        const after = await look();
        return after.width > 0 && after.at > before.at;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
};

async function group(
  browser: Browser,
  kind?: Kind,
  names = ['Mona Adel', 'Omar Samy', 'Sara Nabil'],
  title = 'Friday trip',
) {
  const [mona, omar, sara] = await Promise.all(names.map((name, n) => join(browser, name, n ? undefined : kind)));
  for (const other of [omar, sara]) {
    await meet(mona, other);
    await meet(other, mona);
  }
  await mona.page.goto('/new-group');
  await mona.page.locator('[name=title]').fill(title);
  await expect(mona.page.locator('.pick')).toHaveCount(2);
  for (const pick of await mona.page.locator('.pick input').all()) await pick.check();
  await mona.page.locator('form > .button').click();
  await expect(mona.page.locator('.chat-head h1')).toHaveText(title);
  const path = new URL(mona.page.url()).pathname;
  for (const other of [omar, sara]) {
    await other.page.goto(path);
    await expect(other.page.locator('.chat-head h1')).toHaveText(title);
  }
  return [mona, omar, sara] as const;
}

test('P8-15 Two people talk, mute, and hang up, and both chats show the call', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await press(mona, 'Voice call');
  await expect(status(mona)).toHaveText('Calling…');
  await expect(omar.page.getByRole('heading', { name: 'Mona Adel is calling' })).toBeVisible();
  await press(omar, 'Answer');
  await Promise.all([mona, omar].map(talking));
  await expect.poll(() => loudness(omar.page), { timeout: 20_000 }).toBeGreaterThan(0.01);
  await press(mona, 'Turn the microphone off');
  await expect(omar.page.locator('.seats .tag', { hasText: 'Mona Adel, microphone off' })).toBeVisible();
  expect(await loudness(omar.page)).toBeLessThan(0.001);
  await press(mona, 'Turn the microphone on');
  await expect.poll(() => loudness(omar.page), { timeout: 20_000 }).toBeGreaterThan(0.01);
  await press(omar, 'Hang up');
  for (const one of [mona, omar]) {
    await expect(one.page.locator('.call')).toBeHidden();
    await expect(one.page.locator('.call-row')).toContainText(/Voice call, 0:\d\d/);
    expect(one.problems).toEqual([]);
  }
});

test('P8-16 Video and a shared screen arrive on the other side', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await calls(mona, omar, true);
  for (const { page } of [mona, omar]) await moves(page, '.seats li[data-me=false] video');
  await press(mona, 'Share my screen');
  await expect(omar.page.locator('.shared .tag')).toHaveText('Screen: Mona Adel');
  await moves(omar.page, '.shared video');
  await press(mona, 'Stop sharing my screen');
  await expect(omar.page.locator('.shared')).toHaveCount(0);
  await press(omar, 'Turn the camera off');
  await expect(mona.page.locator('.seats li[data-me=false] video')).toHaveCount(0);
  await press(mona, 'Hang up');
  await expect(omar.page.locator('.call-row')).toContainText('Video call, ');
});

test('P8-17 Three people in a group call: one joins late from the chat, and one is taken out', async ({ browser }) => {
  const [mona, omar, sara] = await group(browser);
  await press(mona, 'Voice call');
  await expect(sara.page.getByRole('heading', { name: 'Mona Adel is calling Friday trip' })).toBeVisible();
  await press(sara, 'Refuse');
  await press(omar, 'Answer');
  await Promise.all([mona, omar].map(talking));
  await sara.page.getByRole('button', { name: 'Join (2)' }).click();
  await talking(sara);
  for (const { page } of [mona, omar, sara]) await expect(page.locator('.seats li')).toHaveCount(3);
  await expect.poll(() => loudness(sara.page), { timeout: 20_000 }).toBeGreaterThan(0.01);

  const chat = new URL(mona.page.url()).pathname.split('/')[2];
  const people = await (await mona.page.request.get(`/api/chats/${chat}`)).json();
  const { person } = people.members.find((one: any) => one.person.displayName === 'Sara Nabil');
  await mona.page.request.delete(`/api/chats/${chat}/members/${person.id}`, {
    headers: { origin: 'http://localhost:5273' },
  });
  await expect(sara.page.locator('.call')).toBeHidden();
  for (const one of [mona, omar]) {
    await expect(one.page.locator('.seats li')).toHaveCount(2);
    // The new key works for those who stay.
    await expect.poll(() => loudness(one.page), { timeout: 20_000 }).toBeGreaterThan(0.01);
  }
});

test('P8-18 Whoever has a pass but no key gets only noise from the call server', async ({ browser }) => {
  const [mona, omar, sara] = await group(browser);
  await calls(mona, omar, true);
  await moves(omar.page, '.seats li[data-me=false] video');
  await press(sara, 'Refuse');
  const file = await omar.page.evaluate(
    () => performance.getEntriesByType('resource').find(({ name }) => /\/talk-[^/]+\.js$/.test(name))!.name,
  );
  // Sara's own app, with the pass she may have, and with a wrong key first and nothing to open the right one.
  const seen = await sara.page.evaluate(async (path) => {
    const { Talk } = await import(path);
    const [call] = await (await fetch('/api/calls')).json();
    const { token } = await (await fetch(`/api/calls/${call.id}/join`, { method: 'POST' })).json();
    const talk = new Talk();
    await talk.setKey(1, crypto.getRandomValues(new Uint8Array(32)));
    await talk.connect(token);
    await new Promise((done) => setTimeout(done, 6000));
    const others = talk.people.filter(({ isMe }: any) => !isMe);
    const widths = others.map(({ camera }: any) => {
      const video = document.createElement('video');
      camera?.attach(video);
      document.body.append(video);
      return video;
    });
    await new Promise((done) => setTimeout(done, 2500));
    return {
      others: others.length,
      hasTracks: others.every(({ camera }: any) => !!camera),
      widths: widths.map((one: any) => one.videoWidth),
    };
  }, file);
  expect(seen).toEqual({ others: 2, hasTracks: true, widths: [0, 0] });
  expect(await loudness(sara.page)).toBeLessThan(0.001);
  // The people of the call go on seeing each other.
  await moves(omar.page, '.seats li[data-me=false] video');
});

test('P8-19 A cut connection comes back into the same call', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  // Keeps hold of the lines to the call server, so that they can be cut.
  await omar.page.addInitScript(() => {
    const lines: { close: () => void }[] = ((window as any).lines = []);
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (String(url).includes('/livekit')) lines.push(this);
      }
    };
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(options?: RTCConfiguration) {
        super(options);
        lines.push(this);
      }
    };
  });
  await omar.page.reload();
  await expect(omar.page.locator('.chat-head h1')).toHaveText('Mona Adel');
  await calls(mona, omar, true);
  await moves(mona.page, '.seats li[data-me=false] video');
  await press(omar, 'Turn the microphone off');
  const cut = await omar.page.evaluate(() => {
    const lines = (window as any).lines.splice(0) as { close: () => void }[];
    for (const line of lines) line.close();
    return lines.length;
  });
  expect(cut).toBeGreaterThan(1);
  await expect
    .poll(() => omar.page.evaluate(() => (window as any).lines.length), { timeout: 30_000 })
    .toBeGreaterThan(1);
  await Promise.all([mona, omar].map(talking));
  for (const { page } of [mona, omar]) await moves(page, '.seats li[data-me=false] video');
  // A microphone that was closed stays closed.
  await expect(omar.page.getByRole('button', { name: 'Turn the microphone on' })).toBeVisible();
  await press(mona, 'Hang up');
  await expect(omar.page.locator('.call-row')).toHaveCount(1);
});

test('P8-20 During a call I can read and write, and come back to it', async ({ browser }) => {
  const [mona, omar] = await pair(browser, { size: 'phone' });
  await calls(omar, mona);
  await press(mona, 'Keep the call and go back to the chats');
  await write(mona, 'I am writing this while we talk');
  await expect(mona.page.locator('.call-bar')).toContainText(/0:\d\d/);
  await press(omar, 'Keep the call and go back to the chats');
  await expect(bubble(omar, 'while we talk')).toBeVisible();
  await expect.poll(() => loudness(mona.page), { timeout: 20_000 }).toBeGreaterThan(0.01);
  await press(mona, 'Back to the call');
  await talking(mona);
  // Closing the page is hanging up.
  await mona.page.goto('about:blank');
  await expect(omar.page.locator('.call-bar')).toBeHidden();
});

test('P8-21 A missed call shows in the chat, and one press calls back', async ({ browser }) => {
  const [mona, omar] = await pair(browser);
  await press(mona, 'Voice call');
  await expect(omar.page.locator('.ringing')).toBeVisible();
  await press(mona, 'Hang up');
  await expect(omar.page.locator('.ringing')).toBeHidden();
  await expect(mona.page.locator('.call-row')).toContainText('No answer');
  await expect(omar.page.locator('.call-row')).toContainText('Missed voice call');
  await press(omar, 'Call back');
  await press(mona, 'Refuse');
  await expect(omar.page.locator('.call-row').last()).toContainText('The call was not taken');
  await expect(omar.page.locator('.call')).toBeHidden();
});

for (const kind of kinds) {
  const { size, language, look } = kind;
  const name = `${size}-${language}-${look}`;
  test(`P8-22 Every call screen fits and can be read: ${name}`, async ({ browser }) => {
    test.setTimeout(120_000);
    const isArabic = language === 'ar';
    const names = isArabic ? ['منى عادل', 'عمر سامي', 'سارة نبيل'] : undefined;
    const [me, omar, sara] = await group(browser, kind, names, isArabic ? 'رحلة الجمعة' : undefined);
    const { page } = me;
    await expect(page.locator('.chat-head .icon-button')).toHaveCount(4);
    await fits(page, `${name}-20-buttons`);
    await press(omar, 'Video call');
    await expect(page.locator('.ringing')).toBeVisible();
    await fits(page, `${name}-21-ringing`);
    await press(omar, 'Hang up');
    await expect(page.locator('.call-row.missed .button')).toBeVisible();
    await fits(page, `${name}-22-missed`);
    await page.locator('.call-row .button').click();
    await expect(page.locator('.calling video')).toBeVisible();
    await fits(page, `${name}-23-calling`);
    await press(omar, 'Answer');
    await talking(me);
    await moves(page, '.seats li[data-me=false] video');
    await fits(page, `${name}-24-two`);
    await press(sara, 'Answer without camera');
    await expect(page.locator('.seats li')).toHaveCount(3);
    await press(omar, 'Share my screen');
    await expect(page.locator('.shared')).toBeVisible();
    await moves(page, '.shared video');
    const boxes = await page.locator('.seats li').evaluateAll((all) =>
      all.map((one) => {
        const { left, right, top, bottom } = one.getBoundingClientRect();
        return { left, right, top, bottom };
      }),
    );
    const over = boxes.flatMap((a, n) =>
      boxes.slice(n + 1).filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
    );
    expect(over).toEqual([]);
    // On all but the smallest phone, every seat is in sight without scrolling.
    if (kind.size !== 'small') await expect(page.locator('.seats li').last()).toBeInViewport({ ratio: 1 });
    await fits(page, `${name}-25-three-and-screen`);
    await page.locator('.call header .icon-button').click();
    await expect(page.locator('.call-bar')).toBeVisible();
    await fits(page, `${name}-26-small`);
    await page.locator('.call-bar .hang').click();
    await expect(page.locator('.join-call')).toBeVisible();
    await fits(page, `${name}-27-join`);
    expect(me.problems).toEqual([]);
  });
}
