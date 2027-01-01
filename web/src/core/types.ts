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
  show?: Show
  marker: number // everything after this item is unread
  seen?: number[] // on the screen only: just read, though the marker isn't past them yet
  markerAt: number
  prevMarker: number
  unread: number
  latestId: number
  oldestId: number
  error?: string
  errorSince?: number
  missedAt?: number
  deletedAt?: number
  erased?: boolean
  latest?: { title: string; published: number } // kept by the phone
  trial?: Trial
}

/** How a source's posts start, or '' for how this device has them. */
export type Show = '' | 'open' | 'collapsed'

/** A source being tried, in seconds, and what came of it so far. */
export interface Trial { from: number; until: number; later?: number /* when to ask again */; posts: number; opened: number; saved: number }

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
  paid?: boolean // the rest is for paying subscribers
  thumbnail?: string
  attachUrl?: string
  attachType?: string
  removed?: boolean
  via?: Via[] // only of what a link led to
}

/** A post on the way to what a link led to: first the one in a source, then what
 *  each link led to. It's as it was then, whatever becomes of it. */
export interface Via { feed?: number; item: number; source: string; title?: string; link?: string; published?: number }

/** Where a post was left: the piece of its text at the top, the piece within that
 *  if it's a list or a quote, and so on, and how much of the last one has gone by.
 *  Nothing at the start. That holds in any width and at any text size. */
export type Place = number[]

export interface Saved extends Item { feedTitle: string; savedAt: number; removedAt?: number; place?: Place; placeAt?: number }

type Change =
  | { type: 'marker'; feed: number; marker: number; prev: number }
  | { type: 'save'; item: number; article?: Article & { link: string; via?: Via[] } } // what a link led to is in no source, so it's all here
  | { type: 'unsave'; item: number }
  | { type: 'place'; item: number; place: Place }
  | { type: 'mute' | 'private'; feed: number; on: boolean }
  | { type: 'show'; feed: number; show: Show }
  | { type: 'rename'; feed: number; name: string }
  | { type: 'move'; feed: number; section: string }
  | { type: 'restore' | 'unsubscribe'; feed: number }
  | { type: 'trial'; feed: number; trial: Trial | null } // null keeps it for good
  | { type: 'section'; section: string; name?: string; position?: number; collapsed?: boolean }
  | { type: 'section_delete'; section: string }
  | { type: 'event'; feed: number; action: 'opened' | 'skipped' | 'marked read' | 'saved'; screen: 'list' | 'feed' | 'article' | 'catchup' | 'saved' }
  | { type: 'event_undo'; event: string; feed: number }

/** What the screen can ask for. The first two reach the server as markers. */
export type OpBody =
  | { type: 'read'; feed: number; item: number; from: number } // up to there; `from` is the marker to go back to
  | { type: 'unread'; feed: number; item: number } // from there on
  | Change

export type Op = Change & { id: string; at: number }

/** The version on the server. */
export interface App { commit: string }

/** When the server last sent a backup elsewhere, or 0, and whether that stopped
 *  working. The server says so: this copy may only be old. */
export interface Backup { at: number; late?: boolean }

export interface Status {
  syncing: boolean
  refreshing: boolean
  signedOut: boolean
  offline: boolean
  notPrivate: boolean
  reload: boolean
  diskLow: boolean
  speaks: boolean // the server can read posts aloud
  lastRun: number
  app: App
  backup: Backup | null // null if none are sent
  synced: boolean // has ever completed a sync
  queued: number
}

export interface Snapshot { feeds: Feed[]; sections: Section[]; saved: number[]; status: Status; lastExport: number }

export interface Delta { feeds?: Feed[]; sections?: Section[]; saved?: number[]; status?: Status; remote?: boolean; reset?: boolean }

export interface Window { items: Item[]; hasOlder: boolean; hasNewer: boolean }

/** What the last days' use adds up to. `times` are half hours and how often
 *  something was opened in them. */
export interface Stats { days: number; first: number; feeds: { id: number; visits: number; opened: number; skipped: number; saved: number; new: number }[]; times: [number, number][] }

/** A site the sources link to that isn't one of them. */
export interface Linked { site: string; feeds: number[]; posts: number }

export interface Candidate { url: string; title: string; site: string; items: { title: string; excerpt: string; published: number }[] }

/** What a link leads to, without what's around it on its page. */
export interface Article { title?: string; author?: string; published?: number; excerpt?: string; html: string }

/** Whether a source's posts start open. `here` is what this device has for all. */
export const startsOpen = (f: Pick<Feed, 'show'> | undefined, here: string) => (f?.show || here) !== 'collapsed'

export const nameOf = (f: Feed) => f.name || f.title || 'Untitled source'
