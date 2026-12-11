async page => {
  page.setDefaultTimeout(3000)
  await page.setViewportSize({ width: 393, height: 852 })
  await page.goto('http://127.0.0.1:5173/')
  const trigger = page.locator('.topbar__history button:first-child')
  await trigger.click()
  const opened = await page.locator('#mobile-sidebar').isVisible()
  const expanded = await trigger.getAttribute('aria-expanded')
  await page.locator('.sidebar-backdrop').click({ position: { x: 380, y: 400 } })
  const backdropClosed = await page.locator('#mobile-sidebar').count() === 0
  await trigger.click()
  await page.locator('#mobile-sidebar button[aria-label="Menüyü kapat"]').click()
  const buttonClosed = await page.locator('#mobile-sidebar').count() === 0
  await trigger.click()
  await page.keyboard.press('Escape')
  const escapeClosed = await page.locator('#mobile-sidebar').count() === 0
  return JSON.stringify({ opened, expanded, backdropClosed, buttonClosed, escapeClosed, width: await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth })) })
}

