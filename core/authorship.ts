type Revision = {
  modelWritten: boolean
  cloudWritten?: boolean | undefined
  localWritten?: boolean | undefined
}

/** 현재 버전에 남아 있는 보강 문단의 작성자만 모은다. */
export function revisionAuthors(sections: Revision[]) {
  const local = sections.some((s) => s.localWritten || (s.modelWritten && !s.cloudWritten))
  const cloud = sections.some((s) => s.cloudWritten)
  return [local && '로컬 AI', cloud && 'Ollama Cloud'].filter(Boolean).join(' · ')
}
