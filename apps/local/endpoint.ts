// 같은 포트를 쓰는 다른 앱에 노트를 보내거나 그 앱을 열지 않도록 첫 화면을 확인한다.
export async function alreadyRunning(url: string) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(url)) return false
  try {
    const page = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) })
    return page.ok && (await page.text()).includes('<title>벼락각</title>')
  } catch {
    return false
  }
}
