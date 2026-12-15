/** The site's bar, as on the Race pace chart: it fades in from the zero line to the full colour of its team (`tint`) and carries nothing on
 *  its tip. Lay it in a `relative` lane and give it a width; `barLeft` grows to the left of the line. */
const base = 'absolute top-1/2 -translate-y-1/2 animate-[bar-grow_.6s_ease-out_both] [&&]:motion-reduce:animate-none min-w-[3px]'
export const barRight = `${base} rounded-r-[5px] origin-left bg-[linear-gradient(90deg,color-mix(in_srgb,var(--series)_25%,transparent),var(--series))]`
export const barLeft = `${base} rounded-l-[5px] origin-right bg-[linear-gradient(270deg,color-mix(in_srgb,var(--series)_25%,transparent),var(--series))]`
