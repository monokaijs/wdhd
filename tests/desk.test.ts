import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'
import { dialMarks } from '../apps/web/app/clock-face'
import { snapshot } from '../packages/core/desk'
import { hour, type Session } from '../packages/core/index'
import { createDisplay } from '../apps/collector/display'

const at = Date.parse('2026-06-08T12:00:00Z')
function session(start: number, end: number, kind: Session['kind'] = 'measured'): Session {
  return {
    id: 'private-marker',
    source: 'Editor',
    confidence: 'high',
    start: at - start * hour,
    end: at - end * hour,
    kind,
  }
}
const projects = [
  {
    name: 'private-project',
    color: '#f6b574',
    sessions: [session(5, 4), session(2, 0)],
    root: '/private',
    history: ['private'],
  },
  {
    name: 'other',
    color: '#b29aff',
    sessions: [session(3, 1), session(8, 6, 'estimated'), session(27, 26, 'manual')],
  },
]
const read = (paused = false, names = false) => snapshot(projects, paused, false, names, [], at, 'UTC')

test('Desk masks names and never publishes owner metadata, imported estimates or duplicate time', () => {
  const data = read()
  assert.equal(data.days.length, 30)
  assert.equal(data.days.at(-1)?.time, 4 * hour)
  assert.equal(data.days.at(-2)?.time, hour)
  assert.equal(data.latest?.live, true)
  assert.equal(data.projects[0].name, 'Project 1')
  assert.equal(data.projects[0].today.length, 2)
  assert.doesNotMatch(JSON.stringify(data), /private|Editor|other/)
  assert.equal(read(false, true).projects[0].name, 'private-project')
  const hidden = read(true, true)
  assert.deepEqual(hidden.projects, [])
  assert.deepEqual(hidden.days, [])
  assert.equal(hidden.latest, null)
  const filtered = snapshot(
    projects,
    false,
    false,
    false,
    [{ start: at - 2 * hour, end: at + 1 }],
    at,
    'UTC',
  )
  assert.equal(filtered.days.at(-1)?.time, 2 * hour)
  assert.equal(filtered.latest?.live, false)
})

const workTitle = {
  type: 'Work' as const,
  at: at - 10000,
  id: 'private-id',
  text: 'private notes',
  title: 'Polish the layout',
}
test('current work only uses a recent, visible title from the live project with names and titles enabled', () => {
  const sources = [{ ...projects[1], sessions: [] }, ...projects]
  const updates = (i: number) => {
    assert.equal(i, 1)
    return [
      workTitle,
      { ...workTitle, at, hidden: true, title: 'private' },
      { ...workTitle, at, held: true, title: 'held' },
      { ...workTitle, at, type: 'Daily' as const, title: 'rollup' },
    ]
  }
  const data = snapshot(sources, false, false, true, [], at, 'UTC', updates)
  assert.equal(data.latest?.title, workTitle.title)
  assert.doesNotMatch(JSON.stringify(data), /private notes|private-id|held|rollup/)
  assert.equal(snapshot(sources, false, false, false, [], at, 'UTC', updates).latest?.title, undefined)
  assert.equal(
    snapshot(sources, false, false, true, [], at, 'UTC', () => [{ ...workTitle, at: at - hour }]).latest
      ?.title,
    undefined,
  )
  assert.equal(
    snapshot(sources, false, false, true, [], at + 90000, 'UTC', updates).latest?.title,
    undefined,
  )
  assert.equal(snapshot(sources, true, false, true, [], at, 'UTC', updates).latest, null)
})
test('clock highlights overlapping work once and follows the length of the local day', () => {
  const marks = dialMarks(read())
  assert.equal(marks.length, 144)
  assert.equal(marks.filter((t) => t.worked).length, 24)
  for (const [day, count] of [
    ['2026-03-08', 138],
    ['2026-11-01', 150],
  ] as const) {
    const data = snapshot([], false, false, false, [], Date.parse(day + 'T16:00:00Z'), 'America/New_York')
    const ticks = dialMarks(data)
    assert.equal(ticks.length, count)
    assert.equal(
      ticks.some((t) => t.worked),
      false,
    )
  }
})

test(
  'display server is read-only, requires the link token and blanks on pause',
  { skip: !existsSync('src-tauri/resources/desk.js') },
  async (t) => {
    let paused = false
    const token = randomBytes(32).toString('base64url')
    const current = () => snapshot(projects, paused, false, true, [], at, 'UTC', () => [workTitle])
    const app = createDisplay(token, current, 'src-tauri/resources')
    const url = await app.listen({ host: '127.0.0.1', port: 0 })
    t.after(() => app.close())
    const headers = { Authorization: 'Bearer ' + token }
    assert.equal((await fetch(url + '/snapshot')).status, 403)
    assert.equal(
      (await fetch(url + '/snapshot', { headers: { Authorization: 'Bearer wrong' } })).status,
      403,
    )
    assert.equal((await fetch(url + '/desktop', { headers, method: 'POST' })).status, 404)
    const response = await fetch(url + '/snapshot', { headers })
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), current())
    if (process.env.BROWSER_TEST) {
      const browser = await chromium.launch({ channel: 'chrome' })
      t.after(() => browser.close())
      const page = await browser.newPage({ hasTouch: true })
      page.setDefaultTimeout(9000)
      await page.goto(url + '/#' + token)
      await page.locator('.ds-face').waitFor()
      assert.equal(await page.locator('.ds-card').count(), 0)
      assert.equal(
        await page.locator('.ds-screen').evaluate((e) => getComputedStyle(e).backgroundColor),
        'rgb(0, 0, 0)',
      )
      assert.equal(await page.locator('.ds-digits').getAttribute('datetime'), '12:00')
      assert.equal(await page.locator('.ds-face-work').textContent(), '4h 00m today')
      for (const [width, height] of [
        [1024, 680],
        [820, 1180],
        [1194, 834],
        [768, 1024],
      ]) {
        await page.setViewportSize({ width, height })
        assert.equal(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              document.documentElement.scrollHeight <= innerHeight,
          ),
          true,
        )
      }
      assert.equal(await page.locator('.ds-brief').innerText(), workTitle.title)
      assert.equal(await page.locator('.ds-face-project small').innerText(), '· 2h')
      await page.getByTitle('Display controls').tap()
      await page.getByTitle('Dim display').tap()
      await page.locator('.ds-dim').waitFor()
      await page.getByTitle('Hide project names').tap()
      assert.equal(await page.locator('.ds-face-project span').innerText(), 'Working')
      assert.equal(await page.locator('.ds-brief').count(), 0)
      await page.getByTitle('Show details').tap()
      await page.getByRole('button', { name: '30d' }).tap()
      assert.equal(await page.locator('.ds-col').count(), 30)
      await page.getByTitle('Show clock').tap()
      await page.locator('.ds-face').waitFor()
      paused = true
      await page.getByText('Privacy mode').waitFor()
      assert.equal(await page.locator('.ds-board').count(), 0)
    }
    paused = true
    assert.deepEqual(await (await fetch(url + '/snapshot', { headers })).json(), read(true))
  },
)
