declare module '#smile-component-sources' {
  const sources: Record<string, {
    origin: 'module' | 'project' | 'library'
    fileName: string
    displayPath: string
    overridesBuiltin?: boolean
    packageName?: string
  }>
  export default sources
}
