// each page's code, fetched when the page is first opened or its tab is pointed at
export const load = {
  weekend: () => import('../pages/WeekendPage'),
  championship: () => import('../pages/ChampionshipPage'),
  withoutLuck: () => import('../championship/luck/WithoutLuck'),
  races: () => import('../seasons/SeasonRaces'),
  calendar: () => import('../calendar/CalendarPage'),
  analysis: () => import('../analysis/AnalysisPage'),
  laps: () => import('../laps/LapExplorerPage'),
  ratings: () => import('../ratings/RatingsPage'),
  seasons: () => import('../seasons/SeasonsIndex'),
  directory: () => import('../history/Directory'),
  circuits: () => import('../history/Circuits'),
  records: () => import('../records/RecordsPage'),
  rewatch: () => import('../records/Rewatch'),
  community: () => import('../community/CommunityPage'),
  garage: () => import('../garage/GaragePage'),
  builder: () => import('../calendar/BuilderPage'),
}
