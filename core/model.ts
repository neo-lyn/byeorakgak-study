export interface ModelRequest {
  stage: 'teach' | 'solve' | 'generate' | 'verify' | 'revise' | 'audit'
  system: string
  data: Record<string, unknown>
  schema: Record<string, unknown>
}

export interface StudyModel {
  readonly name: string
  generate(request: ModelRequest, signal?: AbortSignal): Promise<unknown>
}
