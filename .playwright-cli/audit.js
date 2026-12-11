async page => {
  page.setDefaultTimeout(5000)
  await page.setViewportSize({ width: 393, height: 852 })
  const base = 'http://127.0.0.1:5173'
  const shots = []
  await page.goto(base + '/')
  await page.screenshot({ path: '.playwright-cli/audit-home.png', fullPage: true })
  await page.getByRole('button', { name: 'Menüyü aç' }).click()
  await page.screenshot({ path: '.playwright-cli/audit-menu.png', fullPage: true })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Tema ve görünüm ayarları' }).click()
  await page.screenshot({ path: '.playwright-cli/audit-settings.png', fullPage: true })
  await page.keyboard.press('Escape')
  await page.goto(base + '/search')
  await page.screenshot({ path: '.playwright-cli/audit-search.png', fullPage: true })
  await page.goto(base + '/library')
  await page.screenshot({ path: '.playwright-cli/audit-library.png', fullPage: true })
  await page.getByRole('button', { name: 'Yeni çalma listesi' }).click().catch(() => {})
  await page.screenshot({ path: '.playwright-cli/audit-playlist-dialog.png', fullPage: true })
  return 'screenshots captured'
}
