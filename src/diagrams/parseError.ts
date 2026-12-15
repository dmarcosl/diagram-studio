/** Error de parseo con código y parámetros: el texto se traduce en la interfaz (clave parse.<code>). */
export class ParseError extends Error {
  line: number
  code: string
  params: Record<string, string>
  constructor(code: string, line: number, params: Record<string, string> = {}) {
    super(`Line ${line}: ${code} ${JSON.stringify(params)}`)
    this.code = code
    this.line = line
    this.params = params
  }
}
