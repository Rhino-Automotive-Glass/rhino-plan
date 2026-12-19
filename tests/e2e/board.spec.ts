import { expect, test, type Locator, type Page } from '@playwright/test'
import { OTHER_SHEET, SHEET, addTask, quote, resetBoard, setPlan, signInAs, sql, taskRow } from '../session.ts'

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const card = (page: Page, title: string) => page.getByRole('button', { name: title, exact: true })
const dialog = (page: Page) => page.getByRole('dialog')
const newTaskForm = (page: Page) => page.locator('form').filter({ has: page.getByRole('button', { name: 'Add Task' }) })

/** Drags a card with the mouse, the way dnd-kit expects: press, move past 5 px, drop. */
async function drag(page: Page, from: Locator, to: Locator) {
  const start = (await from.boundingBox())!
  const end = (await to.boundingBox())!
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(start.x + start.width / 2 + 10, start.y + start.height / 2 + 10, { steps: 5 })
  await page.mouse.move(end.x + end.width / 2, end.y + 80, { steps: 15 })
  await page.mouse.up()
}

const columnOf = (id: string) => () => taskRow(id).split('|')[0]

test.beforeEach(() => resetBoard())

test('a viewer who is not on the list reads the board and changes nothing', async ({ page, context }) => {
  const id = addTask('Cortar vidrio', { description: 'Primera línea\nSegunda línea con todo el detalle' })
  await signInAs(context, 'viewer')
  await page.goto('/')

  await expect(page.getByText('You can view this board. Ask a super admin for access to work on it.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add Task' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(0)

  await drag(page, card(page, 'Cortar vidrio'), column(page, 'Done'))
  await expect(column(page, 'To Do').getByRole('button', { name: 'Cortar vidrio', exact: true })).toBeVisible()
  expect(columnOf(id)()).toBe('todo')

  await card(page, 'Cortar vidrio').click()
  await expect(dialog(page).getByRole('heading', { name: 'Cortar vidrio' })).toBeVisible()
  await expect(dialog(page)).toContainText('Segunda línea con todo el detalle')
  await expect(dialog(page).getByRole('textbox')).toHaveCount(0)
  await expect(dialog(page).getByRole('button', { name: 'Delete task' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
})

test('on the list, a viewer adds, edits, moves and deletes their own task, but not others\'', async ({ page, context }) => {
  setPlan('viewer', ['create.tasks', 'edit.tasks'])
  addTask('De alguien más')
  await signInAs(context, 'viewer')
  await page.goto('/')
  await expect(page.getByText('Drag tasks between columns to update their status, or open one to edit it.')).toBeVisible()

  await newTaskForm(page).getByLabel('Title').fill('Pulir canto')
  await page.getByRole('button', { name: 'Add Task' }).click()
  await expect(column(page, 'Backlog').getByRole('button', { name: 'Pulir canto', exact: true })).toBeVisible()
  const id = sql(`SELECT id FROM public.tasks WHERE title = 'Pulir canto'`)
  expect(sql(`SELECT u.email FROM public.tasks t JOIN auth.users u ON u.id = t.created_by WHERE t.id = ${quote(id)}`))
    .toBe('viewer@example.test')

  await card(page, 'Pulir canto').click()
  await dialog(page).getByLabel('Title').fill('Pulir canto fino')
  await dialog(page).getByLabel('Description').fill('Los dos lados')
  await dialog(page).getByLabel('Column').selectOption('Doing')
  await dialog(page).getByLabel('Entrega').fill('2026-12-24')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(column(page, 'Doing').getByRole('button', { name: 'Pulir canto fino', exact: true })).toBeVisible()
  expect(taskRow(id)).toBe('doing|Pulir canto fino|Los dos lados|2026-12-24|')

  await drag(page, card(page, 'Pulir canto fino'), column(page, 'Quality'))
  await expect.poll(columnOf(id)).toBe('quality')

  await expect(page.getByRole('button', { name: 'Delete De alguien más' })).toHaveCount(0)
  await card(page, 'De alguien más').click()
  await expect(dialog(page).getByRole('button', { name: 'Delete task' })).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()

  await card(page, 'Pulir canto fino').click()
  await dialog(page).getByRole('button', { name: 'Delete task' }).click()
  await expect(card(page, 'Pulir canto fino')).toHaveCount(0)
  await expect.poll(() => sql(`SELECT count(*) FROM public.tasks WHERE id = ${quote(id)}`)).toBe('0')

  await page.reload()
  await expect(column(page, 'Quality').getByRole('button')).toHaveCount(0)
  await expect(card(page, 'De alguien más')).toBeVisible()
})

test('QA on the list edits and moves tasks, but does not add or delete them', async ({ page, context }) => {
  setPlan('quality_assurance', ['edit.tasks'])
  const id = addTask('Revisar curvatura')
  await signInAs(context, 'quality_assurance')
  await page.goto('/')

  await expect(page.getByRole('button', { name: 'Add Task' })).toHaveCount(0)
  await card(page, 'Revisar curvatura').click()
  await expect(dialog(page).getByRole('button', { name: 'Delete task' })).toHaveCount(0)
  await dialog(page).getByLabel('Column').selectOption('Quality')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(column(page, 'Quality').getByRole('button', { name: 'Revisar curvatura', exact: true })).toBeVisible()
  expect(columnOf(id)()).toBe('quality')

  await drag(page, card(page, 'Revisar curvatura'), column(page, 'Done'))
  await expect.poll(columnOf(id)).toBe('done')
})

test('an editor on the list links a sheet, changes it and removes it, which lets Rhino Origin delete it', async ({ page, context }) => {
  setPlan('editor', ['create.tasks', 'edit.tasks'])
  await signInAs(context, 'editor')
  await page.goto('/')

  await newTaskForm(page).getByLabel('Title').fill('Templar')
  await newTaskForm(page).getByLabel('Hoja de origen').fill('RC-000')
  await page.getByRole('button', { name: /RC-0001/ }).click()
  await page.getByRole('button', { name: 'Add Task' }).click()
  await expect(column(page, 'Backlog')).toContainText(SHEET.code)
  const id = sql(`SELECT id FROM public.tasks WHERE title = 'Templar'`)
  expect(taskRow(id)).toBe(`backlog|Templar|||${SHEET.id}`)

  await card(page, 'Templar').click()
  await dialog(page).getByRole('button', { name: 'Remove origin sheet' }).click()
  await dialog(page).getByLabel('Hoja de origen').fill('Medallón')
  await dialog(page).getByRole('button', { name: /RC-0002/ }).click()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(column(page, 'Backlog')).toContainText(OTHER_SHEET.code)
  expect(taskRow(id)).toBe(`backlog|Templar|||${OTHER_SHEET.id}`)

  // Rhino Origin cannot delete a sheet a task links to, on purpose.
  expect(() => sql(`DELETE FROM public.origin_sheets WHERE id = ${quote(OTHER_SHEET.id)}`))
    .toThrow(/tasks_origin_sheet_id_fkey/)

  await card(page, 'Templar').click()
  await dialog(page).getByRole('button', { name: 'Remove origin sheet' }).click()
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(column(page, 'Backlog')).not.toContainText(OTHER_SHEET.code)
  expect(taskRow(id)).toBe('backlog|Templar|||')
  sql(`DELETE FROM public.origin_sheets WHERE id = ${quote(OTHER_SHEET.id)}`)
})

test('without Edit Origin Links the sheet is shown, and editing a task keeps it', async ({ page, context }) => {
  setPlan('viewer', ['create.tasks', 'edit.tasks'])
  const id = addTask('Enmarcar', { sheet: SHEET })
  await signInAs(context, 'viewer')
  await page.goto('/')

  await expect(column(page, 'To Do')).toContainText(SHEET.code)
  await expect(page.getByLabel('Hoja de origen')).toHaveCount(0)

  await card(page, 'Enmarcar').click()
  await expect(dialog(page)).toContainText(SHEET.code)
  await expect(dialog(page).getByRole('button', { name: 'Remove origin sheet' })).toHaveCount(0)
  await dialog(page).getByLabel('Title').fill('Enmarcar y sellar')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(card(page, 'Enmarcar y sellar')).toBeVisible()
  expect(taskRow(id)).toBe(`todo|Enmarcar y sellar|||${SHEET.id}`)
})

test('someone denied View Origin Links never receives the sheet', async ({ page, context }) => {
  setPlan('viewer', ['view.origin_links'], false)
  addTask('Enmarcar', { sheet: SHEET })
  await signInAs(context, 'viewer')
  await page.goto('/')

  await expect(card(page, 'Enmarcar')).toBeVisible()
  expect(await page.content()).not.toContain(SHEET.id)
  expect(await page.content()).not.toContain(SHEET.code)
  await card(page, 'Enmarcar').click()
  await expect(dialog(page)).not.toContainText(SHEET.code)
})

test('a change refused while the board was open is undone and explained', async ({ page, context }) => {
  setPlan('viewer', ['create.tasks', 'edit.tasks'])
  const id = addTask('Lijar')
  await signInAs(context, 'viewer')
  await page.goto('/')

  // A super_admin takes the permission away while the board is open.
  setPlan('viewer', ['edit.tasks'], false)

  await card(page, 'Lijar').click()
  await dialog(page).getByLabel('Title').fill('Lijar más')
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(dialog(page).getByRole('alert')).toHaveText('The task was not saved: Access denied')
  await dialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(card(page, 'Lijar')).toBeVisible()

  await drag(page, card(page, 'Lijar'), column(page, 'Done'))
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('The task was not moved: Access denied')
  await expect(column(page, 'To Do').getByRole('button', { name: 'Lijar', exact: true })).toBeVisible()
  expect(taskRow(id)).toBe('todo|Lijar|||')
})
