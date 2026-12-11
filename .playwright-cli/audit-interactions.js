async page => {
  page.setDefaultTimeout(7000)
  await page.setViewportSize({ width: 393, height: 852 })
  const base = 'http://127.0.0.1:5173'
  const out = []
  const metric = async name => page.evaluate(name => {
    const dialog = document.querySelector('[role="dialog"]')
    const rect = dialog?.getBoundingClientRect()
    return { name, route: location.pathname, width: innerWidth, scrollWidth: document.documentElement.scrollWidth, dialog: rect ? { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height), bottom: Math.round(rect.bottom), viewportHeight: innerHeight } : null }
  }, name)
  await page.goto(base + '/')
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), { timeout: 12000 }).catch(() => {})
  await page.screenshot({ path: '.playwright-cli/audit-home-ready.png', fullPage: true })
  await page.getByRole('button', { name: 'Tema ve görünüm ayarları' }).click()
  out.push(await metric('settings'))
  await page.screenshot({ path: '.playwright-cli/audit-settings-viewport.png' })
  await page.keyboard.press('Escape')
  await page.goto(base + '/search')
  await page.getByRole('textbox', { name: 'Şarkı, sanatçı veya albüm ara' }).fill('Gülşen').catch(() => {})
  await page.waitForTimeout(700)
  await page.screenshot({ path: '.playwright-cli/audit-search-results.png', fullPage: true })
  await page.goto(base + '/library')
  await page.getByRole('button', { name: 'Yeni çalma listesi', exact: true }).click()
  out.push(await metric('create playlist'))
  await page.screenshot({ path: '.playwright-cli/audit-playlist-viewport.png' })
  await page.keyboard.press('Escape')
  await page.goto(base + '/track/1adec72070f9d0babc271d43')
  await page.waitForTimeout(350)
  const option = page.getByRole('button', { name: /için seçenekler/ }).first()
  await option.click().catch(() => {})
  out.push(await page.evaluate(() => {const el=document.querySelector('.context-menu');const r=el?.getBoundingClientRect();return {name:'context menu',route:location.pathname,x:r&&Math.round(r.x),y:r&&Math.round(r.y),width:r&&Math.round(r.width),height:r&&Math.round(r.height),viewport:{width:innerWidth,height:innerHeight}}}))
  await page.screenshot({ path: '.playwright-cli/audit-context-menu.png' })
  return JSON.stringify(out)
}
