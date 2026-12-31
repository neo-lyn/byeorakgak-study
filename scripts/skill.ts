import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function installSkill(target: string) {
  const root = resolve(import.meta.dirname, '..')
  mkdirSync(target, { recursive: true })
  copyFileSync(join(root, 'LICENSE'), join(target, 'LICENSE.txt'))
  copyFileSync(join(root, 'skills/byeorakgak/SKILL.md'), join(target, 'SKILL.md'))
  writeFileSync(join(target, 'app-path.txt'), root + '\n')
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const [folder, ...extra] = process.argv.slice(2)
  if (extra.length) {
    console.error('node scripts/skill.ts [스킬을 둘 폴더]')
    process.exitCode = 2
  } else {
    const target = folder ? resolve(folder) : join(homedir(), '.claude', 'skills', 'byeorakgak')
    try {
      installSkill(target)
      console.log('스킬을 설치했어요. ' + target)
    } catch {
      console.error('스킬을 설치하지 못했어요. 폴더 권한을 확인해 주세요. ' + target)
      process.exitCode = 1
    }
  }
}
