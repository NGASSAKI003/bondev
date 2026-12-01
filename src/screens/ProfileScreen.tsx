import { useEffect, useState, type FormEvent } from 'react'
import { useLang } from '../i18n'
import {
  getMyLedger,
  toFrenchError,
  updateMyProfile,
  type LedgerEntry,
  type ProgressResult,
} from '../lib/api'
import {
  useAuthActions,
  useAuthSession,
  useAuthStats,
} from '../lib/auth'
import {
  BADGE_FAMILY_META,
  COMMUNITY_META,
  QUEST_META,
  familyLabel,
  questLabel,
  tierName,
  unitFor,
} from '../lib/badgeMeta'
import { formatDateTime, formatLedgerDate } from '../lib/format'
import { reducedMotionPreferred } from '../lib/motion'
import {
  CHALLENGE_TARGET,
  levelFor,
  type BadgeFamily,
  type CommunityBadgeProgress,
  type ProgressSummary,
  type SpecialtyProgress,
  type TierBadgeProgress,
} from '../lib/progress'
import { AccountLangToggle, Header, Icon, LevelEmblem, initialsFor, levelIndexFor } from '../components/ui'
import {
  AnimatedNumber,
  LivePoints,
  barStyle,
} from '../components/motion'
import {
  readHapticsEnabled,
  vibrate,
  writeHapticsEnabled,
} from '../lib/haptics'
import type { EffectsPreference } from '../lib/effects'
import type { Screen } from './types'

function BadgeFamilyCard({
  family,
  badge,
}: {
  family: BadgeFamily
  badge: TierBadgeProgress
}) {
  const lang = useLang()
  const meta = BADGE_FAMILY_META[family]
  const currentTier = badge.tier
    ? tierName(badge.tier, lang)
    : lang === 'en'
      ? 'No tier yet'
      : 'Aucun palier'
  const countLabel = `${badge.count} ${unitFor(family, badge.count, lang)}`
  const nextLabel = badge.nextTier
    ? lang === 'en'
      ? `${badge.remaining} more ${unitFor(family, badge.remaining, lang)} for ${tierName(badge.nextTier, lang)}`
      : `${badge.remaining} ${unitFor(family, badge.remaining, lang)} de plus pour le palier ${tierName(badge.nextTier, lang)}`
    : lang === 'en'
      ? 'Highest tier reached'
      : 'Palier maximal atteint'
  const aria =
    lang === 'en'
      ? `${familyLabel(family, lang)} badge: ${currentTier}. ${countLabel}. ${nextLabel}`
      : `Badge ${familyLabel(family, lang)} : ${currentTier}. ${countLabel}. ${nextLabel}`

  return (
    <article
      className={`badge-family tier-${badge.tier ?? 'none'}`}
      aria-label={aria}
    >
      <div className="badge-family-head">
        <span className="badge-medal" aria-hidden="true">
          <Icon name={meta.icon} size={20} />
        </span>
        <div>
          <b>{meta.label[lang]}</b>
          <small>{currentTier}</small>
        </div>
        <strong>{badge.count}</strong>
      </div>
      <div
        className="badge-bar"
        role="img"
        aria-label={
          lang === 'en'
            ? `${Math.round(badge.percent)}% towards the next tier`
            : `${Math.round(badge.percent)} % vers le palier suivant`
        }
      >
        <span
          key={Math.round(badge.percent)}
          style={barStyle(badge.percent)}
        />
      </div>
      <small className="badge-next">{nextLabel}</small>
    </article>
  )
}

function SpecialtyBadgeCard({ badge }: { badge: SpecialtyProgress }) {
  const lang = useLang()
  const currentTier = badge.tier
    ? tierName(badge.tier, lang)
    : lang === 'en'
      ? 'No tier yet'
      : 'Aucun palier'
  const countLabel = `${badge.count} ${
    badge.count === 1
      ? lang === 'en'
        ? 'validated answer'
        : 'réponse validée'
      : lang === 'en'
        ? 'validated answers'
        : 'réponses validées'
  }`
  const nextLabel = badge.nextTier
    ? lang === 'en'
      ? `${badge.remaining} more for ${tierName(badge.nextTier, lang)}`
      : `${badge.remaining} de plus pour le palier ${tierName(badge.nextTier, lang)}`
    : lang === 'en'
      ? 'Highest tier reached'
      : 'Palier maximal atteint'

  return (
    <article
      className={`specialty-badge tier-${badge.tier ?? 'none'}`}
      aria-label={`Expert ${badge.technology} — ${currentTier}, ${countLabel}`}
    >
      <div className="specialty-badge-head">
        <span aria-hidden="true">
          <Icon name="code" size={18} />
        </span>
        <div>
          <b>Expert {badge.technology}</b>
          <small>
            {currentTier} · {countLabel}
          </small>
        </div>
      </div>
      <div className="badge-bar" aria-hidden="true">
        <span
          key={Math.round(badge.percent)}
          style={barStyle(badge.percent)}
        />
      </div>
      <small className="badge-next">{nextLabel}</small>
    </article>
  )
}

function CommunityBadgeTile({ badge }: { badge: CommunityBadgeProgress }) {
  const lang = useLang()
  const meta = COMMUNITY_META[badge.id]
  const state =
    badge.unlocked
      ? lang === 'en'
        ? 'Unlocked'
        : 'Débloqué'
      : lang === 'en'
        ? 'Locked'
        : 'À débloquer'
  return (
    <article
      className={`community-badge ${badge.unlocked ? 'unlocked' : ''}`}
      aria-label={`${meta.title[lang]} — ${state}. ${meta.description[lang]}`}
    >
      <span aria-hidden="true">
        <Icon name={badge.unlocked ? meta.icon : 'lock'} size={19} />
      </span>
      <div>
        <b>{meta.title[lang]}</b>
        <small>{meta.description[lang]}</small>
      </div>
      <em>
        {badge.id === 'kind'
          ? `${badge.count} / ${badge.target}`
          : badge.unlocked
            ? '✓'
            : '—'}
      </em>
    </article>
  )
}

function QuestChecklist({ quest }: { quest: ProgressSummary['quest'] }) {
  const lang = useLang()
  return (
    <ul className="quest-list">
      {quest.missions.map((mission) => (
        <li key={mission.id} className={mission.done ? 'done' : ''}>
          <span className="quest-check" aria-hidden="true">
            {mission.done && <Icon name="check" size={14} />}
          </span>
          <span>
            <Icon name={QUEST_META[mission.id].icon} size={18} />
            <small>{questLabel(mission.id, lang)}</small>
          </span>
          <em>
            {mission.done
              ? lang === 'en'
                ? 'Done'
                : 'Fait'
              : lang === 'en'
                ? 'To do'
                : 'À faire'}
          </em>
        </li>
      ))}
    </ul>
  )
}

function ChallengePanel({
  challenge,
}: {
  challenge: ProgressSummary['challenge']
}) {
  const lang = useLang()
  const target = challenge.target || CHALLENGE_TARGET
  const percent = Math.min(
    100,
    (challenge.resolved / Math.max(1, target)) * 100,
  )
  const remaining = Math.max(0, target - challenge.resolved)
  const message = challenge.achieved
    ? challenge.badgeUnlocked
      ? lang === 'en'
        ? 'Goal reached! The “Challenge of the week” badge is unlocked.'
        : 'Objectif atteint ! Le badge « Défi de la semaine » est débloqué.'
      : lang === 'en'
        ? 'The community reached the goal. Take one action this week to unlock the badge.'
        : 'La communauté a atteint l’objectif. Fais une action cette semaine pour débloquer le badge.'
    : lang === 'en'
      ? `${remaining} more question${remaining > 1 ? 's' : ''} to solve this week.`
      : `${remaining} question${remaining > 1 ? 's' : ''} encore à résoudre cette semaine.`

  return (
    <section className="glass challenge-panel">
      <div className="challenge-head">
        <span aria-hidden="true">
          <Icon name="target" size={21} />
        </span>
        <div>
          <b>{lang === 'en' ? 'Weekly challenge' : 'Défi de la semaine'}</b>
          <small>
            {lang === 'en'
              ? 'The whole community'
              : 'Toute la communauté'}
          </small>
        </div>
      </div>
      <div className="challenge-score">
        <b>
          {challenge.resolved} / {target}
        </b>
        <span>
          {lang === 'en' ? 'questions solved' : 'questions résolues'}
        </span>
      </div>
      <div
        className="challenge-bar"
        role="img"
        aria-label={
          lang === 'en'
            ? `${challenge.resolved} out of ${target} questions solved`
            : `${challenge.resolved} questions résolues sur ${target}`
        }
      >
        <span key={Math.round(percent)} style={barStyle(percent)} />
      </div>
      <p>{message}</p>
    </section>
  )
}

export function Profile({
  go,
  progressResult,
  progressLoading,
  progressError,
  onRefreshProgress,
  dataSaver,
  saveData,
  onDataSaverChange,
  effectsPreference,
  onEffectsPreferenceChange,
}: {
  go: (s: Screen) => void
  progressResult: ProgressResult | null
  progressLoading: boolean
  progressError: string | null
  onRefreshProgress: () => void
  dataSaver: boolean
  saveData: boolean
  onDataSaverChange: (value: boolean) => void
  effectsPreference: EffectsPreference
  onEffectsPreferenceChange: (value: EffectsPreference) => void
}) {
  const { user, profile, profileError } = useAuthSession()
  const { stats, statsLoading, statsError } = useAuthStats()
  const { signOut, refreshProfile, refreshStats } = useAuthActions()
  const lang = useLang()
  const [ledger, setLedger] = useState<LedgerEntry[] | null>(null)
  const [ledgerError, setLedgerError] = useState<string | null>(null)
  const [ledgerReload, setLedgerReload] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [haptics, setHaptics] = useState(readHapticsEnabled)
  const [displayNameDraft, setDisplayNameDraft] = useState(
    profile?.display_name ?? '',
  )
  const [displayNameBusy, setDisplayNameBusy] = useState(false)
  const [displayNameError, setDisplayNameError] = useState<string | null>(null)
  const [displayNameSaved, setDisplayNameSaved] = useState(false)
  const userId = user?.id
  const hapticsActive = haptics && !dataSaver
  const [reducedMotion, setReducedMotion] = useState(reducedMotionPreferred)

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return
    }
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReducedMotion(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])

  useEffect(() => {
    setDisplayNameDraft(profile?.display_name ?? '')
  }, [profile?.display_name])

  useEffect(() => {
    if (!userId) {
      setLedger([])
      return
    }
    let active = true
    setLedger(null)
    setLedgerError(null)
    getMyLedger(20)
      .then((entries) => {
        if (active) setLedger(entries)
      })
      .catch((cause: unknown) => {
        if (active) setLedgerError(toFrenchError(cause))
      })
    return () => {
      active = false
    }
  }, [userId, ledgerReload])

  const displayName = profile?.display_name.trim() || profile?.pseudo || ''
  const pseudo = profile?.pseudo ?? ''
  const avatar = profile?.avatar_url.startsWith('https://')
    ? profile.avatar_url
    : ''
  const initials = initialsFor(displayName, pseudo)
  const trimmedDisplayName = displayNameDraft.trim()
  const displayNameValid =
    trimmedDisplayName.length >= 2 && trimmedDisplayName.length <= 40
  const displayNameChanged =
    trimmedDisplayName !== (profile?.display_name ?? '').trim()
  const progress = progressResult?.progress ?? null
  const totalEarned = progress?.level.totalEarned ?? stats?.total_earned ?? 0
  const info = progress?.level ?? levelFor(totalEarned)
  const levelIndex = levelIndexFor(totalEarned)
  const fromCache = progressResult?.fromCache ?? false
  const savedAt = progressResult?.savedAt ?? null
  const levelName =
    lang === 'en' ? info.current.nameEn : info.current.name

  const progressLabel = progress || stats
    ? info.next
      ? lang === 'en'
        ? `${info.remaining} more points to become ${info.next.nameEn}`
        : `Encore ${info.remaining} points pour devenir ${info.next.name}`
      : lang === 'en'
        ? 'Highest level reached'
        : 'Niveau maximal atteint'
    : statsLoading
      ? lang === 'en'
        ? 'Loading…'
        : 'Chargement…'
      : (statsError ?? (lang === 'en' ? 'Points unavailable' : 'Points indisponibles'))

  const handleSignOut = async () => {
    setActionError(null)
    setSigningOut(true)
    const result = await signOut()
    if (result.error) {
      setActionError(result.error)
      setSigningOut(false)
    }
  }

  const handleDisplayNameSave = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault()
    if (!displayNameValid || !displayNameChanged || displayNameBusy) return
    setDisplayNameBusy(true)
    setDisplayNameError(null)
    setDisplayNameSaved(false)
    try {
      await updateMyProfile({ display_name: trimmedDisplayName })
      await refreshProfile()
      setDisplayNameSaved(true)
    } catch (cause) {
      setDisplayNameError(toFrenchError(cause))
    } finally {
      setDisplayNameBusy(false)
    }
  }

  const families: BadgeFamily[] = ['help', 'share', 'useful', 'streak']
  const plural = (count: number | null, one: string, many: string) =>
    count === 1 ? one : many

  return (
    <main className="screen">
      <Header title="Mon profil" />
      <div className="profile-layout">
        <div>
          {profileError && (
            <div className="glass profile-notice" role="status">
              <p>{profileError}</p>
              <button className="link-btn" onClick={() => void refreshProfile()}>
                Réessayer
              </button>
            </div>
          )}
          {progressError && (
            <div className="glass profile-notice" role="status">
              <p>{progressError}</p>
              <button className="link-btn" onClick={onRefreshProgress}>
                Réessayer
              </button>
            </div>
          )}
          <section className="profile-head">
            <div className={`avatar level-${levelIndex}`}>
              {avatar ? <img src={avatar} alt="" /> : initials}
              <i />
            </div>
            <div>
              <h1>{displayName || 'Profil indisponible'}</h1>
              <p>{pseudo ? `@${pseudo}` : profileError ?? ''}</p>
            </div>
          </section>
          <form className="glass profile-name-form" onSubmit={handleDisplayNameSave}>
            <label htmlFor="profile-display-name">
              {lang === 'en' ? 'Display name' : 'Nom affiché'}
            </label>
            <div className="profile-name-row">
              <input
                id="profile-display-name"
                className="text-input"
                type="text"
                value={displayNameDraft}
                onChange={(event) => {
                  setDisplayNameDraft(event.target.value)
                  setDisplayNameSaved(false)
                }}
                minLength={2}
                maxLength={40}
                autoComplete="name"
                placeholder={pseudo || undefined}
                aria-describedby="profile-display-name-help"
              />
              <button
                className="secondary"
                type="submit"
                disabled={
                  !displayNameValid || !displayNameChanged || displayNameBusy
                }
                aria-busy={displayNameBusy || undefined}
              >
                {displayNameBusy
                  ? lang === 'en'
                    ? 'Saving…'
                    : 'Enregistrement…'
                  : lang === 'en'
                    ? 'Save'
                    : 'Enregistrer'}
              </button>
            </div>
            <small id="profile-display-name-help">
              {lang === 'en'
                ? '2 to 40 characters. It appears in your greeting and on your contributions.'
                : '2 à 40 caractères. Il apparaît dans ta salutation et sur tes contributions.'}
            </small>
            {displayNameError && (
              <p className="inline-error" role="alert">
                {displayNameError}
              </p>
            )}
            {displayNameSaved && (
              <p className="profile-name-saved" role="status">
                {lang === 'en'
                  ? 'Display name saved.'
                  : 'Nom affiché enregistré.'}
              </p>
            )}
          </form>
          <section className="glass stats">
            <div>
              <b>
                <LivePoints value={stats?.balance ?? null} />
              </b>
              <span>Solde</span>
            </div>
            <div>
              <b>
                <AnimatedNumber value={stats?.total_earned ?? null} />
              </b>
              <span>Total gagné</span>
            </div>
            <div>
              <b className="stats-level">
                <LevelEmblem index={levelIndex} size={22} />
                {levelName || '—'}
              </b>
              <span>Niveau</span>
            </div>
            <i>
              <span
                key={Math.round(info.percent)}
                style={barStyle(info.percent)}
              />
            </i>
            <small>{progressLabel}</small>
          </section>
          {statsError && (
            <button
              className="link-btn stats-retry"
              onClick={() => void refreshStats()}
            >
              Réessayer
            </button>
          )}

          {progressLoading && !progress ? (
            <section className="glass progress-loading" role="status">
              {lang === 'en'
                ? 'Loading your progress…'
                : 'Chargement de ta progression…'}
            </section>
          ) : progress ? (
            <>
              <section className="glass streak-panel">
                <div className="streak-head">
                  <span className="streak-flame" aria-hidden="true">
                    <Icon name="flame" size={27} />
                  </span>
                  <div>
                    <b>{progress.streak.current}</b>
                    <span>
                      {lang === 'en'
                        ? progress.streak.current === 1
                          ? 'consecutive week'
                          : 'consecutive weeks'
                        : progress.streak.current === 1
                          ? 'semaine d’affilée'
                          : 'semaines d’affilée'}
                    </span>
                  </div>
                  <em className={progress.activeThisWeek ? 'active' : ''}>
                    {progress.activeThisWeek
                      ? lang === 'en'
                        ? 'This week counts'
                        : 'Cette semaine compte'
                      : lang === 'en'
                        ? 'Your turn this week'
                        : 'À toi de jouer cette semaine'}
                  </em>
                </div>
                <p>
                  {progress.streak.current > 0
                    ? lang === 'en'
                      ? `Your best streak: ${progress.streak.best} week${progress.streak.best > 1 ? 's' : ''}.`
                      : `Ta meilleure série : ${progress.streak.best} semaine${progress.streak.best > 1 ? 's' : ''}.`
                    : lang === 'en'
                      ? 'One useful action this week starts your streak.'
                      : 'Une action utile cette semaine lance ta série.'}
                </p>
                <small>
                  {progress.streak.jokersUsed > 0
                    ? lang === 'en'
                      ? `${progress.streak.jokersUsed} joker${progress.streak.jokersUsed > 1 ? 's' : ''} used. A joker forgives one missed week out of four.`
                      : `${progress.streak.jokersUsed} joker${progress.streak.jokersUsed > 1 ? 's' : ''} utilisé${progress.streak.jokersUsed > 1 ? 's' : ''}. Un joker pardonne une semaine manquée sur quatre.`
                    : lang === 'en'
                      ? 'A joker forgives one missed week out of four.'
                      : 'Un joker pardonne une semaine manquée sur quatre.'}
                </small>
                {fromCache && savedAt && (
                  <small className="cache-date">
                    {lang === 'en' ? 'Last update: ' : 'Dernière mise à jour : '}
                    {formatDateTime(savedAt, lang)}
                  </small>
                )}
              </section>

              <section className="glass quest-panel">
                <div className="section-title">
                  <h2>{lang === 'en' ? 'Weekly quest' : 'Quête de la semaine'}</h2>
                  <span>
                    {progress.quest.completed} / {progress.quest.total}
                  </span>
                </div>
                <QuestChecklist quest={progress.quest} />
                {progress.quest.allDone && (
                  <p className="quest-success">
                    {lang === 'en'
                      ? 'Quest complete! All three missions are done.'
                      : 'Quête terminée ! Les trois missions sont faites.'}
                  </p>
                )}
              </section>

              <ChallengePanel challenge={progress.challenge} />

              <section className="section profile">
                <h2>{lang === 'en' ? 'My badges' : 'Mes badges'}</h2>
                <div className="badge-families">
                  {families.map((family) => (
                    <BadgeFamilyCard
                      key={family}
                      family={family}
                      badge={progress.badges[family]}
                    />
                  ))}
                </div>

                <h2>Spécialités</h2>
                {progress.badges.specialties.length > 0 ? (
                  <div className="specialty-grid">
                    {progress.badges.specialties.map((badge) => (
                      <SpecialtyBadgeCard
                        key={badge.technology}
                        badge={badge}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="progress-hint">
                    {lang === 'en'
                      ? 'Answer questions in a technology to become an “Expert Python”.'
                      : 'Réponds à des questions d’une technologie pour devenir « Expert Python ».'}
                  </p>
                )}

                <h2>Communauté</h2>
                <div className="community-grid">
                  {progress.badges.community.map((badge) => (
                    <CommunityBadgeTile key={badge.id} badge={badge} />
                  ))}
                </div>

                <div className="impact impact-three">
                  <div>
                    <b>{progress.totals.resolvedQuestions}</b>
                    <span>
                      {lang === 'en'
                        ? plural(
                            progress.totals.resolvedQuestions,
                            'question solved',
                            'questions solved',
                          )
                        : plural(
                            progress.totals.resolvedQuestions,
                            'question résolue',
                            'questions résolues',
                          )}
                    </span>
                  </div>
                  <div>
                    <b>{progress.totals.projects}</b>
                    <span>
                      {lang === 'en'
                        ? plural(
                            progress.totals.projects,
                            'project shared',
                            'projects shared',
                          )
                        : plural(
                            progress.totals.projects,
                            'projet partagé',
                            'projets partagés',
                          )}
                    </span>
                  </div>
                  <div>
                    <b>{progress.totals.members ?? '—'}</b>
                    <span>
                      {lang === 'en'
                        ? plural(progress.totals.members, 'member', 'members')
                        : plural(progress.totals.members, 'membre', 'membres')}
                    </span>
                  </div>
                </div>

                <button
                  className="secondary profile-how"
                  onClick={() => go('how')}
                  type="button"
                >
                  <Icon name="book" size={18} />{' '}
                  {lang === 'en' ? 'How it works' : 'Comment ça marche'}
                </button>
              </section>
            </>
          ) : null}

          <section className="glass effects-row">
            <div>
              <b>{lang === 'en' ? 'Visual effects' : 'Effets visuels'}</b>
              <small>
                {effectsPreference === 'auto'
                  ? document.documentElement.dataset.effects === 'light'
                    ? lang === 'en'
                      ? 'Auto: light mode on this device.'
                      : 'Auto : mode léger sur cet appareil.'
                    : lang === 'en'
                      ? 'Auto: full effects, adapted if the device slows down.'
                      : 'Auto : effets complets, allégés si l’appareil ralentit.'
                  : effectsPreference === 'light'
                    ? lang === 'en'
                      ? 'Static background, no blur, no confetti.'
                      : 'Fond statique, sans flou ni confettis.'
                    : lang === 'en'
                      ? 'Halos, blur and animations stay on.'
                      : 'Halos, flou et animations restent actifs.'}
                {effectsPreference === 'full' && reducedMotion && (
                  <span className="effects-note">
                    {lang === 'en'
                      ? 'Your system asks for reduced motion: animations stay off.'
                      : 'Ton système demande de réduire les animations : elles restent coupées.'}
                  </span>
                )}
              </small>
            </div>
            <div
              className="effects-choice"
              role="radiogroup"
              aria-label={lang === 'en' ? 'Visual effects' : 'Effets visuels'}
            >
              {(
                [
                  ['auto', lang === 'en' ? 'Auto' : 'Auto'],
                  ['full', lang === 'en' ? 'Full' : 'Complets'],
                  ['light', lang === 'en' ? 'Light' : 'Légers'],
                ] as [EffectsPreference, string][]
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={effectsPreference === value}
                  className={effectsPreference === value ? 'active' : ''}
                  onClick={() => onEffectsPreferenceChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
          <section className="glass saver-row">
            <div>
              <b>{lang === 'en' ? 'Data saver' : 'Économie de données'}</b>
              <small>
                {dataSaver
                  ? effectsPreference === 'full'
                    ? lang === 'en'
                      ? 'On manually: it keeps animations off. Press Full again to turn it off.'
                      : 'Activée manuellement : elle garde les animations coupées. Touche « Complets » pour la couper.'
                    : saveData
                      ? lang === 'en'
                        ? 'Turned on automatically by your phone. You can still turn it off here.'
                        : 'Activée automatiquement par ton téléphone. Tu peux la couper ici.'
                      : lang === 'en'
                        ? 'On: animations and blur are off, shadows are lighter.'
                        : 'Activée : animations et flou coupés, ombres allégées.'
                  : saveData
                    ? lang === 'en'
                      ? 'Your phone requests data saving; it is currently off here.'
                      : 'Ton téléphone demande l’économie de données ; elle est coupée ici pour l’instant.'
                    : lang === 'en'
                      ? 'Turns off animations and blur, and lightens shadows.'
                      : 'Coupe les animations et le flou, et allège les ombres.'}
              </small>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={dataSaver}
              aria-label={
                lang === 'en' ? 'Data saver' : 'Économie de données'
              }
              className={`switch ${dataSaver ? 'on' : ''}`}
              onClick={() => onDataSaverChange(!dataSaver)}
            >
              <span aria-hidden="true" />
            </button>
          </section>
          <section className="glass saver-row haptics-row">
            <div>
              <b>{lang === 'en' ? 'Haptic feedback' : 'Retour haptique'}</b>
              <small id="haptics-help">
                {dataSaver
                  ? lang === 'en'
                    ? 'Disabled by Data saver.'
                    : 'Coupé par l’Économie de données.'
                  : lang === 'en'
                    ? 'A light vibration on validation and celebration.'
                    : 'Une vibration légère à la validation et aux célébrations.'}
              </small>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hapticsActive}
              aria-label={
                lang === 'en' ? 'Haptic feedback' : 'Retour haptique'
              }
              aria-describedby="haptics-help"
              aria-disabled={dataSaver || undefined}
              className={`switch ${hapticsActive ? 'on' : ''}`}
              onClick={() => {
                if (dataSaver) return
                const next = !haptics
                writeHapticsEnabled(next)
                setHaptics(next)
                if (next) vibrate(10)
              }}
            >
              <span aria-hidden="true" />
            </button>
          </section>
          <section className="glass lang-row">
            <span>Langue</span>
            <AccountLangToggle />
          </section>
          <button
            className="danger logout"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            type="button"
          >
            {signingOut ? 'Déconnexion…' : 'Se déconnecter'}
          </button>
          {actionError && (
            <p className="inline-error" role="alert">
              {actionError}
            </p>
          )}
        </div>
        <section className="profile-history">
          <h2>Historique des points</h2>
          <div className="glass history">
            {ledgerError ? (
              <p className="history-state error" role="status">
                {ledgerError}
                <button
                  className="link-btn"
                  onClick={() => setLedgerReload((value) => value + 1)}
                >
                  Réessayer
                </button>
              </p>
            ) : ledger === null ? (
              <p className="history-state">Chargement de l’historique…</p>
            ) : ledger.length === 0 ? (
              <p className="history-state">Aucun mouvement pour le moment.</p>
            ) : (
              ledger.map((entry) => {
                const negative = entry.delta < 0
                const deltaLabel =
                  entry.delta > 0
                    ? `+${entry.delta}`
                    : entry.delta < 0
                      ? `−${Math.abs(entry.delta)}`
                      : '0'
                return (
                  <div key={entry.id}>
                    <i className={negative ? 'minus' : ''}>
                      {entry.delta > 0 ? '+' : entry.delta < 0 ? '−' : '•'}
                    </i>
                    <p>
                      <b>{entry.reasonLabel}</b>
                      <small>{formatLedgerDate(entry.created_at, lang)}</small>
                    </p>
                    <strong className={negative ? 'minus' : ''}>
                      {deltaLabel}
                    </strong>
                  </div>
                )
              })
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
