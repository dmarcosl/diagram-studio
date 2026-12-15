// Tipos mínimos para librerías sin declaraciones propias.
declare module 'wavedrom' {
  const wd: { renderAny: (i: number, s: unknown, skins: object) => unknown; onml: { stringify: (x: unknown) => string } }
  export default wd
}
declare module 'wavedrom/skins/*' {
  const skin: object
  export default skin
}
