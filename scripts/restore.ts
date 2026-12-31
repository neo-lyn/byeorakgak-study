import { resolve } from 'node:path'
import { previewBackup, restoreBackup } from '../adapters/backup.ts'
import { StudyError } from '../core/study-error.ts'

const [action, source, destination, ...extra] = process.argv.slice(2)
try {
  if (action === 'preview' && source && destination === undefined) {
    console.log(JSON.stringify(previewBackup(resolve(source))))
  } else if (action === 'restore' && source && destination && !extra.length) {
    console.log(JSON.stringify(await restoreBackup(resolve(source), resolve(destination))))
  } else {
    console.error(
      'node scripts/restore.ts preview <백업 파일>\nnode scripts/restore.ts restore <백업 파일> <새 폴더>',
    )
    process.exitCode = 2
  }
} catch (error) {
  console.error(
    error instanceof StudyError
      ? error.message
      : error instanceof Error && 'code' in error && error.code === 'EEXIST'
        ? '이미 존재하는 경로예요. 새 폴더 이름을 지정해 주세요.'
        : '백업을 처리하지 못했어요. 파일과 새 폴더의 경로, 권한, 저장 공간을 확인해 주세요.',
  )
  process.exitCode = 1
}
