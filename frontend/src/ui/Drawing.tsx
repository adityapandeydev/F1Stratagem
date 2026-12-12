/** F1DB's drawing of a layout (white stroke), painted in the text colour through a mask so it suits both themes. */
export function Drawing({ id, className = '' }: { id?: string | null; className?: string }) {
  if (!id) return <span className={'circuit-drawing none ' + className} aria-hidden="true"/>
  const url = `url(/circuits/f1db/${id}.svg)`
  return <span className={'circuit-drawing ' + className} aria-hidden="true" style={{ maskImage: url, WebkitMaskImage: url }}/>
}
