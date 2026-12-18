import type { ReactNode } from 'react'

const Icon = ({ children }: { children: ReactNode }) => <svg className="size-4.25 flex-none" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>

export const ShareIcon = () => <Icon><path d="M12 15V3.500M7.5 7.5 12 3l4.5 4.500M5 12v7.500h14V12"/></Icon>
export const DownloadIcon = () => <Icon><path d="M12 3.500V15M7.5 10.5 12 15l4.5-4.500M4.5 20h15"/></Icon>
export const CopyIcon = () => <Icon><rect x="8.5" y="8.5" width="12" height="12" rx="2.5"/><path d="M15.5 5.500v-2h-12v12h2"/></Icon>
export const LinkIcon = () => <Icon><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.200a4.5 4.5 0 0 0-6.4-6.400L12 5.600M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.200a4.5 4.5 0 0 0 6.4 6.400L12 18.4"/></Icon>
export const CalendarIcon = () => <Icon><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 2.800V6.500M16 2.800V6.5"/></Icon>
export const DoneIcon = () => <Icon><path d="m5 12.5 4.5 4.500L19 7.5"/></Icon>
