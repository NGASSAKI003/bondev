import { LangToggle, useLang, type Lang } from './i18n'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  memo,
  type FormEvent,
} from 'react'
import {
  getProgress,
  listProjects,
  markProjectUsed,
  toFrenchError,
  type ProgressResult,
  type Project,
} from './lib/api'
import {
  useAuthActions,
  useAuthSession,
  useAuthStats,
} from './lib/auth'
import {
  BADGE_FAMILY_META,
  COMMUNITY_META,
  QUEST_META,
  familyLabel,
  tierName,
} from './lib/badgeMeta'
import {
  PROGRESS_EVENT,
  notifyProgressChanged,
  type ProgressEventDetail,
} from './lib/events'
import { formatDateTime, formatRelativeDate, greetingNameFor } from './lib/format'
import { GUEST_USED_EXPLANATION } from './lib/guest'
import {
  levelFor,
  type BadgeFamily,
  type BadgeTier,
  type CommunityBadgeId,
  type LevelDefinition,
  type ProgressSummary,
} from './lib/progress'
import { normalizeSearchText, queryTokens, searchProjects, splitHighlight, findConcepts } from './lib/search'
import { GuestBanner } from './components/GuestBanner'
import { ShareButton } from './components/ShareButton'
import { buildHash, parseHash, type Route } from './lib/router'
import {
  applyEffects,
  decideDataSaver,
  readDataSaverPreference,
  readEffectsPreference,
  writeDataSaverPreference,
  writeEffectsPreference,
  type EffectsPreference,
} from './lib/effects'
import { shareUrlFor } from './lib/share'
import {
  clearRecentSearches,
  readRecentSearches,
  recentSearchesDisabled,
  recordRecentSearch,
  removeRecentSearch,
  setRecentSearchesDisabled,
} from './lib/recentSearches'
import {
  AnimatedNumber,
  Confetti,
  LivePoints,
  barStyle,
} from './components/motion'
import { navigationDirection, motionEnabled } from './lib/motion'
import { vibrate } from './lib/haptics'
import { navigateWithMotion } from './lib/viewTransition'
import {
  AccountLangToggle,
  BrandGradientDefs,
  Header,
  Icon,
  LevelEmblem,
  Primary,
  ProjectMonogram,
  ScreenSkeleton,
  StateArt,
  ThemeToggle,
  initialsFor,
  levelIndexFor,
} from './components/ui'
import type { Screen } from './screens/types'

const ShareProject = lazy(() =>
  import('./screens/ShareProjectScreen').then((module) => ({
    default: module.ShareProject,
  })),
)
const Help = lazy(() =>
  import('./screens/EntraideScreen').then((module) => ({
    default: module.Help,
  })),
)
const QuestionThread = lazy(() =>
  import('./screens/EntraideScreen').then((module) => ({
    default: module.QuestionThread,
  })),
)
const Add = lazy(() =>
  import('./screens/EntraideScreen').then((module) => ({
    default: module.Add,
  })),
)
const Profile = lazy(() =>
  import('./screens/ProfileScreen').then((module) => ({
    default: module.Profile,
  })),
)
const HowItWorks = lazy(() =>
  import('./screens/HowItWorksScreen').then((module) => ({
    default: module.HowItWorks,
  })),
)
const Diagnostic = lazy(() =>
  import('./screens/DiagnosticScreen').then((module) => ({
    default: module.Diagnostic,
  })),
)

const TUTORIAL_KEY_PREFIX = 'bondev-tutorial'
const SEEN_KEY_PREFIX = 'bondev-progress-seen'

const SCREEN_TITLES: Record<Screen, { fr: string; en: string }> = {
  login: { fr: 'Connexion', en: 'Sign in' },
  home: { fr: 'Accueil', en: 'Home' },
  results: { fr: 'Recherche', en: 'Search' },
  project: { fr: 'Projet', en: 'Project' },
  share: { fr: 'Partager un projet', en: 'Share a project' },
  help: { fr: 'Entraide', en: 'Help' },
  question: { fr: 'Question', en: 'Question' },
  add: { fr: 'Demander de l’aide', en: 'Ask for help' },
  profile: { fr: 'Profil', en: 'Profile' },
  how: { fr: 'Règles', en: 'Rules' },
  states: { fr: 'États', en: 'States' },
  diagnostic: { fr: 'Diagnostic', en: 'Diagnostics' },
  notFound: { fr: 'Page introuvable', en: 'Page not found' },
}

function screenForRoute(route: Route): Screen {
  switch (route.name) {
    case 'home':
    case 'results':
    case 'project':
    case 'help':
    case 'question':
    case 'share':
    case 'add':
    case 'profile':
    case 'how':
    case 'login':
    case 'states':
    case 'diagnostic':
    case 'notFound':
      return route.name
  }
}


const SEARCH_PLACEHOLDER: Record<Lang, string> = {
  fr: 'Décris ton besoin',
  en: 'Describe your need',
}

const GOOGLE_LOGIN_ENABLED = import.meta.env.VITE_ENABLE_GOOGLE === 'true'
const EMAIL_LOGIN_ENABLED = import.meta.env.VITE_ENABLE_EMAIL === 'true'

type Celebration =
  | { key: string; kind: 'level'; level: LevelDefinition }
  | { key: string; kind: 'badge'; family: BadgeFamily; tier: BadgeTier }
  | {
      key: string
      kind: 'specialty'
      technology: string
      tier: BadgeTier
    }
  | { key: string; kind: 'community'; id: CommunityBadgeId }
  | { key: string; kind: 'quest' }
  | { key: string; kind: 'challenge' }
  | { key: string; kind: 'validated' }

function milestonesFor(progress: ProgressSummary): Celebration[] {
  const items: Celebration[] = [
    {
      key: `level:${progress.level.current.min}`,
      kind: 'level',
      level: progress.level.current,
    },
  ]

  const families: BadgeFamily[] = ['help', 'share', 'useful', 'streak']
  for (const family of families) {
    const badge = progress.badges[family]
    if (badge.tier) {
      items.push({
        key: `badge:${family}:${badge.tier}`,
        kind: 'badge',
        family,
        tier: badge.tier,
      })
    }
  }

  for (const specialty of progress.badges.specialties) {
    if (!specialty.tier) continue
    items.push({
      key: `specialty:${specialty.technology.toLocaleLowerCase('fr')}:${specialty.tier}`,
      kind: 'specialty',
      technology: specialty.technology,
      tier: specialty.tier,
    })
  }

  for (const badge of progress.badges.community) {
    if (badge.unlocked) {
      items.push({
        key: `community:${badge.id}`,
        kind: 'community',
        id: badge.id,
      })
    }
  }

  if (progress.quest.allDone) {
    items.push({ key: `quest:${progress.week}`, kind: 'quest' })
  }
  if (progress.challenge.badgeUnlocked) {
    items.push({ key: `challenge:${progress.week}`, kind: 'challenge' })
  }

  return items
}

function navigatorSaveData(): boolean {
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean } }
  ).connection
  return connection?.saveData === true
}

function defaultDataSaver(): boolean {
  const storage = typeof localStorage === 'undefined' ? null : localStorage
  return decideDataSaver(
    readEffectsPreference(storage),
    readDataSaverPreference(storage),
    navigatorSaveData(),
  )
}

function tutorialKey(userId: string): string {
  return `${TUTORIAL_KEY_PREFIX}:${userId}`
}

function tutorialDone(userId: string): boolean {
  try {
    return localStorage.getItem(tutorialKey(userId)) === 'done'
  } catch {
    return true
  }
}

function finishTutorialFor(userId: string): void {
  try {
    localStorage.setItem(tutorialKey(userId), 'done')
  } catch {
    // Le tutoriel ne doit jamais bloquer l'application.
  }
}

function seenKey(userId: string): string {
  return `${SEEN_KEY_PREFIX}:${userId}`
}

function readSeenMilestones(userId: string): string[] | null {
  try {
    const stored = localStorage.getItem(seenKey(userId))
    if (!stored) return null
    const parsed: unknown = JSON.parse(stored)
    if (!Array.isArray(parsed)) return null
    return parsed.filter((item): item is string => typeof item === 'string')
  } catch {
    return null
  }
}

function writeSeenMilestones(userId: string, keys: string[]): void {
  try {
    localStorage.setItem(seenKey(userId), JSON.stringify(keys))
  } catch {
    // Pas de célébration persistante si le stockage est bloqué.
  }
}


const EXAMPLE_PREFIX = '[Exemple]'

function splitProjectTitle(title: string): { label: string; isExample: boolean } {
  const trimmed = title.trim()
  if (trimmed.startsWith(EXAMPLE_PREFIX)) {
    return {
      label: trimmed.slice(EXAMPLE_PREFIX.length).trim(),
      isExample: true,
    }
  }
  return { label: trimmed, isExample: false }
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'fr', { sensitivity: 'base' }),
  )
}

/** « 14 675 » devient « 14,7 k » (ou « 14.7k » en anglais). */
function formatCompactCount(value: number, lang: Lang): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return String(Math.trunc(value))
  const divisor = value >= 1_000_000 ? 1_000_000 : 1000
  const rounded = Math.round((value / divisor) * 10) / 10
  const number = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1).replace('.', lang === 'fr' ? ',' : '.')
  const suffix =
    divisor === 1_000_000
      ? lang === 'fr'
        ? ' M'
        : 'M'
      : lang === 'fr'
        ? ' k'
        : 'k'
  return `${number}${suffix}`
}

function sameText(a: string, b: string): boolean {
  return normalizeSearchText(a) === normalizeSearchText(b)
}

const AFRICAN_CONTEXT_TAGS = [
  'Mobile Money',
  'USSD',
  'hors-ligne',
  'faible connexion',
  'SMS',
  'agriculture',
  'comptabilité',
  'devises',
  'paiement',
]

const PROJECT_CACHE_KEY = 'bondev-projects-cache-v1'

type ProjectCache = {
  savedAt: number
  projects: Project[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isCachedProject(value: unknown): value is Project {
  if (!isRecord(value) || !isRecord(value.author)) return false
  return (
    typeof value.id === 'string' &&
    typeof value.author_id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.description === 'string' &&
    typeof value.repo_url === 'string' &&
    typeof value.license === 'string' &&
    isStringArray(value.technologies) &&
    isStringArray(value.tags) &&
    typeof value.stars === 'number' &&
    typeof value.github_stars === 'number' &&
    typeof value.last_activity === 'string' &&
    typeof value.created_at === 'string' &&
    typeof value.author.id === 'string' &&
    typeof value.author.pseudo === 'string' &&
    typeof value.author.display_name === 'string' &&
    typeof value.author.avatar_url === 'string'
  )
}

function readProjectCache(): ProjectCache | null {
  try {
    const raw = localStorage.getItem(PROJECT_CACHE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (
      !isRecord(parsed) ||
      typeof parsed.savedAt !== 'number' ||
      !Array.isArray(parsed.projects) ||
      !parsed.projects.every(isCachedProject)
    ) {
      return null
    }
    return { savedAt: parsed.savedAt, projects: parsed.projects }
  } catch {
    return null
  }
}

function saveProjectCache(projects: Project[], savedAt: number): void {
  try {
    localStorage.setItem(
      PROJECT_CACHE_KEY,
      JSON.stringify({ savedAt, projects }),
    )
  } catch {
    /* Le cache est un confort : l’application continue sans lui. */
  }
}


function PointsCard() {
  const { stats, statsLoading, statsError } = useAuthStats()
  const { refreshStats } = useAuthActions()
  const lang = useLang()
  const totalEarned = stats?.total_earned ?? 0
  const progress = levelFor(totalEarned).percent
  return (
    <section className="glass points-card">
      <div className="section-title">
        <h2>Mes points</h2>
        <span className="points-level">
          <LevelEmblem index={levelIndexFor(totalEarned)} size={24} />
          {stats?.level ?? '-'}
        </span>
      </div>
      <strong>
        <LivePoints value={stats?.balance ?? null} />{' '}
        <small>points disponibles</small>
      </strong>
      <div className="level">
        <i key={Math.round(progress)} style={barStyle(progress)} />
        <span>
          {stats ? (
            <>
              <AnimatedNumber value={stats.total_earned} />{' '}
              {lang === 'en' ? 'earned in total' : 'gagnés au total'}
            </>
          ) : statsLoading ? (
            'Chargement…'
          ) : (
            'Points indisponibles'
          )}
        </span>
      </div>
      {statsError && (
        <button className="link-btn" onClick={() => void refreshStats()}>
          Réessayer
        </button>
      )}
    </section>
  )
}
function Rising() {
  return (
    <section className="glass rising">
      <div className="section-title">
        <h2>Étoiles montantes</h2>
        <span>Cette semaine</span>
      </div>
      {[
        ['FM', 'Fatou M.', '+5 points'],
        ['KA', 'Koffi A.', '+4 points'],
        ['NA', 'Nadia A.', '+3 points'],
      ].map((p, i) => (
        <div className="rising-person" key={p[1]}>
          <i>{p[0]}</i>
          <p>
            <b>{p[1]}</b>
            <span>{p[2]} cette semaine</span>
          </p>
          <em>{i + 1}</em>
        </div>
      ))}
    </section>
  )
}
function WeekCard({
  progress,
  loading,
  error,
  fromCache,
  savedAt,
  onRetry,
  onHow,
}: {
  progress: ProgressSummary | null
  loading: boolean
  error: string | null
  fromCache: boolean
  savedAt: number | null
  onRetry: () => void
  onHow: () => void
}) {
  const lang = useLang()
  return (
    <section className="glass week-card" aria-labelledby="week-title">
      <div className="week-head">
        <div>
          <span className="week-flame" aria-hidden="true">
            <Icon name="flame" size={19} />
          </span>
          <div>
            <b id="week-title">
              {lang === 'en' ? 'Your week' : 'Ta semaine'}
            </b>
            <small>
              {progress
                ? lang === 'en'
                  ? `${progress.streak.current} week${progress.streak.current > 1 ? 's' : ''} in a row`
                  : `${progress.streak.current} semaine${progress.streak.current > 1 ? 's' : ''} d’affilée`
                : lang === 'en'
                  ? 'Progress'
                  : 'Progression'}
            </small>
          </div>
        </div>
        <button className="link-btn" type="button" onClick={onHow}>
          {lang === 'en' ? 'How it works' : 'Comment ça marche'}
        </button>
      </div>

      {loading && !progress ? (
        <p className="week-state" role="status">
          {lang === 'en' ? 'Loading your progress…' : 'Chargement de ta progression…'}
        </p>
      ) : progress ? (
        <>
          <div className="week-streak">
            <span className={progress.activeThisWeek ? 'active' : ''}>
              <Icon name="flame" size={24} />
            </span>
            <p>
              <b>{progress.streak.current}</b>
              <small>
                {lang === 'en'
                  ? progress.streak.current === 1
                    ? 'consecutive week'
                    : 'consecutive weeks'
                  : progress.streak.current === 1
                    ? 'semaine consécutive'
                    : 'semaines consécutives'}
              </small>
            </p>
            <em>
              {lang === 'en'
                ? `Best: ${progress.streak.best}`
                : `Record : ${progress.streak.best}`}
            </em>
          </div>
          <ul className="week-quest">
            {progress.quest.missions.map((mission) => {
              const meta = QUEST_META[mission.id]
              return (
                <li key={mission.id} className={mission.done ? 'done' : ''}>
                  <span aria-hidden="true">
                    {mission.done && <Icon name="check" size={13} />}
                  </span>
                  <small>{meta.label[lang]}</small>
                </li>
              )
            })}
          </ul>
          <p className="week-joker">
            {progress.streak.jokersUsed > 0
              ? lang === 'en'
                ? `${progress.streak.jokersUsed} joker${progress.streak.jokersUsed > 1 ? 's' : ''} used in this streak.`
                : `${progress.streak.jokersUsed} joker${progress.streak.jokersUsed > 1 ? 's' : ''} utilisé${progress.streak.jokersUsed > 1 ? 's' : ''} dans cette série.`
              : lang === 'en'
                ? 'A joker forgives 1 missed week out of 4.'
                : 'Un joker pardonne 1 semaine manquée sur 4.'}
          </p>
          {fromCache && savedAt && (
            <small className="cache-date">
              {lang === 'en' ? 'Last update: ' : 'Dernière mise à jour : '}
              {formatDateTime(savedAt, lang)}
            </small>
          )}
        </>
      ) : (
        <div className="week-state" role="status">
          <p>{error ?? (lang === 'en' ? 'Progress unavailable' : 'Progression indisponible')}</p>
          <button className="link-btn" type="button" onClick={onRetry}>
            {lang === 'en' ? 'Try again' : 'Réessayer'}
          </button>
        </div>
      )}
    </section>
  )
}

function ImpactStrip({
  totals,
  loading,
}: {
  totals: ProgressSummary['totals'] | null
  loading: boolean
}) {
  const lang = useLang()
  const number = (value: number) =>
    new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'fr-FR').format(value)
  const plural = (
    count: number | null | undefined,
    one: string,
    many: string,
  ) => (count === 1 ? one : many)
  const items = [
    {
      icon: 'check',
      value: totals?.resolvedQuestions,
      label: lang === 'en'
        ? plural(totals?.resolvedQuestions, 'question solved', 'questions solved')
        : plural(totals?.resolvedQuestions, 'question résolue', 'questions résolues'),
    },
    {
      icon: 'code',
      value: totals?.projects,
      label: lang === 'en'
        ? plural(totals?.projects, 'project shared', 'projects shared')
        : plural(totals?.projects, 'projet partagé', 'projets partagés'),
    },
    {
      icon: 'handshake',
      value: totals?.members,
      label: lang === 'en'
        ? plural(totals?.members, 'member', 'members')
        : plural(totals?.members, 'membre', 'membres'),
    },
  ]
  return (
    <section
      className="impact-strip"
      aria-label={lang === 'en' ? 'Community impact' : 'Impact de la communauté'}
      aria-live="polite"
      aria-busy={loading}
    >
      {items.map((item) => (
        <div key={item.label}>
          <span aria-hidden="true">
            <Icon name={item.icon} size={17} />
          </span>
          <b>{item.value == null ? '—' : number(item.value)}</b>
          <small>{item.label}</small>
        </div>
      ))}
    </section>
  )
}

function HighlightedText({
  text,
  query,
}: {
  text: string
  query?: string
}) {
  const tokens = useMemo(() => queryTokens(query ?? ''), [query])
  if (tokens.length === 0) return <>{text}</>
  return (
    <>
      {splitHighlight(text, tokens).map((part, index) =>
        part.match ? (
          <mark key={index}>{part.text}</mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  )
}

/** Vrai quand la liste de suggestions sera réellement rendue. */
function hasSearchSuggestions(query: string): boolean {
  return findConcepts(query).length > 0
}

function SearchSuggestions({
  query,
  onPick,
  inputId,
}: {
  query: string
  onPick: (value: string) => void
  inputId: string
}) {
  const lang = useLang()
  const concepts = useMemo(() => findConcepts(query).slice(0, 5), [query])
  if (concepts.length === 0) return null
  return (
    <div
      className="search-suggestions"
      id={`${inputId}-suggestions`}
      role="listbox"
      aria-label={lang === 'en' ? 'Search suggestions' : 'Suggestions de recherche'}
    >
      {concepts.map((concept) => (
        <button
          key={concept.id}
          type="button"
          role="option"
          aria-selected={false}
          onClick={() => onPick(concept.label[lang])}
        >
          <Icon name="search" size={14} />
          {concept.label[lang]}
        </button>
      ))}
    </div>
  )
}

function RecentSearches({
  items,
  disabled,
  onPick,
  onRemove,
  onClear,
  onDisable,
  onEnable,
}: {
  items: string[]
  disabled: boolean
  onPick: (value: string) => void
  onRemove: (value: string) => void
  onClear: () => void
  onDisable: () => void
  onEnable: () => void
}) {
  const lang = useLang()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutside = (event: PointerEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setMenuOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  useEffect(() => {
    if (disabled || items.length === 0) setMenuOpen(false)
  }, [disabled, items.length])

  if (disabled) {
    return (
      <p className="recent-search-off">
        {lang === 'en'
          ? 'Recent searches are turned off.'
          : 'Les recherches récentes sont désactivées.'}{' '}
        <button type="button" onClick={onEnable}>
          {lang === 'en' ? 'Turn back on' : 'Réactiver'}
        </button>
      </p>
    )
  }
  if (items.length === 0) return null
  return (
    <div className="recent-searches">
      <span className="recent-label">
        {lang === 'en' ? 'Recent' : 'Récent'}
      </span>
      <div className="recent-list">
        {items.map((item) => (
          <span className="recent-chip" key={item}>
            <button type="button" onClick={() => onPick(item)}>
              {item}
            </button>
            <button
              type="button"
              className="recent-remove"
              onClick={() => onRemove(item)}
              aria-label={
                lang === 'en' ? `Remove ${item}` : `Retirer ${item}`
              }
            >
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
      </div>
      <div className="recent-menu" ref={menuRef}>
        <button
          type="button"
          className="recent-menu-trigger"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? 'recent-searches-menu' : undefined}
          aria-label={
            lang === 'en'
              ? 'Recent search options'
              : 'Options des recherches récentes'
          }
          onClick={() => setMenuOpen((open) => !open)}
        >
          ⋯
        </button>
        {menuOpen && (
          <div
            className="recent-menu-panel"
            id="recent-searches-menu"
            role="menu"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                onClear()
              }}
            >
              {lang === 'en' ? 'Clear' : 'Effacer'}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                onDisable()
              }}
            >
              {lang === 'en' ? 'Turn off' : 'Désactiver'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function NotFound({ go }: { go: (screen: Screen) => void }) {
  const lang = useLang()
  return (
    <main className="screen">
      <Header logo />
      <section className="glass empty notfound">
        <span className="notfound-code" aria-hidden="true">
          404
        </span>
        <h1>
          {lang === 'en' ? 'This page took a wrong turn' : 'Cette page s’est égarée'}
        </h1>
        <p>
          {lang === 'en'
            ? 'The link may be old, or the page may have moved. The catalogue is still right here.'
            : 'Le lien est peut-être ancien, ou la page a déménagé. Le catalogue, lui, est toujours là.'}
        </p>
        <Primary onClick={() => go('home')}>
          {lang === 'en' ? 'Back home' : 'Retour à l’accueil'}
        </Primary>
      </section>
    </main>
  )
}

function ProjectCardBase({
  project,
  compact = false,
  open,
  why,
  query,
}: {
  project: Project
  compact?: boolean
  open: () => void
  why?: string
  query?: string
}) {
  const lang = useLang()
  const { label, isExample } = splitProjectTitle(project.title)
  const language = project.technologies[0] ?? ''
  const license = project.license.trim()
  const githubStars =
    project.github_stars > 0
      ? `${formatCompactCount(project.github_stars, lang)} ${
          lang === 'en' ? 'on GitHub' : 'sur GitHub'
        }`
      : ''
  const hasMeta = Boolean(language || license || githubStars)

  return (
    <article className={`glass project ${compact ? 'compact' : ''}`}>
      <ProjectMonogram name={label} seed={project.id} compact={compact} />
      <div className="project-body">
        <div className="project-heading">
          <h3>
            <HighlightedText text={label} query={query} />
          </h3>
          {isExample && (
            <span className="badge-example">
              {lang === 'en' ? 'Example' : 'Exemple'}
            </span>
          )}
        </div>
        <p>
          <HighlightedText
            text={
              project.description ||
              (lang === 'en' ? 'No description yet.' : 'Pas encore de description.')
            }
            query={query}
          />
        </p>
        {why && (
          <p className="why">
            <b>Pourquoi ce projet :</b>{' '}
            <HighlightedText text={why} query={query} />
          </p>
        )}
        {!compact && hasMeta && (
          <div className="meta">
            {language && <span>{language}</span>}
            {license && <span>{license}</span>}
            {githubStars && (
              <span className="github-stars">
                <Icon name="github" size={12} /> {githubStars}
              </span>
            )}
          </div>
        )}
      </div>
      {compact ? (
        <button
          className="arrow"
          onClick={open}
          aria-label={lang === 'en' ? 'View project' : 'Voir le projet'}
        >
          <Icon name="arrow" />
        </button>
      ) : (
        <button className="secondary" onClick={open}>
          {lang === 'en' ? 'View project' : 'Voir le projet'}{' '}
          <Icon name="arrow" size={18} />
        </button>
      )}
    </article>
  )
}

/**
 * Les cartes sont mémorisées : changer un filtre ou afficher 20 résultats de
 * plus ne re-rend pas les cartes déjà présentes. La fonction `open` est
 * recréée à chaque rendu du parent mais capture toujours le même projet.
 */
const ProjectCard = memo(
  ProjectCardBase,
  (previous, next) =>
    previous.project === next.project &&
    previous.compact === next.compact &&
    previous.why === next.why &&
    previous.query === next.query,
)

function ProjectSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`glass project skeleton-project ${compact ? 'compact' : ''}`}
      aria-hidden="true"
    >
      <div className="project-icon skeleton-block" />
      <div className="project-body">
        <i className="skeleton-line wide" />
        <i className="skeleton-line" />
        <i className="skeleton-line short" />
      </div>
      {compact && <span className="skeleton-dot" />}
    </div>
  )
}

function CacheNotice({
  savedAt,
  error,
  onRetry,
}: {
  savedAt: number | null
  error: string | null
  onRetry: () => void
}) {
  const lang = useLang()
  return (
    <div className="glass cache-note" role="status">
      <Icon name="wifi" />
      <div>
        <b>
          {lang === 'en' ? 'Last update:' : 'Dernière mise à jour :'}{' '}
          {savedAt ? formatDateTime(savedAt, lang) : '—'}
        </b>
        <span>
          {error ||
            (lang === 'en'
              ? 'The catalogue is shown from this device.'
              : 'Le catalogue est affiché depuis cet appareil.')}
        </span>
      </div>
      <button className="link-btn" onClick={onRetry} type="button">
        {lang === 'en' ? 'Try again' : 'Réessayer'}
      </button>
    </div>
  )
}

function CatalogueError({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  const lang = useLang()
  return (
    <section className="glass empty catalogue-error" role="status">
      <StateArt kind="error" />
      <h2>
        {lang === 'en' ? 'The catalogue is unavailable' : 'Le catalogue est indisponible'}
      </h2>
      <p>{message}</p>
      <button className="secondary catalogue-retry" onClick={onRetry}>
        <Icon name="refresh" size={18} />{' '}
        {lang === 'en' ? 'Try again' : 'Réessayer'}
      </button>
    </section>
  )
}
function Login() {
  const {
    signInWithGitHub,
    signInWithGoogle,
    signInWithEmail,
    signInAnonymously,
  } = useAuthActions()
  const { authNotice, setAuthNotice } = useAuthSession()
  const [emailOpen, setEmailOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState<
    'github' | 'google' | 'email' | 'guest' | null
  >(null)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  const handleGitHub = async () => {
    setError(null)
    setAuthNotice(null)
    setBusy('github')
    const result = await signInWithGitHub()
    if (result.error) {
      setError(result.error)
      setBusy(null)
    }
  }

  const handleGoogle = async () => {
    setError(null)
    setAuthNotice(null)
    setBusy('google')
    const result = await signInWithGoogle()
    if (result.error) {
      setError(result.error)
      setBusy(null)
    }
  }

  const handleEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError(null)
    setAuthNotice(null)
    setBusy('email')
    const result = await signInWithEmail(email)
    if (result.error) {
      setError(result.error)
      setBusy(null)
      return
    }
    setBusy(null)
    setSent(true)
  }

  const handleGuest = async () => {
    setError(null)
    setAuthNotice(null)
    setBusy('guest')
    const result = await signInAnonymously()
    if (result.error) {
      setError(result.error)
      setBusy(null)
    }
  }

  return (
    <main className="login" id="contenu" tabIndex={-1}>
      <div className="login-theme">
        <LangToggle />
        <ThemeToggle />
      </div>
      <section className="login-brand">
        <img
          src="/assets/bondev-logo-192.webp"
          srcSet="/assets/bondev-logo-192.webp 192w, /assets/bondev-logo-384.webp 384w"
          sizes="164px"
          width={192}
          height={192}
          alt="Logo Bondev, deux personnes qui s'entraident"
        />
        <h1>Bondev</h1>
        <p>Ensemble, on va plus loin</p>
      </section>
      <section className="login-actions">
        <Primary
          onClick={() => void handleGitHub()}
          icon="github"
          disabled={busy !== null}
          loading={busy === 'github'}
        >
          Continuer avec GitHub
        </Primary>
        {GOOGLE_LOGIN_ENABLED && (
          <button
            className="google-btn"
            onClick={() => void handleGoogle()}
            disabled={busy !== null}
            type="button"
          >
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.7v3h3.9c2.3-2.1 3.5-5.2 3.5-8.9z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.5 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.4 14.4a7.2 7.2 0 0 1 0-4.8V6.5H1.4a12 12 0 0 0 0 11z"
              />
              <path
                fill="#EA4335"
                d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.5l4 3.1C6.3 6.9 8.9 4.8 12 4.8z"
              />
            </svg>
            Continuer avec Google
          </button>
        )}
        {EMAIL_LOGIN_ENABLED && (sent ? (
          <div className="login-success" role="status">
            <Icon name="mail" size={30} />
            <b>Vérifie ta boîte mail</b>
            <p>Le lien peut prendre une minute. Pense à vérifier tes spams.</p>
            <button
              className="textbtn"
              onClick={() => {
                setSent(false)
                setError(null)
              }}
              type="button"
            >
              Utiliser une autre adresse
            </button>
          </div>
        ) : emailOpen ? (
          <form className="email-form" onSubmit={handleEmail}>
            <label className="email-label" htmlFor="login-email">
              Ton adresse email
            </label>
            <input
              id="login-email"
              className="text-input"
              type="email"
              autoComplete="email"
              required
              placeholder="ton@email.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={busy !== null}
            />
            <button
              className="email-btn"
              type="submit"
              disabled={busy !== null}
              aria-busy={busy === 'email' || undefined}
            >
              <Icon name="mail" />
              {busy === 'email' ? 'Envoi…' : 'Envoyer le lien'}
            </button>
            <p className="email-hint">
              Envoie un lien de connexion à ton adresse email.
            </p>
          </form>
        ) : (
          <button
            className="email-btn"
            onClick={() => {
              setEmailOpen(true)
              setError(null)
            }}
            disabled={busy !== null}
            type="button"
          >
            <Icon name="mail" />
            Utiliser mon email
          </button>
        ))}
        <button
          className="email-btn guest-login-btn"
          onClick={() => void handleGuest()}
          disabled={busy !== null}
          aria-busy={busy === 'guest' || undefined}
          type="button"
        >
          <Icon name="user" />
          Essayer sans compte
        </button>
        {(error || authNotice) && (
          <p className="login-error" role="alert">
            {error ?? authNotice}
          </p>
        )}
        {!sent && <small>Trouve. Partage. Avance.</small>}
      </section>
    </main>
  )
}
function Home({
  go,
  projects,
  loading,
  error,
  fromCache,
  savedAt,
  onRetry,
  onSearch,
  openProject,
  progress,
  progressLoading,
  progressError,
  progressFromCache,
  progressSavedAt,
  onProgressRetry,
  onHow,
  recentSearches,
  recentDisabled,
  onRemoveRecent,
  onClearRecent,
  onDisableRecent,
  onEnableRecent,
}: {
  go: (s: Screen) => void
  projects: Project[] | null
  loading: boolean
  error: string | null
  fromCache: boolean
  savedAt: number | null
  onRetry: () => void
  onSearch: (query: string) => void
  openProject: (project: Project, from: Screen) => void
  progress: ProgressSummary | null
  progressLoading: boolean
  progressError: string | null
  progressFromCache: boolean
  progressSavedAt: number | null
  onProgressRetry: () => void
  onHow: () => void
  recentSearches: string[]
  recentDisabled: boolean
  onRemoveRecent: (value: string) => void
  onClearRecent: () => void
  onDisableRecent: () => void
  onEnableRecent: () => void
}) {
  const { profile } = useAuthSession()
  const lang = useLang()
  const [draft, setDraft] = useState('')
  const greetingName = greetingNameFor(
    profile?.display_name,
    profile?.pseudo,
    lang,
  )
  const greetingAvatar = profile?.avatar_url.startsWith('https://')
    ? profile.avatar_url
    : ''
  const showSuggestions = hasSearchSuggestions(draft)
  const recent = projects?.slice(0, 3) ?? []
  const examples =
    lang === 'en'
      ? [
          { label: 'Mobile Money', icon: 'wallet' },
          { label: 'Stock management', icon: 'box' },
          { label: 'Works offline', icon: 'wifi' },
        ]
      : [
          { label: 'Mobile Money', icon: 'wallet' },
          { label: 'Gestion de stock', icon: 'box' },
          { label: 'Fonctionne hors-ligne', icon: 'wifi' },
        ]
  const showSmartHint = recentDisabled || recentSearches.length === 0

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSearch(draft.trim())
  }

  return (
    <main className="screen">
      <Header logo />
      <div className="home-layout">
        <div className="home-main">
          <section className="hero">
            <div className="home-greeting">
              <span className="greeting-avatar" aria-hidden="true">
                {greetingAvatar ? (
                  <img src={greetingAvatar} alt="" />
                ) : (
                  initialsFor(greetingName, profile?.pseudo ?? '')
                )}
              </span>
              <p className="eyebrow">
                {lang === 'en' ? 'Hello' : 'Bonjour'}, {greetingName}
              </p>
            </div>
            <h1>
              Que veux-tu <span>construire ?</span>
            </h1>
            <form className="searchbox search-form" onSubmit={submit}>
              <Icon name="search" />
              <input
                id="home-search"
                type="search"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  // Entrée valide la recherche immédiatement, y compris sur
                  // les navigateurs mobiles où la touche « rechercher » ne
                  // déclenche pas toujours la soumission implicite du form.
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    onSearch(draft.trim())
                  }
                }}
                placeholder={SEARCH_PLACEHOLDER[lang]}
                aria-label={
                  lang === 'en'
                    ? 'Search the project catalogue'
                    : 'Rechercher dans le catalogue'
                }
                aria-controls={
                  showSuggestions ? 'home-search-suggestions' : undefined
                }
                aria-keyshortcuts="Control+K"
                autoComplete="off"
                inputMode="search"
                enterKeyHint="search"
                spellCheck={false}
              />
              <kbd>Ctrl + K</kbd>
              <button
                type="submit"
                className="search-submit"
                aria-label={lang === 'en' ? 'Search' : 'Rechercher'}
              >
                <Icon name="search" size={20} gradient />
              </button>
            </form>
            <SearchSuggestions
              query={draft}
              inputId="home-search"
              onPick={(value) => {
                setDraft(value)
                onSearch(value)
              }}
            />
            <RecentSearches
              items={recentSearches}
              disabled={recentDisabled}
              onPick={onSearch}
              onRemove={onRemoveRecent}
              onClear={onClearRecent}
              onDisable={onDisableRecent}
              onEnable={onEnableRecent}
            />
            {showSmartHint && (
              <p className="smart">
                ✦{' '}
                {lang === 'en'
                  ? 'Smart search: describe your need.'
                  : 'Recherche intelligente : décris ton besoin.'}
              </p>
            )}
            <div className="chips-wrap">
              <div className="chips example-chips">
                {examples.map((example) => (
                  <button
                    key={example.label}
                    onClick={() => onSearch(example.label)}
                    type="button"
                  >
                    <Icon name={example.icon} size={16} />
                    {example.label}
                  </button>
                ))}
              </div>
            </div>
          </section>
          <WeekCard
            progress={progress}
            loading={progressLoading}
            error={progressError}
            fromCache={progressFromCache}
            savedAt={progressSavedAt}
            onRetry={onProgressRetry}
            onHow={onHow}
          />
          <ImpactStrip
            totals={progress?.totals ?? null}
            loading={progressLoading}
          />
          <div className="tablet-cards">
            <PointsCard />
            <Rising />
          </div>
          {fromCache && projects && (
            <CacheNotice savedAt={savedAt} error={error} onRetry={onRetry} />
          )}
          <section className="section">
            <div className="section-title">
              <h2>Projets récents</h2>
              <button onClick={() => onSearch('')} type="button">
                Tout voir
              </button>
            </div>
            {loading && !projects ? (
              <div className="list project-grid">
                {[0, 1, 2].map((item) => (
                  <ProjectSkeleton key={item} compact />
                ))}
              </div>
            ) : recent.length > 0 ? (
              <div className="list project-grid">
                {recent.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    compact
                    open={() => openProject(project, 'home')}
                  />
                ))}
              </div>
            ) : error && !projects ? (
              <CatalogueError message={error} onRetry={onRetry} />
            ) : (
              <section className="glass empty catalogue-empty">
                <StateArt kind="first" />
                <h2>
                  {lang === 'en'
                    ? 'No projects yet'
                    : 'Aucun projet pour le moment'}
                </h2>
                <p>
                  {lang === 'en'
                    ? 'Share the first project with the community.'
                    : 'Partage le premier projet avec la communauté.'}
                </p>
                <button className="secondary" onClick={() => go('share')}>
                  {lang === 'en' ? 'Share a project' : 'Partager un projet'}
                </button>
              </section>
            )}
          </section>
        </div>
        <aside className="home-aside">
          <PointsCard />
          <Rising />
        </aside>
      </div>
    </main>
  )
}
type FilterOption = {
  value: string
  /** Nombre de projets qui utilisent cette option, quand c'est pertinent. */
  count?: number
}

type FilterGroup = {
  title: string
  options: FilterOption[]
  selected: string[]
  onToggle: (value: string) => void
  /** Nombre d'options visibles avant le bouton « Voir plus ». */
  limit?: number
}

function FilterGroupSection({ group }: { group: FilterGroup }) {
  const [expanded, setExpanded] = useState(false)
  const limit = group.limit ?? group.options.length
  const hasMore = group.options.length > limit
  const visibleOptions =
    hasMore && !expanded
      ? group.options.filter(
          (option, index) =>
            index < limit || group.selected.includes(option.value),
        )
      : group.options

  return (
    <fieldset>
      <legend>{group.title}</legend>
      {group.options.length === 0 ? (
        <small className="filter-empty">Aucune option</small>
      ) : (
        visibleOptions.map((option) => (
          <label key={option.value}>
            <input
              type="checkbox"
              checked={group.selected.includes(option.value)}
              onChange={() => group.onToggle(option.value)}
            />
            <span>{option.value}</span>
            {typeof option.count === 'number' && (
              <small className="filter-count">{option.count}</small>
            )}
          </label>
        ))
      )}
      {hasMore && (
        <button
          className="link-btn filter-more"
          onClick={() => setExpanded((current) => !current)}
          type="button"
        >
          {expanded ? 'Voir moins' : 'Voir plus'}
        </button>
      )}
    </fieldset>
  )
}

function Filters({
  groups,
  activeCount,
  onReset,
}: {
  groups: FilterGroup[]
  activeCount: number
  onReset: () => void
}) {
  return (
    <aside className="glass filters">
      <div className="filter-heading">
        <h2>Filtres</h2>
        {activeCount > 0 && (
          <button className="link-btn" onClick={onReset} type="button">
            Réinitialiser
          </button>
        )}
      </div>
      {groups.map((group) => (
        <FilterGroupSection key={group.title} group={group} />
      ))}
    </aside>
  )
}
function Results({
  go,
  query,
  setQuery,
  projects,
  loading,
  error,
  fromCache,
  savedAt,
  onRetry,
  openProject,
  onSubmitSearch,
  onPickSuggestion,
  recentSearches,
  recentDisabled,
  onRemoveRecent,
  onClearRecent,
  onDisableRecent,
  onEnableRecent,
  onBack,
}: {
  go: (s: Screen) => void
  query: string
  setQuery: (value: string) => void
  projects: Project[] | null
  loading: boolean
  error: string | null
  fromCache: boolean
  savedAt: number | null
  onRetry: () => void
  openProject: (project: Project, from: Screen) => void
  onSubmitSearch: (value: string) => void
  onPickSuggestion: (value: string) => void
  recentSearches: string[]
  recentDisabled: boolean
  onRemoveRecent: (value: string) => void
  onClearRecent: () => void
  onDisableRecent: () => void
  onEnableRecent: () => void
  onBack: () => void
}) {
  const lang = useLang()
  const [filters, setFilters] = useState(false)
  // La saisie vit dans cet écran : taper une requête ne re-rend plus App.
  const [draft, setDraft] = useState(query)
  const [visibleCount, setVisibleCount] = useState(20)
  // Les cartes arrivent par petits lots : le premier écran peint vite, le
  // reste se complète hors du chemin critique. La page reste de 20 résultats.
  const [renderedResults, setRenderedResults] = useState(8)
  const [selectedTechnologies, setSelectedTechnologies] = useState<string[]>([])
  const [selectedLicenses, setSelectedLicenses] = useState<string[]>([])
  const [selectedContexts, setSelectedContexts] = useState<string[]>([])

  useEffect(() => {
    setDraft(query)
  }, [query])

  useEffect(() => {
    setVisibleCount(20)
  }, [draft, selectedTechnologies, selectedLicenses, selectedContexts])

  const closeFilters = useCallback(() => {
    setFilters(false)
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.filter-trigger')?.focus()
    })
  }, [])

  useEffect(() => {
    if (!filters) return
    const before = document.activeElement as HTMLElement | null
    document
      .querySelector<HTMLElement>('.filter-panel .filter-close')
      ?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setFilters(false)
      ;(before ?? document.querySelector<HTMLElement>('.filter-trigger'))?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [filters])

  /**
   * Les technologies sont regroupées sans tenir compte de la casse, puis
   * classées par nombre de projets. Seules les 12 premières sont visibles
   * tant que l'utilisateur n'a pas cliqué sur « Voir plus ».
   */
  const technologyOptions = useMemo<FilterOption[]>(() => {
    const counts = new Map<string, { value: string; count: number }>()
    for (const project of projects ?? []) {
      const seen = new Set<string>()
      for (const raw of project.technologies) {
        const value = raw.trim()
        if (!value) continue
        const key = normalizeSearchText(value)
        if (!key || seen.has(key)) continue
        seen.add(key)
        const existing = counts.get(key)
        if (existing) existing.count += 1
        else counts.set(key, { value, count: 1 })
      }
    }
    return [...counts.values()]
      .sort(
        (a, b) =>
          b.count - a.count ||
          a.value.localeCompare(b.value, 'fr', { sensitivity: 'base' }),
      )
      .map(({ value, count }) => ({ value, count }))
  }, [projects])
  const availableLicenses = useMemo(
    () =>
      uniqueSorted((projects ?? []).map((project) => project.license)).map(
        (value) => ({ value }),
      ),
    [projects],
  )
  const availableContexts = useMemo(() => {
    const tags = (projects ?? []).flatMap((project) => project.tags)
    return AFRICAN_CONTEXT_TAGS.filter((context) =>
      tags.some((tag) => sameText(tag, context)),
    ).map((value) => ({ value }))
  }, [projects])

  const outcome = useMemo(
    () => searchProjects(projects ?? [], draft),
    [projects, draft],
  )

  const visible = useMemo(
    () =>
      outcome.results.filter(({ project }) => {
        const technologyOk =
          selectedTechnologies.length === 0 ||
          selectedTechnologies.some((technology) =>
            project.technologies.some((item) => sameText(item, technology)),
          )
        const licenseOk =
          selectedLicenses.length === 0 ||
          selectedLicenses.some((license) =>
            sameText(project.license, license),
          )
        const contextOk =
          selectedContexts.length === 0 ||
          selectedContexts.some((context) =>
            project.tags.some((tag) => sameText(tag, context)),
          )
        return technologyOk && licenseOk && contextOk
      }),
    [outcome.results, selectedTechnologies, selectedLicenses, selectedContexts],
  )

  const activeFilterCount =
    selectedTechnologies.length +
    selectedLicenses.length +
    selectedContexts.length

  const toggle = (
    setter: (updater: (current: string[]) => string[]) => void,
  ) => (value: string) => {
    setter((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    )
  }

  const resetFilters = () => {
    setSelectedTechnologies([])
    setSelectedLicenses([])
    setSelectedContexts([])
  }

  const count = visible.length
  const paged = visible.slice(0, visibleCount)

  useEffect(() => {
    setRenderedResults(Math.min(8, visible.length))
  }, [
    draft,
    selectedContexts,
    selectedLicenses,
    selectedTechnologies,
    visible.length,
    visibleCount,
  ])

  useEffect(() => {
    if (renderedResults >= paged.length) return
    const timer = window.setTimeout(() => {
      setRenderedResults((current) =>
        Math.min(current + 6, paged.length),
      )
    }, 120)
    return () => window.clearTimeout(timer)
  }, [paged.length, renderedResults])

  const renderedPage = paged.slice(0, renderedResults)
  const title =
    loading && !projects
      ? lang === 'en'
        ? 'Catalogue'
        : 'Catalogue'
      : lang === 'en'
        ? `${count} project${count === 1 ? '' : 's'} found`
        : `${count} projet${count === 1 ? '' : 's'} trouvé${count === 1 ? '' : 's'}`

  const understood = lang === 'en' ? outcome.understoodEn : outcome.understood
  const showSuggestions = hasSearchSuggestions(draft)

  // Entrée valide la recherche : le clavier mobile se referme et la liste
  // revient dans le champ de vision, sans perdre la saisie.
  const submitSearch = () => {
    const input = document.getElementById('catalogue-search')
    input?.blur()
    document
      .querySelector('.results-layout')
      ?.scrollIntoView({
        block: 'nearest',
        behavior: motionEnabled() ? 'smooth' : 'auto',
      })
  }

  return (
    <main className="screen">
      <Header title={title} back={onBack} />
      <form
        className="query glass"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmitSearch(draft)
          submitSearch()
        }}
      >
        <Icon name="search" size={20} />
        <input
          id="catalogue-search"
          className="query-input"
          type="search"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setQuery(event.target.value)
          }}
          placeholder="Décris ton besoin : ex. gérer le stock d’une boutique"
          aria-label={
            lang === 'en'
              ? 'Search the project catalogue'
              : 'Rechercher dans le catalogue'
          }
          aria-controls={
            showSuggestions ? 'catalogue-search-suggestions' : undefined
          }
          aria-keyshortcuts="Control+K"
          autoComplete="off"
          inputMode="search"
          enterKeyHint="search"
          spellCheck={false}
        />
        {draft && (
          <button
            className="query-clear"
            onClick={() => {
              setDraft('')
              setQuery('')
            }}
            type="button"
            aria-label={lang === 'en' ? 'Clear search' : 'Effacer la recherche'}
          >
            <Icon name="close" size={16} />
          </button>
        )}
        <button
          className="filter-trigger"
          onClick={() => setFilters(true)}
          type="button"
          aria-expanded={filters}
          aria-controls="filters-panel"
        >
          {lang === 'en' ? 'Filters' : 'Filtres'}
          {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
        </button>
      </form>
      <SearchSuggestions
        query={draft}
        inputId="catalogue-search"
        onPick={(value) => {
          setDraft(value)
          onPickSuggestion(value)
        }}
      />
      <RecentSearches
        items={recentSearches}
        disabled={recentDisabled}
        onPick={onPickSuggestion}
        onRemove={onRemoveRecent}
        onClear={onClearRecent}
        onDisable={onDisableRecent}
        onEnable={onEnableRecent}
      />
      {draft.trim() && understood && (
        <section className="glass understood">
          <b>✦ Bondev a compris :</b> {understood}
        </section>
      )}
      {fromCache && projects && (
        <CacheNotice savedAt={savedAt} error={error} onRetry={onRetry} />
      )}
      <div className="results-layout">
        <div id="filters-panel" className={`filter-panel ${filters ? 'open' : ''}`}>
          <button
            className="filter-close"
            onClick={closeFilters}
            type="button"
          >
            {lang === 'en' ? 'Close' : 'Fermer'}
          </button>
          <Filters
            groups={[
              {
                title: 'Technologie',
                options: technologyOptions,
                selected: selectedTechnologies,
                onToggle: toggle(setSelectedTechnologies),
                limit: 12,
              },
              {
                title: 'Licence',
                options: availableLicenses,
                selected: selectedLicenses,
                onToggle: toggle(setSelectedLicenses),
              },
              {
                title: 'Contexte africain',
                options: availableContexts,
                selected: selectedContexts,
                onToggle: toggle(setSelectedContexts),
              },
            ]}
            activeCount={activeFilterCount}
            onReset={resetFilters}
          />
        </div>
        <div>
          {loading && !projects ? (
            <div className="list results" aria-busy="true">
              {[0, 1, 2, 3].map((item) => (
                <ProjectSkeleton key={item} />
              ))}
            </div>
          ) : !projects && error ? (
            <CatalogueError message={error} onRetry={onRetry} />
          ) : visible.length > 0 ? (
            <>
              <div className="list results">
                {renderedPage.map((result) => (
                  <ProjectCard
                    key={result.project.id}
                    project={result.project}
                    why={lang === 'en' ? result.whyEn : result.why}
                    query={draft}
                    open={() => openProject(result.project, 'results')}
                  />
                ))}
              </div>
              {visible.length > paged.length && (
                <>
                  <p className="list-more-note">
                    {lang === 'en'
                      ? `${paged.length} of ${visible.length} projects shown`
                      : `${paged.length} projets sur ${visible.length} affichés`}
                  </p>
                  <button
                    className="load-more"
                    type="button"
                    onClick={() => setVisibleCount((value) => value + 20)}
                  >
                    {lang === 'en' ? 'Show more' : 'Voir plus'}
                  </button>
                </>
              )}
            </>
          ) : outcome.results.length > 0 && activeFilterCount > 0 ? (
            <section className="glass empty results-empty">
              <StateArt kind="search" />
              <h2>
                {lang === 'en'
                  ? 'No projects match these filters'
                  : 'Aucun projet ne correspond à ces filtres'}
              </h2>
              <p>
                {lang === 'en'
                  ? 'Remove a filter or try another combination.'
                  : 'Retire un filtre ou essaie une autre combinaison.'}
              </p>
              <button className="secondary" onClick={resetFilters}>
                {lang === 'en' ? 'Reset filters' : 'Réinitialiser les filtres'}
              </button>
            </section>
          ) : (
            <section className="glass empty results-empty">
              <StateArt kind="search" />
              <h2>
                {lang === 'en'
                  ? 'Nothing matches yet'
                  : 'Rien ne correspond pour l’instant'}
              </h2>
              <p>
                {lang === 'en'
                  ? 'Try simpler words, or ask a developer for help.'
                  : 'Essaie des mots plus simples, ou demande de l’aide à un développeur.'}
              </p>
            </section>
          )}
          {projects && (
            <p className="catalog-note">
              {lang === 'en'
                ? 'Results chosen from the catalogue projects.'
                : 'Résultats choisis parmi les projets du catalogue.'}
            </p>
          )}
          <section className="glass help-cta">
            <div className="help-icon">
              <Icon name="handshake" size={30} />
            </div>
            <div>
              <h2>{lang === 'en' ? 'Nothing fits?' : 'Rien ne convient ?'}</h2>
              <p>
                {lang === 'en'
                  ? 'A developer can help you.'
                  : 'Un développeur peut t’aider.'}
              </p>
            </div>
            <Primary onClick={() => go('add')}>
              {lang === 'en' ? 'Ask for help' : 'Demander de l’aide'}
            </Primary>
          </section>
        </div>
      </div>
    </main>
  )
}
function ProjectDetail({
  project,
  loading,
  error,
  back,
  onRetry,
  onUsed,
}: {
  project: Project | null
  loading: boolean
  error: string | null
  back: () => void
  onRetry: () => void
  onUsed: (projectId: string) => void
}) {
  const { user, isGuest } = useAuthSession()
  const lang = useLang()
  const [busy, setBusy] = useState(false)
  const [used, setUsed] = useState(false)
  const [celebration, setCelebration] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [guestNotice, setGuestNotice] = useState(false)
  const projectId = project?.id

  useEffect(() => {
    setUsed(false)
    setCelebration(false)
    setActionError(null)
    setGuestNotice(false)
  }, [projectId])

  useEffect(() => {
    if (!celebration) return
    const timer = window.setTimeout(() => setCelebration(false), 5000)
    return () => window.clearTimeout(timer)
  }, [celebration])

  if (!project) {
    return (
      <main className="screen">
        <Header title="Projet" back={back} />
        {loading ? (
          <ProjectSkeleton />
        ) : error ? (
          <CatalogueError message={error} onRetry={onRetry} />
        ) : (
          <section className="glass empty catalogue-empty">
            <div>
              <Icon name="search" size={30} />
            </div>
            <h2>
              {lang === 'en' ? 'Project not found' : 'Projet introuvable'}
            </h2>
            <p>
              {lang === 'en'
                ? 'It may have been removed from the catalogue.'
                : 'Il a peut-être été retiré du catalogue.'}
            </p>
            <button className="secondary" onClick={back}>
              {lang === 'en' ? 'Back to results' : 'Retour aux résultats'}
            </button>
          </section>
        )}
      </main>
    )
  }

  const { label, isExample } = splitProjectTitle(project.title)
  const authorName =
    project.author.display_name.trim() ||
    project.author.pseudo ||
    (lang === 'en' ? 'Bondev developer' : 'Développeur Bondev')
  const authorPseudo = project.author.pseudo
  const avatar = project.author.avatar_url.startsWith('https://')
    ? project.author.avatar_url
    : ''
  const isOwner = user?.id === project.author_id
  const connected = Boolean(user)
  const relativeDate = formatRelativeDate(project.last_activity, lang)
  const canUse = connected && !isOwner && !used && !busy
  const repoLink = project.repo_url.startsWith('https://')
    ? project.repo_url
    : ''

  const handleUsed = async () => {
    if (isGuest) {
      // Le bouton reste visible : on explique la règle sans appeler l'API.
      setGuestNotice(true)
      return
    }
    if (!canUse) return
    setBusy(true)
    setActionError(null)
    try {
      await markProjectUsed(project.id)
      setUsed(true)
      setCelebration(true)
      onUsed(project.id)
      notifyProgressChanged()
    } catch (cause) {
      const message = toFrenchError(cause)
      setActionError(message)
      if (message === 'Tu as déjà marqué ce projet comme utile.') {
        setUsed(true)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="screen project-screen">
      <Header title="Projet" back={back} />
      <article className="project-detail">
        <section className="glass project-hero-card">
          <div className="project-icon project-icon-large">
            <Icon name="code" size={28} />
          </div>
          <div>
            <div className="project-heading">
              <h1>{label}</h1>
              {isExample && (
                <span className="badge-example">
                  {lang === 'en' ? 'Example' : 'Exemple'}
                </span>
              )}
            </div>
            <div className="author-line compact-author">
              <span>
                {avatar ? (
                  <img src={avatar} alt="" />
                ) : (
                  initialsFor(authorName, authorPseudo)
                )}
              </span>
              <p>
                <b>{authorName}</b>
                <small>{authorPseudo ? `@${authorPseudo}` : ''}</small>
              </p>
            </div>
          </div>
        </section>

        <section className="glass project-info">
          <p className="project-description">
            {project.description ||
              (lang === 'en' ? 'No description yet.' : 'Pas encore de description.')}
          </p>

          {project.technologies.length > 0 && (
            <div className="tag-list" aria-label="Technologies">
              {project.technologies.map((technology) => (
                <span key={technology}>{technology}</span>
              ))}
            </div>
          )}

          {project.tags.length > 0 && (
            <div className="tag-list tags" aria-label="Tags">
              {project.tags.map((tag) => (
                <span key={tag}>#{tag}</span>
              ))}
            </div>
          )}

          <div className="project-facts">
            <div>
              <Icon name="clock" size={20} />
              <b>{relativeDate || '—'}</b>
              <span>Dernière activité</span>
            </div>
            <div>
              <Icon name="star" size={20} />
              <b>{project.stars > 0 ? `★ ${project.stars}` : '—'}</b>
              <span>{lang === 'en' ? 'Useful on Bondev' : 'Utiles sur Bondev'}</span>
            </div>
            <div>
              <Icon name="code" size={20} />
              <b className="license-value">{project.license || '—'}</b>
              <span>Licence</span>
            </div>
          </div>

          {project.stars > 0 && (
            <p className="usage-line">
              {lang === 'en' ? 'Used by' : 'Utilisé par'}{' '}
              <b>
                {project.stars} dev{project.stars === 1 ? '' : 's'}
              </b>
            </p>
          )}
          {project.github_stars > 0 && (
            <p className="github-stars-line">
              <Icon name="github" size={16} />{' '}
              <b>{formatCompactCount(project.github_stars, lang)}</b>{' '}
              {lang === 'en' ? 'on GitHub' : 'sur GitHub'}
            </p>
          )}

          <div className="project-actions">
            {repoLink && (
              <a
                className="primary repo-link"
                href={repoLink}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="github" size={20} />{' '}
                {lang === 'en' ? 'View repository' : 'Voir le dépôt'}
              </a>
            )}
            <button
              className="secondary served-btn"
              onClick={() => void handleUsed()}
              disabled={!canUse}
              aria-busy={busy || undefined}
              type="button"
            >
              <Icon name="handshake" size={18} />{' '}
              {busy
                ? lang === 'en'
                  ? 'Saving…'
                  : 'Enregistrement…'
                : used
                  ? lang === 'en'
                    ? 'Already marked'
                    : 'Déjà marqué'
                  : lang === 'en'
                    ? 'This helped me'
                    : 'Ça m’a servi'}
            </button>
          </div>
          <ShareButton
            className="project-share"
            url={shareUrlFor({ name: 'project', id: project.id })}
            title={label}
            text={project.description || undefined}
          />

          {isGuest && guestNotice && (
            <p className="disabled-reason guest-reason" role="status">
              {GUEST_USED_EXPLANATION}
            </p>
          )}
          {!connected && (
            <p className="disabled-reason">
              {lang === 'en'
                ? 'Sign in to say that this project helped you.'
                : 'Connecte-toi pour dire que ce projet t’a servi.'}
            </p>
          )}
          {isOwner && (
            <p className="disabled-reason">
              {lang === 'en'
                ? 'This is your project: another developer must mark it as useful.'
                : 'C’est ton projet : seul un autre développeur peut le marquer comme utile.'}
            </p>
          )}
          {used && !isOwner && (
            <p className="disabled-reason success-reason">
              {lang === 'en'
                ? 'Thanks! Your click has already been counted.'
                : 'Merci ! Ton clic a déjà été compté.'}
            </p>
          )}
          {actionError && (
            <p className="inline-error" role="alert">
              {actionError}
            </p>
          )}
          {celebration && (
            <div className="glass celebration" role="status">
              <span aria-hidden="true">✦</span>
              <div>
                <b>{lang === 'en' ? 'Thank you!' : 'Merci !'}</b>
                <p>
                  {lang === 'en'
                    ? `Your click helps ${authorName} and moves the project forward.`
                    : `Ton clic aide ${authorName} et fait avancer le projet.`}
                </p>
              </div>
            </div>
          )}
        </section>
      </article>
    </main>
  )
}




function celebrationContent(
  item: Celebration,
  lang: Lang,
): { title: string; body: string; icon: string } {
  if (item.kind === 'level') {
    return {
      icon: 'trophy',
      title: lang === 'en' ? 'New level!' : 'Nouveau niveau !',
      body:
        lang === 'en'
          ? `You are now ${item.level.nameEn}.`
          : `Tu es maintenant ${item.level.name}.`,
    }
  }
  if (item.kind === 'badge') {
    return {
      icon: BADGE_FAMILY_META[item.family].icon,
      title:
        lang === 'en'
          ? `${tierName(item.tier, lang)} badge unlocked`
          : `Badge ${tierName(item.tier, lang)} débloqué`,
      body: familyLabel(item.family, lang),
    }
  }
  if (item.kind === 'specialty') {
    return {
      icon: 'code',
      title: `Expert ${item.technology}`,
      body:
        lang === 'en'
          ? `${tierName(item.tier, lang)} specialty unlocked.`
          : `Spécialité ${tierName(item.tier, lang)} débloquée.`,
    }
  }
  if (item.kind === 'community') {
    return {
      icon: COMMUNITY_META[item.id].icon,
      title: COMMUNITY_META[item.id].title[lang],
      body: COMMUNITY_META[item.id].description[lang],
    }
  }
  if (item.kind === 'quest') {
    return {
      icon: 'target',
      title: lang === 'en' ? 'Quest complete!' : 'Quête terminée !',
      body:
        lang === 'en'
          ? 'All three missions are done for this week.'
          : 'Les trois missions de la semaine sont faites.',
    }
  }
  if (item.kind === 'validated') {
    return {
      icon: 'check',
      title: lang === 'en' ? 'Answer validated!' : 'Réponse validée !',
      body:
        lang === 'en'
          ? 'The held points were sent and your progress has been updated.'
          : 'Les points mis de côté ont été envoyés et ta progression est à jour.',
    }
  }
  return {
    icon: 'flame',
    title:
      lang === 'en' ? 'Weekly challenge won!' : 'Défi de la semaine réussi !',
    body:
      lang === 'en'
        ? 'The community solved 10 questions this week.'
        : 'La communauté a résolu 10 questions cette semaine.',
  }
}

function CelebrationToast({
  item,
  index,
  onClose,
}: {
  item: Celebration
  index: number
  onClose: (key: string) => void
}) {
  const lang = useLang()
  const content = celebrationContent(item, lang)
  const isLevel = item.kind === 'level'

  useEffect(() => {
    const timer = window.setTimeout(() => onClose(item.key), 6000)
    return () => window.clearTimeout(timer)
  }, [item.key, onClose])

  // La validation déclenche déjà son impulsion au moment de l'action : on
  // évite un second buzz quelques centaines de millisecondes plus tard.
  useEffect(() => {
    if (item.kind !== 'validated') vibrate(10)
  }, [item.key, item.kind])

  return (
    <>
      {index === 0 && <Confetti />}
      <section
        className={`celebration-toast ${isLevel ? 'level-toast' : ''}`}
        data-index={index}
      >
        <span
          className={isLevel ? 'celebration-emblem' : 'celebration-icon'}
          aria-hidden="true"
        >
          <Icon name={content.icon} size={isLevel ? 28 : 26} />
          {isLevel && <i className="emblem-ring" />}
        </span>
        <div>
          <b>{content.title}</b>
          <p>{content.body}</p>
        </div>
        <button
          type="button"
          onClick={() => onClose(item.key)}
          aria-label={lang === 'en' ? 'Close' : 'Fermer'}
        >
          <Icon name="close" size={16} />
        </button>
      </section>
    </>
  )
}

function Tutorial({ onDone }: { onDone: () => void }) {
  const lang = useLang()
  const [step, setStep] = useState(0)
  const cardRef = useRef<HTMLElement | null>(null)
  const doneRef = useRef(onDone)

  useEffect(() => {
    doneRef.current = onDone
  }, [onDone])

  useEffect(() => {
    const card = cardRef.current
    const previous = document.activeElement as HTMLElement | null
    const selector =
      'button:not([disabled]),[href],input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])'
    const focusables = () =>
      card
        ? Array.from(card.querySelectorAll<HTMLElement>(selector)).filter(
            (element) => element.offsetParent !== null,
          )
        : []
    const frame = window.requestAnimationFrame(() => {
      focusables()[0]?.focus({ preventScroll: true })
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        doneRef.current()
        return
      }
      if (event.key !== 'Tab' || !card) return
      const list = focusables()
      if (list.length === 0) {
        event.preventDefault()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const inside = card.contains(document.activeElement)
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
      previous?.focus({ preventScroll: true })
    }
  }, [])
  const steps = [
    {
      icon: 'flame',
      title: lang === 'en' ? 'Progress at your pace' : 'Progresse à ton rythme',
      body:
        lang === 'en'
          ? 'Your level depends on the points you have earned since you joined. It never goes down, even when you spend points.'
          : 'Ton niveau dépend des points gagnés depuis ton arrivée. Il ne baisse jamais, même quand tu dépenses des points.',
    },
    {
      icon: 'handshake',
      title: lang === 'en' ? 'Build your streak' : 'Construis ta série',
      body:
        lang === 'en'
          ? 'One useful action per week keeps your streak alive: an answer, a validated answer, a project or a “This helped me”. A joker can forgive one missed week.'
          : 'Une action utile par semaine garde ta série : une réponse, une validation, un projet ou un « Ça m’a servi ». Un joker peut pardonner une semaine manquée.',
    },
    {
      icon: 'target',
      title: lang === 'en' ? 'Quests and badges' : 'Quêtes et badges',
      body:
        lang === 'en'
          ? 'Complete three missions each week, help the community solve 10 questions, and unlock bronze, silver and gold badges.'
          : 'Accomplis trois missions chaque semaine, aide la communauté à résoudre 10 questions et débloque des badges bronze, argent et or.',
    },
  ]
  const current = steps[step]
  const last = step === steps.length - 1

  const finish = () => onDone()

  return (
    <div
      className="tutorial-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tutorial-title"
    >
      <section className="tutorial-card" ref={cardRef}>
        <div className="tutorial-top">
          <span>
            {step + 1} / {steps.length}
          </span>
          <button type="button" className="link-btn" onClick={finish}>
            {lang === 'en' ? 'Skip' : 'Passer'}
          </button>
        </div>
        <span className="tutorial-icon" aria-hidden="true">
          <Icon name={current.icon} size={34} />
        </span>
        <h2 id="tutorial-title">{current.title}</h2>
        <p>{current.body}</p>
        <div className="tutorial-dots" aria-hidden="true">
          {steps.map((item, index) => (
            <i key={item.title} className={index === step ? 'active' : ''} />
          ))}
        </div>
        <div className="tutorial-actions">
          {step > 0 && (
            <button
              type="button"
              className="secondary"
              onClick={() => setStep((value) => value - 1)}
            >
              {lang === 'en' ? 'Back' : 'Retour'}
            </button>
          )}
          <button
            type="button"
            className="primary"
            onClick={() => {
              if (last) finish()
              else setStep((value) => value + 1)
            }}
          >
            {last
              ? lang === 'en'
                ? 'Start'
                : 'C’est parti'
              : lang === 'en'
                ? 'Next'
                : 'Suivant'}
          </button>
        </div>
      </section>
    </div>
  )
}


function States({ go }: { go: (s: Screen) => void }) {
  return (
    <main className="screen">
      <Header title="États" back={() => go('profile')} />
      <section className="states">
        <div className="offline">
          <StateArt kind="offline" />
          <span>
            <b>Hors-ligne</b> · Tes demandes partiront dès que le réseau
            revient.
          </span>
        </div>
        <div className="glass empty">
          <StateArt kind="help" />
          <h2>Tout est calme</h2>
          <p>
            Aucune demande pour le moment.
            <br />
            Reviens bientôt pour aider.
          </p>
        </div>
      </section>
    </main>
  )
}
function Nav({
  active,
  go,
  onAdd,
  pinned,
  setPinned,
  sheet = false,
}: {
  active: Screen
  go: (s: Screen) => void
  onAdd: () => void
  pinned: boolean
  setPinned: (v: boolean) => void
  sheet?: boolean
}) {
  const [peek, setPeek] = useState(false)
  const timer = useRef<number>(0)
  const pick = (f: () => void) => () => {
    // Le menu garde son ouverture tant que le curseur reste dessus : le
    // refermer ici provoquait un rabattement puis une réouverture immédiate.
    if (window.innerWidth < 1025) setPinned(false)
    f()
  }
  const items: [Screen, string, string][] = [
    ['home', 'home', 'Accueil'],
    ['help', 'help', 'Entraide'],
    ['add', 'plus', 'Ajouter'],
    ['profile', 'user', 'Profil'],
    ['how', 'book', 'Règles'],
  ]
  const isActive = (screen: Screen) =>
    (screen === 'add' && sheet) ||
    active === screen ||
    ((active === 'results' || active === 'project') && screen === 'home') ||
    (active === 'question' && screen === 'help') ||
    (active === 'share' && screen === 'add')

  return (
    <nav
      className={`nav ${peek ? 'peek' : ''}`}
      aria-label="Navigation principale"
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') {
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setPeek(true), 90)
        }
      }}
      onPointerLeave={() => {
        window.clearTimeout(timer.current)
        setPeek(false)
      }}
    >
      <div className="nav-logo">
        <img
          src="/assets/bondev-logo-96.webp"
          srcSet="/assets/bondev-logo-48.webp 48w, /assets/bondev-logo-96.webp 96w"
          sizes="48px"
          width={96}
          height={96}
          alt="Bondev"
        />
        <b>Bondev</b>
      </div>
      {items.map((x) => {
        const selected = isActive(x[0])
        return (
          <button
            key={x[0]}
            type="button"
            data-nav-item={x[0]}
            className={selected ? 'active' : ''}
            aria-current={selected ? 'page' : undefined}
            onClick={pick(() => (x[0] === 'add' ? onAdd() : go(x[0])))}
          >
            {x[0] === 'add' ? (
              <span className="add">
                <Icon name={x[1]} gradient={!selected} size={22} />
              </span>
            ) : (
              <Icon name={x[1]} filled={selected} size={22} />
            )}
            <small>{x[2]}</small>
          </button>
        )
      })}
      <PointsCard />
      <button
        className="states-link"
        onClick={() => go('states')}
        type="button"
      >
        Voir les états
      </button>
      <AccountLangToggle compact />
      <button
        className="nav-toggle"
        onClick={() => setPinned(!pinned)}
        aria-expanded={pinned}
        aria-label={pinned ? 'Réduire le menu' : 'Garder le menu ouvert'}
        type="button"
      >
        <span>
          <Icon name="menu" />
        </span>
        <i className="nav-chev">
          <Icon name="arrow" size={18} />
        </i>
      </button>
    </nav>
  )
}
function LoadingScreen() {
  return (
    <main className="loading-screen" aria-busy="true" aria-live="polite">
      <img
        src="/assets/bondev-logo-192.webp"
        width={192}
        height={192}
        alt=""
      />
      <div className="spinner" aria-hidden="true" />
      <p>Chargement de ta session…</p>
    </main>
  )
}
export default function App() {
  const { session, loading, profile, profileError } = useAuthSession()
  const lang = useLang()
  const [screen, setScreen] = useState<Screen>('login')
  const [sheet, setSheet] = useState(false)
  const [closing, setClosing] = useState(false)
  const closeSheet = (after?: () => void) => {
    setClosing(true)
    window.setTimeout(() => {
      setSheet(false)
      setClosing(false)
      after?.()
    }, 280)
  }
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [projectsError, setProjectsError] = useState<string | null>(null)
  const [projectsFromCache, setProjectsFromCache] = useState(false)
  const [projectsSavedAt, setProjectsSavedAt] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    readRecentSearches(),
  )
  const [recentDisabled, setRecentDisabled] = useState(() =>
    recentSearchesDisabled(),
  )
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  )
  const [detailFrom, setDetailFrom] = useState<Screen>('results')
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(
    null,
  )
  const [notFoundPath, setNotFoundPath] = useState(() => {
    const route = parseHash(window.location.hash)
    return route.name === 'notFound' ? route.path : '/inconnue'
  })
  const [progressResult, setProgressResult] = useState<ProgressResult | null>(
    null,
  )
  const [progressUserId, setProgressUserId] = useState<string | null>(null)
  const [progressLoading, setProgressLoading] = useState(false)
  const [progressError, setProgressError] = useState<string | null>(null)
  const progressRequest = useRef(0)
  const [celebrations, setCelebrations] = useState<Celebration[]>([])
  const [tutorial, setTutorial] = useState(false)
  const [dataSaver, setDataSaver] = useState(defaultDataSaver)
  const [effectsPreference, setEffectsPreference] = useState<EffectsPreference>(
    () =>
      readEffectsPreference(
        typeof localStorage === 'undefined' ? null : localStorage,
      ),
  )

  const changeEffectsPreference = useCallback((value: EffectsPreference) => {
    setEffectsPreference(value)
    const storage =
      typeof localStorage === 'undefined' ? null : localStorage
    writeEffectsPreference(value, storage)
    applyEffects(value)
    if (value === 'full') {
      // « Effets complets » est un choix explicite : il doit aussi rendre
      // les animations, même si l'Économie de données avait été activée
      // automatiquement par le navigateur.
      setDataSaver(false)
      writeDataSaverPreference(false, storage)
    }
  }, [])

  const userId = session?.user.id
  const profileId = profile?.id ?? null

  const pendingScroll = useRef<number | null>(null)
  const pendingFocus = useRef(false)
  const historyIndex = useRef(0)
  const [navTick, setNavTick] = useState(0)
  const [showBackToTop, setShowBackToTop] = useState(false)
  const currentScreenRef = useRef<Screen>('login')
  const currentScreen: Screen =
    screen === 'diagnostic'
      ? 'diagnostic'
      : session
        ? screen === 'login'
          ? 'home'
          : screen
        : 'login'

  useEffect(() => {
    currentScreenRef.current = currentScreen
  }, [currentScreen])

  const saveHistoryScroll = useCallback(() => {
    const state = history.state as { index?: number; scrollY?: number } | null
    if (!state || typeof state.index !== 'number') return
    try {
      history.replaceState({ ...state, scrollY: window.scrollY }, '')
    } catch {
      /* L'historique peut être verrouillé : la navigation reste utilisable. */
    }
  }, [])

  const routeForScreen = useCallback(
    (
      target: Screen,
      projectId: string | null = selectedProjectId,
      questionId: string | null = selectedQuestionId,
      searchQuery: string = query,
    ): Route => {
      switch (target) {
        case 'results':
          return { name: 'results', query: searchQuery }
        case 'project':
          return projectId
            ? { name: 'project', id: projectId }
            : { name: 'results', query: searchQuery }
        case 'question':
          return questionId
            ? { name: 'question', id: questionId }
            : { name: 'help' }
        case 'notFound':
          return { name: 'notFound', path: notFoundPath }
        case 'login':
        case 'home':
        case 'share':
        case 'help':
        case 'add':
        case 'profile':
        case 'how':
        case 'states':
        case 'diagnostic':
          return { name: target }
      }
    },
    [
      notFoundPath,
      query,
      selectedProjectId,
      selectedQuestionId,
    ],
  )

  const applyRoute = useCallback((route: Route) => {
    if (route.name === 'notFound') setNotFoundPath(route.path)
    setScreen(screenForRoute(route))
    if (route.name === 'results') {
      setQuery(route.query)
      return
    }
    if (route.name === 'project') {
      setSelectedProjectId(route.id)
      setDetailFrom('results')
      return
    }
    if (route.name === 'question') {
      setSelectedQuestionId(route.id)
    }
  }, [])

  const navigate = useCallback(
    (
      target: Screen,
      options?: {
        projectId?: string | null
        questionId?: string | null
        query?: string
        update?: () => void
      },
    ) => {
      const from = currentScreenRef.current
      const route = routeForScreen(
        target,
        options?.projectId === undefined
          ? selectedProjectId
          : options.projectId,
        options?.questionId === undefined
          ? selectedQuestionId
          : options.questionId,
        options?.query === undefined ? query : options.query,
      )

      saveHistoryScroll()
      const index = historyIndex.current + 1
      try {
        history.pushState(
          { index, scrollY: 0 },
          '',
          buildHash(route),
        )
      } catch {
        /* Sans History API, l'écran change quand même. */
      }
      historyIndex.current = index
      pendingScroll.current = 0
      pendingFocus.current = true

      const direction = navigationDirection(from, target)
      navigateWithMotion(() => {
        options?.update?.()
        setScreen(target)
        setNavTick((value) => value + 1)
      }, direction)
    },
    [
      query,
      routeForScreen,
      saveHistoryScroll,
      selectedProjectId,
      selectedQuestionId,
    ],
  )

  const go = useCallback(
    (target: Screen) => {
      if (target === currentScreenRef.current) {
        // Un second appui sur l'onglet actif ramène en haut de l'écran.
        window.scrollTo({
          top: 0,
          behavior: motionEnabled() ? 'smooth' : 'auto',
        })
        return
      }
      navigate(target)
    },
    [navigate],
  )

  const goBack = useCallback(
    (fallback: Screen) => {
      // Le bouton retour des écrans se comporte comme celui du navigateur :
      // il dépile l'historique réel et retrouve la position de défilement.
      if (historyIndex.current > 0) {
        history.back()
        return
      }
      navigate(fallback)
    },
    [navigate],
  )

  const rememberSearch = useCallback(
    (value: string) => {
      if (recentDisabled || !value.trim()) return
      setRecentSearches((current) => recordRecentSearch(value, current))
    },
    [recentDisabled],
  )

  const changeQuery = useCallback((value: string) => {
    // L'URL suit la saisie, mais l'état d'App ne change pas : Results garde
    // la requête localement, ce qui évite de re-rendre tout l'écran.
    if (currentScreenRef.current !== 'results') return
    const route: Route = { name: 'results', query: value.trim() }
    try {
      const state = history.state as Record<string, unknown> | null
      history.replaceState(
        { ...(state ?? {}), index: historyIndex.current, scrollY: window.scrollY },
        '',
        buildHash(route),
      )
    } catch {
      /* L'URL est un confort : la recherche fonctionne même sans elle. */
    }
  }, [])

  const openResults = useCallback(
    (value: string) => {
      rememberSearch(value)
      navigate('results', {
        query: value,
        update: () => setQuery(value),
      })
    },
    [navigate, rememberSearch],
  )

  const submitResultsSearch = useCallback(
    (value: string) => {
      setQuery(value)
      changeQuery(value)
      rememberSearch(value)
    },
    [changeQuery, rememberSearch],
  )

  const pickResultsQuery = useCallback(
    (value: string) => {
      setQuery(value)
      changeQuery(value)
      rememberSearch(value)
    },
    [changeQuery, rememberSearch],
  )

  const openProject = useCallback(
    (project: Project, from: Screen) => {
      navigate('project', {
        projectId: project.id,
        update: () => {
          setSelectedProjectId(project.id)
          setDetailFrom(from)
        },
      })
    },
    [navigate],
  )

  const openQuestion = useCallback(
    (questionId: string) => {
      navigate('question', {
        questionId,
        update: () => setSelectedQuestionId(questionId),
      })
    },
    [navigate],
  )

  const booted = useRef(false)
  const authUserId = useRef<string | undefined>(undefined)

  // Amorçage unique : on lit le fragment, on le canonicalise sans empiler une
  // entrée, puis on applique l'écran. Un lien direct reste en place pendant la
  // connexion et sera rejoué dès que la session arrive.
  useEffect(() => {
    if (loading) return
    if (!booted.current) {
      booted.current = true
      authUserId.current = userId
      const parsed = parseHash(window.location.hash)
      const route: Route =
        userId && parsed.name === 'login' ? { name: 'home' } : parsed
      const state = history.state as { index?: number; scrollY?: number } | null
      const index =
        state && typeof state.index === 'number' ? state.index : 0
      try {
        history.replaceState(
          { ...(state ?? {}), index, scrollY: window.scrollY },
          '',
          buildHash(route),
        )
      } catch {
        /* La navigation interne reste possible. */
      }
      historyIndex.current = index
      applyRoute(route)
      setNavTick((value) => value + 1)
      return
    }

    const previous = authUserId.current
    authUserId.current = userId
    if (userId && !previous) {
      const parsed = parseHash(window.location.hash)
      const route: Route =
        parsed.name === 'login' ? { name: 'home' } : parsed
      if (parsed.name === 'login') {
        try {
          history.replaceState(
            {
              ...(history.state ?? {}),
              index: historyIndex.current,
              scrollY: 0,
            },
            '',
            buildHash(route),
          )
        } catch {
          /* L'historique peut être verrouillé : la navigation reste utilisable. */
        }
      }
      applyRoute(route)
      setNavTick((value) => value + 1)
    } else if (!userId && previous) {
      const route: Route = { name: 'login' }
      setScreen('login')
      setSheet(false)
      setSelectedProjectId(null)
      setSelectedQuestionId(null)
      try {
        history.replaceState(
          {
            ...(history.state ?? {}),
            index: historyIndex.current,
            scrollY: 0,
          },
          '',
          buildHash(route),
        )
      } catch {
        /* L'historique peut être verrouillé : la navigation reste utilisable. */
      }
      setNavTick((value) => value + 1)
    }
  }, [applyRoute, loading, userId])

  // Retour / Avancer : le sens vient de l'index conservé dans l'état
  // d'historique, pas de la profondeur des écrans.
  useEffect(() => {
    if (loading) return
    const onPop = (event: PopStateEvent) => {
      const route = parseHash(window.location.hash)
      const state = event.state as { index?: number; scrollY?: number } | null
      const nextIndex =
        state && typeof state.index === 'number'
          ? state.index
          : historyIndex.current
      const direction =
        nextIndex < historyIndex.current
          ? 'back'
          : nextIndex > historyIndex.current
            ? 'forward'
            : 'none'
      historyIndex.current = nextIndex
      pendingScroll.current =
        state && typeof state.scrollY === 'number' ? state.scrollY : 0
      pendingFocus.current = true
      navigateWithMotion(() => {
        applyRoute(route)
        setNavTick((value) => value + 1)
      }, direction)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [applyRoute, loading])

  // Le focus suit le nouvel écran pour les lecteurs d'écran, sans faire
  // défiler la page : la position de défilement est gérée séparément.
  useEffect(() => {
    if (!pendingFocus.current) return
    pendingFocus.current = false
    const frame = window.requestAnimationFrame(() => {
      const content = document.getElementById('contenu')
      const heading = content?.querySelector<HTMLElement>('h1, h2')
      const target = heading ?? content
      if (!target) return
      if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
      target.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [navTick, screen])

  useLayoutEffect(() => {
    const target = pendingScroll.current
    if (target === null) return
    pendingScroll.current = null
    const apply = () =>
      window.scrollTo({ top: target, left: 0, behavior: 'auto' })
    apply()
    if (target <= 0) return
    // Les écrans différés et les listes distantes peuvent changer la hauteur
    // après la première peinture : on réapplique la position pendant 600 ms,
    // puis on s'arrête. Cela évite autant le saut au chargement que la boucle.
    let frame = 0
    let frames = 0
    const tick = () => {
      apply()
      frames += 1
      if (frames < 8) frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    const t1 = window.setTimeout(apply, 120)
    const t2 = window.setTimeout(apply, 280)
    const t3 = window.setTimeout(apply, 600)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(t1)
      window.clearTimeout(t2)
      window.clearTimeout(t3)
    }
  }, [navTick])

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
    let frame = 0
    let saveTimer = 0
    let lastY = window.scrollY
    const apply = () => {
      frame = 0
      const y = window.scrollY
      document.documentElement.dataset.scrolled = y > 8 ? 'true' : 'false'
      // Le bouton n'apparaît qu'en remontant, après 600 px parcourus : il ne
      // surgit donc jamais au milieu d'une lecture vers le bas.
      const next = y > 600 && y < lastY
      lastY = y
      setShowBackToTop((value) => (value === next ? value : next))
    }
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(apply)
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(saveHistoryScroll, 140)
    }
    const onHide = () => saveHistoryScroll()
    apply()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('pagehide', onHide)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(saveTimer)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pagehide', onHide)
      delete document.documentElement.dataset.scrolled
    }
  }, [saveHistoryScroll])

  useEffect(() => {
    const label = SCREEN_TITLES[screen]?.[lang] ?? SCREEN_TITLES.home[lang]
    document.title = `${label} · Bondev`
  }, [screen, lang])

  const loadProgress = useCallback(async () => {
    // Le profil est créé juste après la connexion. Attendre sa présence évite
    // d'afficher une erreur de progression sur un compte tout neuf.
    if (!userId || !profileId) return
    const request = progressRequest.current + 1
    progressRequest.current = request
    setProgressLoading(true)
    setProgressError(null)
    try {
      const result = await getProgress()
      if (request !== progressRequest.current) return
      setProgressResult(result)
      setProgressUserId(userId)
    } catch (cause) {
      if (request !== progressRequest.current) return
      setProgressError(toFrenchError(cause))
    } finally {
      if (request === progressRequest.current) setProgressLoading(false)
    }
  }, [userId, profileId])

  useEffect(() => {
    progressRequest.current += 1
    setCelebrations([])
    setProgressResult(null)
    setProgressUserId(null)
    setProgressError(null)
    if (!userId) {
      setProgressLoading(false)
      return
    }
    // Tant que le profil n'existe pas, l'écran de chargement reste affiché.
    setProgressLoading(true)
    if (profileId) void loadProgress()
  }, [userId, profileId, loadProgress])

  useEffect(() => {
    if (!userId) return
    let timer = 0
    const refresh = (event: Event) => {
      if (
        event instanceof CustomEvent &&
        (event.detail as ProgressEventDetail | undefined)?.celebration ===
          'validated'
      ) {
        setCelebrations((queue) => [
          ...queue,
          { key: `validated:${Date.now()}`, kind: 'validated' },
        ])
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void loadProgress(), 350)
    }
    window.addEventListener(PROGRESS_EVENT, refresh)
    window.addEventListener('online', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener(PROGRESS_EVENT, refresh)
      window.removeEventListener('online', refresh)
    }
  }, [userId, loadProgress])

  useEffect(() => {
    if (!userId || !progressResult || progressUserId !== userId) return
    const milestones = milestonesFor(progressResult.progress)
    const currentKeys = milestones.map((milestone) => milestone.key)
    const seen = readSeenMilestones(userId)

    if (seen === null) {
      // Premier chargement : on enregistre l'état de départ sans célébrer.
      writeSeenMilestones(userId, currentKeys)
      return
    }

    const seenSet = new Set(seen)
    const fresh = milestones.filter((milestone) => !seenSet.has(milestone.key))
    writeSeenMilestones(userId, [
      ...seen,
      ...currentKeys.filter((key) => !seenSet.has(key)),
    ])
    if (fresh.length > 0) {
      setCelebrations((queue) => [...queue, ...fresh])
    }
  }, [userId, progressResult, progressUserId])

  useEffect(() => {
    if (!userId) {
      setTutorial(false)
      return
    }
    setTutorial(!tutorialDone(userId))
  }, [userId])

  useEffect(() => {
    document.documentElement.dataset.saver = dataSaver ? 'on' : 'off'
    writeDataSaverPreference(
      dataSaver,
      typeof localStorage === 'undefined' ? null : localStorage,
    )
  }, [dataSaver])

  const dismissCelebration = useCallback((key: string) => {
    setCelebrations((queue) => queue.filter((item) => item.key !== key))
  }, [])

  const completeTutorial = () => {
    if (userId) finishTutorialFor(userId)
    setTutorial(false)
  }

  const loadProjects = useCallback(async () => {
    setProjectsLoading(true)
    setProjectsError(null)
    try {
      const list = await listProjects()
      const savedAt = Date.now()
      setProjects(list)
      setProjectsSavedAt(savedAt)
      setProjectsFromCache(false)
      saveProjectCache(list, savedAt)
    } catch (cause) {
      const cached = readProjectCache()
      if (cached) {
        setProjects(cached.projects)
        setProjectsSavedAt(cached.savedAt)
        setProjectsFromCache(true)
      }
      setProjectsError(toFrenchError(cause))
    } finally {
      setProjectsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!userId) {
      setProjects(null)
      setProjectsSavedAt(null)
      setProjectsFromCache(false)
      return
    }
    const cached = readProjectCache()
    if (cached) {
      setProjects(cached.projects)
      setProjectsSavedAt(cached.savedAt)
      setProjectsFromCache(true)
    }
    void loadProjects()
  }, [userId, loadProjects])

  useEffect(() => {
    if (!userId) return
    const refresh = () => void loadProjects()
    const showCachedList = () => {
      const cached = readProjectCache()
      if (!cached) return
      setProjects(cached.projects)
      setProjectsSavedAt(cached.savedAt)
      setProjectsFromCache(true)
    }
    window.addEventListener('online', refresh)
    window.addEventListener('offline', showCachedList)
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', showCachedList)
    }
  }, [userId, loadProjects])

  useEffect(() => {
    if (!userId) return
    const focusSearch = () => {
      if (currentScreenRef.current !== 'results') {
        navigate('results', { query })
      }
      window.setTimeout(() => {
        const input = document.getElementById('catalogue-search')
        input?.focus()
      }, 120)
    }
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        focusSearch()
        return
      }
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return
      }
      const target = event.target as HTMLElement | null
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable
      if (typing) return
      event.preventDefault()
      focusSearch()
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [navigate, query, userId])

  // En-tête visible quand le clavier virtuel réduit la zone visible.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const root = document.documentElement
    let frame = 0
    const update = () => {
      frame = 0
      const active = document.activeElement as HTMLElement | null
      const editable =
        active?.tagName === 'INPUT' ||
        active?.tagName === 'TEXTAREA' ||
        active?.isContentEditable === true
      const open =
        editable && window.innerHeight - viewport.height > 120
      root.dataset.keyboard = open ? 'open' : 'closed'
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    window.addEventListener('focusin', schedule)
    window.addEventListener('focusout', schedule)
    update()
    return () => {
      window.cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', schedule)
      viewport.removeEventListener('scroll', schedule)
      window.removeEventListener('focusin', schedule)
      window.removeEventListener('focusout', schedule)
      delete root.dataset.keyboard
    }
  }, [])
  const [net, setNet] = useState<'offline' | 'online' | null>(
    navigator.onLine ? null : 'offline',
  )
  const [netOut, setNetOut] = useState(false)
  useEffect(() => {
    let t1 = 0,
      t2 = 0
    const clear = () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
    const off = () => {
      clear()
      setNetOut(false)
      setNet('offline')
    }
    const on = () => {
      clear()
      setNetOut(false)
      setNet('online')
      t1 = window.setTimeout(() => setNetOut(true), 2400)
      t2 = window.setTimeout(() => {
        setNet(null)
        setNetOut(false)
      }, 2750)
    }
    window.addEventListener('offline', off)
    window.addEventListener('online', on)
    return () => {
      window.removeEventListener('offline', off)
      window.removeEventListener('online', on)
      clear()
    }
  }, [])
  const [pinned, setPinned] = useState(() => {
    try {
      return localStorage.getItem('bondev-nav') === 'open'
    } catch {
      return false
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('bondev-nav', pinned ? 'open' : 'closed')
    } catch {
      /* Le stockage local peut être refusé : le menu reste utilisable. */
    }
  }, [pinned])
  const removeRecent = (value: string) => {
    setRecentSearches((current) => removeRecentSearch(value, current))
  }
  const clearRecent = () => {
    setRecentSearches(clearRecentSearches())
  }
  const disableRecent = () => {
    setRecentSearchesDisabled(true)
    setRecentDisabled(true)
  }
  const enableRecent = () => {
    setRecentSearchesDisabled(false)
    setRecentDisabled(false)
  }
  const handleProjectUsed = (projectId: string) => {
    if (!projects) return
    const updated = projects.map((project) =>
      project.id === projectId
        ? {
            ...project,
            stars: project.stars + 1,
            last_activity: new Date().toISOString(),
          }
        : project,
    )
    setProjects(updated)
    saveProjectCache(updated, projectsSavedAt ?? Date.now())
  }
  const retryProjects = () => void loadProjects()
  const selectedProject =
    projects?.find((project) => project.id === selectedProjectId) ?? null
  const signedIn = Boolean(session)
  const activeScreen: Screen =
    screen === 'diagnostic'
      ? 'diagnostic'
      : signedIn
        ? screen === 'login'
          ? 'home'
          : screen
        : 'login'

  // Feuille « Ajouter » : modale, donc focus piégé pendant l'ouverture et
  // rendu au bouton d'origine à la fermeture. Échap la referme.
  useEffect(() => {
    if (!sheet) return
    const dialog = document.querySelector<HTMLElement>('.add-sheet')
    if (!dialog) return
    const selector =
      'button:not([disabled]),[href],input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])'
    const focusables = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>(selector)).filter(
        (element) => element.offsetParent !== null,
      )
    const previous = document.activeElement as HTMLElement | null
    let closingNow = false
    const frame = window.requestAnimationFrame(() => {
      focusables()[0]?.focus({ preventScroll: true })
    })
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (closingNow) return
        closingNow = true
        closeSheet()
        return
      }
      if (event.key !== 'Tab') return
      const list = focusables()
      if (list.length === 0) {
        event.preventDefault()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const inside = dialog.contains(document.activeElement)
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('keydown', onKey)
      const target = previous?.isConnected
        ? previous
        : document.querySelector<HTMLElement>('[data-nav-item="add"]')
      target?.focus({ preventScroll: true })
    }
  }, [sheet])

  return (
    <div className="shell">
      <BrandGradientDefs />
      <div className="bd-backdrop" aria-hidden="true" />
      <a
        className="skip-link"
        href="#contenu"
        onClick={(event) => {
          event.preventDefault()
          const content = document.getElementById('contenu')
          content?.focus({ preventScroll: false })
        }}
      >
        {lang === 'en' ? 'Skip to content' : 'Aller au contenu'}
      </a>
      <div
        className="phone"
        data-nav={
          signedIn && !loading ? (pinned ? 'open' : 'closed') : 'none'
        }
      >
        {net && (
          <div
            key={net}
            className={`net-pill ${net} ${netOut ? 'out' : ''}`}
            role="status"
          >
            <i className="net-dot" />
            <span>{net === 'offline' ? 'Hors-ligne' : 'En ligne'}</span>
          </div>
        )}
        {activeScreen === 'diagnostic' ? (
          <Suspense fallback={<ScreenSkeleton />}>
            <Diagnostic />
          </Suspense>
        ) : loading ? (
          <LoadingScreen />
        ) : !signedIn ? (
          <Login />
        ) : (
          <>
            <div className="content" id="contenu" tabIndex={-1}>
              {profileError && activeScreen !== 'profile' && (
                <div className="app-notice" role="status">
                  {profileError}
                </div>
              )}
              {(activeScreen === 'home' || activeScreen === 'profile') && (
                <GuestBanner />
              )}
              <Suspense fallback={<ScreenSkeleton />}>
                {activeScreen === 'home' && (
                  <Home
                    go={go}
                    projects={projects}
                    loading={projectsLoading}
                    error={projectsError}
                    fromCache={projectsFromCache}
                    savedAt={projectsSavedAt}
                    onRetry={retryProjects}
                    onSearch={openResults}
                    openProject={openProject}
                    progress={progressResult?.progress ?? null}
                    progressLoading={progressLoading}
                    progressError={progressError}
                    progressFromCache={progressResult?.fromCache ?? false}
                    progressSavedAt={progressResult?.savedAt ?? null}
                    onProgressRetry={() => void loadProgress()}
                    onHow={() => go('how')}
                    recentSearches={recentSearches}
                    recentDisabled={recentDisabled}
                    onRemoveRecent={removeRecent}
                    onClearRecent={clearRecent}
                    onDisableRecent={disableRecent}
                    onEnableRecent={enableRecent}
                  />
                )}{' '}
                {activeScreen === 'results' && (
                  <Results
                    go={go}
                    query={query}
                    setQuery={changeQuery}
                    projects={projects}
                    loading={projectsLoading}
                    error={projectsError}
                    fromCache={projectsFromCache}
                    savedAt={projectsSavedAt}
                    onRetry={retryProjects}
                    openProject={openProject}
                    onSubmitSearch={submitResultsSearch}
                    onPickSuggestion={pickResultsQuery}
                    recentSearches={recentSearches}
                    recentDisabled={recentDisabled}
                    onRemoveRecent={removeRecent}
                    onClearRecent={clearRecent}
                    onDisableRecent={disableRecent}
                    onEnableRecent={enableRecent}
                    onBack={() => goBack('home')}
                  />
                )}{' '}
                {activeScreen === 'project' && (
                  <ProjectDetail
                    project={selectedProject}
                    loading={projectsLoading}
                    error={projectsError}
                    back={() => goBack(detailFrom)}
                    onRetry={retryProjects}
                    onUsed={handleProjectUsed}
                  />
                )}{' '}
                {activeScreen === 'share' && (
                  <ShareProject
                    go={go}
                    onPublished={retryProjects}
                    back={() => goBack('home')}
                  />
                )}{' '}
                {activeScreen === 'help' && (
                  <Help go={go} openQuestion={openQuestion} />
                )}{' '}
                {activeScreen === 'question' &&
                  (selectedQuestionId ? (
                    <QuestionThread
                      key={`${selectedQuestionId}:${userId ?? 'anon'}`}
                      questionId={selectedQuestionId}
                      back={() => goBack('help')}
                    />
                  ) : (
                    <Help go={go} openQuestion={openQuestion} />
                  ))}{' '}
                {activeScreen === 'add' && (
                  <Add
                    key={userId ?? 'anon'}
                    go={go}
                    onPosted={openQuestion}
                    back={() => goBack('help')}
                  />
                )}{' '}
                {activeScreen === 'profile' && (
                  <Profile
                    go={go}
                    progressResult={progressResult}
                    progressLoading={progressLoading}
                    progressError={progressError}
                    onRefreshProgress={() => void loadProgress()}
                    dataSaver={dataSaver}
                    saveData={navigatorSaveData()}
                    onDataSaverChange={setDataSaver}
                    effectsPreference={effectsPreference}
                    onEffectsPreferenceChange={changeEffectsPreference}
                  />
                )}{' '}
                {activeScreen === 'how' && (
                  <HowItWorks back={() => goBack('profile')} />
                )}{' '}
                {activeScreen === 'states' && <States go={go} />}
                {activeScreen === 'notFound' && <NotFound go={go} />}
              </Suspense>
            </div>
            <Nav
              active={activeScreen}
              go={go}
              onAdd={() => setSheet(true)}
              pinned={pinned}
              setPinned={setPinned}
              sheet={sheet}
            />
            {sheet && (
              <div
                className={`sheet-backdrop ${closing ? 'out' : ''}`}
                role="presentation"
                onClick={(event) => {
                  if (event.target === event.currentTarget) closeSheet()
                }}
              >
                <section
                  className="add-sheet"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="add-sheet-title"
                >
                  <i />
                  <h2 id="add-sheet-title">Que veux-tu ajouter ?</h2>
                  <button onClick={() => closeSheet(() => go('add'))}>
                    <span>
                      <Icon name="ask" />
                    </span>
                    <p>
                      <b>Poser une question</b>
                      <small>Demande un coup de main</small>
                    </p>
                    <Icon name="arrow" />
                  </button>
                  <button
                    onClick={() =>
                      closeSheet(() => go('share'))
                    }
                  >
                    <span>
                      <Icon name="code" />
                    </span>
                    <p>
                      <b>Partager un projet</b>
                      <small>Aide la communauté à avancer</small>
                    </p>
                    <Icon name="arrow" />
                  </button>
                </section>
              </div>
            )}
            {celebrations.length > 0 && (
              <div
                className="celebration-layer"
                role="status"
                aria-live="polite"
              >
                {celebrations.slice(0, 3).map((item, index) => (
                  <CelebrationToast
                    key={item.key}
                    item={item}
                    index={index}
                    onClose={dismissCelebration}
                  />
                ))}
              </div>
            )}
            <button
              type="button"
              className={`back-to-top ${showBackToTop ? 'show' : ''}`}
              onClick={() =>
                window.scrollTo({
                  top: 0,
                  behavior: motionEnabled() ? 'smooth' : 'auto',
                })
              }
              aria-label={lang === 'en' ? 'Back to top' : 'Remonter en haut'}
              aria-hidden={showBackToTop ? undefined : true}
              tabIndex={showBackToTop ? 0 : -1}
            >
              <Icon name="arrow" size={20} />
            </button>
            {tutorial && <Tutorial onDone={completeTutorial} />}
          </>
        )}
      </div>
    </div>
  )
}
