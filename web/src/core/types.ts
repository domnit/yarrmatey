export interface Feed {
  id: number
  url?: string
  oldUrl?: string
  site?: string
  title: string
  name?: string
  icon?: string
  section?: string
  muted?: boolean
  private?: boolean
  marker: number // id of the last item read; everything after it is unread
  markerAt: number
  prevMarker: number
  unread: number
  latestId: number
  oldestId: number
  error?: string
  errorSince?: number
  missedAt?: number
  catchUp: string // last 20 Catch up appearances, 1 for opened
  deletedAt?: number
  erased?: boolean
  latest?: { title: string; published: number } // kept by the phone
}

export interface Section { id: string; name: string; position: number; collapsed: boolean; deleted?: boolean }

export interface Item {
  id: number
  feed: number
  link?: string
  title?: string
  author?: string
  published?: number
  html?: string
  excerpt?: string
  textLen?: number
  thumbnail?: string
  attachUrl?: string
  attachType?: string
  removed?: boolean
}

export interface Saved extends Item { feedTitle: string; savedAt: number; removedAt?: number }

export type OpBody =
  | { type: 'marker'; feed: number; marker: number; prev: number }
  | { type: 'save' | 'unsave'; item: number }
  | { type: 'mute' | 'private'; feed: number; on: boolean }
  | { type: 'rename'; feed: number; name: string }
  | { type: 'move'; feed: number; section: string }
  | { type: 'restore' | 'unsubscribe'; feed: number }
  | { type: 'section'; section: string; name?: string; position?: number; collapsed?: boolean }
  | { type: 'section_delete'; section: string }
  | { type: 'event'; feed: number; action: 'opened' | 'skipped' | 'marked read' | 'saved'; screen: 'list' | 'feed' | 'article' | 'catchup' | 'saved' }
  | { type: 'event_undo'; event: string; feed: number }

export type Op = OpBody & { id: string; at: number }

export interface Visit {
  feed: number
  from: number // marker before the visit
  to: number // newest item when it opened
  seen: number // furthest item scrolled into view
  final: boolean // the marker was set by hand
}

export interface Status {
  syncing: boolean
  refreshing: boolean
  signedOut: boolean
  offline: boolean
  notPrivate: boolean
  reload: boolean
  diskLow: boolean
  lastRun: number
  synced: boolean // has ever completed a sync
  queued: number
}

export interface Snapshot { feeds: Feed[]; sections: Section[]; saved: number[]; status: Status; visit: Visit | null; lastExport: number }

export interface Delta { feeds?: Feed[]; sections?: Section[]; saved?: number[]; status?: Status; remote?: boolean; reset?: boolean }

export interface Window { items: Item[]; hasOlder: boolean; hasNewer: boolean }

export interface Candidate { url: string; title: string; site: string; items: { title: string; excerpt: string; published: number }[] }

export const nameOf = (f: Feed) => f.name || f.title || 'Untitled source'
