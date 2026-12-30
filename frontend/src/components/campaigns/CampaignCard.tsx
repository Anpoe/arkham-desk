import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  LuScroll,
  LuArrowRight,
  LuUsers,
  LuUser,
  LuLink,
  LuCalendar,
  LuNotebook,
  LuArchive,
} from 'react-icons/lu'
import { campaigns, type Schema } from '../../api'
import WikiMarkdown from './WikiMarkdown'
import CampaignRoleBadge from './CampaignRoleBadge'
import LazyImg from '../LazyImg'
import { systemName } from './campaignLabel'
import CardLink from '../CardLink'
import './personalCover.css'

function formatSessionDate(dateStr: string | null | undefined, locale?: string): string {
  if (!dateStr) return ''
  return new Date(dateStr + 'T00:00:00').toLocaleDateString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * A campaign summary card for the campaigns grid. The card is a real link to
 * the campaign overview (a CardLink overlay), and the Open Notes button is a
 * link of its own, so both support middle click / ctrl-click into a new tab
 * (issue #313).
 */
export interface CampaignCardProps {
  campaign: Schema<'CampaignOut'>
  userId?: string
  badgeLabel?: string
  lastSession?: { last_number?: number | null; active?: boolean }
  personalCode?: string
  subtitle?: string | null
}

export default function CampaignCard({
  campaign,
  userId,
  badgeLabel,
  subtitle,
  personalCode,
  lastSession,
}: CampaignCardProps) {
  const { t, i18n } = useTranslation()
  const acceptedCount =
    campaign.members?.filter((m) => m.status === 'accepted' && !m.is_owner).length ?? 0
  const system = systemName(campaign)
  const personal =
    !!userId && campaign.owner_id === userId && !campaign.is_gm_campaign && !campaign.is_archived
  const accessibleName = [campaign.name, system, personalCode].filter(Boolean).join(' · ')
  const isOwner = campaign.owner_id === userId
  // Cache-bust the banner with updated_at so a re-upload shows without a stale image.
  const bannerSrc = campaign.has_banner
    ? campaigns.bannerUrl(campaign.id, campaign.updated_at)
    : null

  return (
    <div
      className={personal ? 'campaign-card-surface personal-cover' : 'campaign-card-surface'}
    >
      <CardLink
        to={`/campaigns/${campaign.id}/overview`}
        label={t('a11y.campaign.openCampaign', { name: accessibleName })}
      />
      {/* Banner header — 2:1 (wide:tall) aspect ratio. Positioned (which would
          paint it above the CardLink overlay), so pointerEvents:'none' lets
          clicks fall through to the link. */}
      {bannerSrc && (
        <div
          className="character-portrait-frame"
          style={{
            aspectRatio: '2 / 1',
            background: 'var(--bg-deep)',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            overflow: 'hidden',
            pointerEvents: 'none',
          }}
        >
          <LazyImg
            src={bannerSrc}
            alt=""
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              objectPosition: personal ? '50% ' + (campaign.banner_focus_y ?? 50) + '%' : 'center',
              display: 'block',
            }}
          />
        </div>
      )}

      {personal && !bannerSrc && (
        <div className="cover-letter" aria-hidden="true">
          <span>{t('desk.private')}</span>
          <strong>{campaign.name}</strong>
          <div>◆</div>
        </div>
      )}
      {/* Content */}
      <div className="cover-info" style={{ padding: '16px 18px' }}>
        <div className="cover-details">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 6,
              flexWrap: 'wrap',
            }}
          >
            {/* A heading, so a screen reader can jump card to card, in the card's
              own type rather than the global Cinzel/gold. */}
            {!bannerSrc && !personal && (
              <LuScroll size={17} color="var(--gold)" aria-hidden="true" />
            )}
            <h3
              title={campaign.name}
              style={{
                margin: 0,
                fontFamily: 'inherit',
                letterSpacing: 'normal',
                color: 'var(--text)',
                fontSize: 17,
                fontWeight: 600,
                minWidth: 0,
                flex: '1 1 130px',
                overflowWrap: 'anywhere',
                lineHeight: 1.35,
              }}
            >
              {personal && !bannerSrc ? (
                <>
                  <span className="sr-only">{campaign.name}</span>
                  <span aria-hidden={lastSession?.last_number ? undefined : true}>
                    {lastSession?.last_number
                      ? t(lastSession.active ? 'hosting.active' : 'hosting.ended', {
                          n: lastSession.last_number,
                        })
                      : t('desk.created', { date: campaign.created_at?.slice(0, 10) })}
                  </span>
                </>
              ) : (
                campaign.name
              )}
            </h3>
            {bannerSrc && lastSession?.last_number && (
              <span className="campaign-card-state">
                {t(lastSession.active ? 'hosting.active' : 'hosting.ended', {
                  n: lastSession.last_number,
                })}
              </span>
            )}
            {personalCode && (
              <span style={{ fontSize: 13, color: 'var(--text-dim)', overflowWrap: 'anywhere' }}>
                {personalCode}
              </span>
            )}
            {badgeLabel && <CampaignRoleBadge label={badgeLabel} />}
            {campaign.is_archived && (
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <LuArchive size={11} aria-hidden="true" /> {t('campaigns.archivedBadge')}
              </span>
            )}
            {campaign.parent_campaign_id && (
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <LuLink size={11} aria-hidden="true" /> {t('campaigns.linkedToGmCampaign')}
              </span>
            )}
          </div>

          {system && (
            <div
              style={{
                fontSize: 13,
                color: 'var(--text-dim)',
                marginBottom: 10,
                overflowWrap: 'anywhere',
              }}
            >
              {system}
            </div>
          )}

          {/* Description, full width above the info + notes row. */}
          {!personal && campaign.description && (
            <div
              className="sidebar-scroll"
              // Scrollable markdown preview, capped near the banner height so a
              // long description doesn't push the meta row (type/system/schedule)
              // out of view. Positioned so it sits above the CardLink overlay:
              // clicks and wheel-scrolling inside don't open the campaign.
              style={{
                fontSize: 13,
                color: 'var(--text-dim)',
                lineHeight: 1.5,
                maxHeight: 96,
                overflowY: 'auto',
                overscrollBehavior: 'contain',
                marginBottom: 10,
                position: 'relative',
              }}
            >
              <WikiMarkdown body={campaign.description} />
            </div>
          )}
        </div>
        {/* Keep the original schedule row on shared tables. */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: personal ? 'auto' : undefined,
            gap: personal ? 8 : 12,
            flexWrap: personal ? 'wrap' : 'nowrap',
          }}
        >
          <div
            style={{
              display: 'flex',
              gap: 16,
              fontSize: 12,
              color: 'var(--text-muted)',
              flexWrap: 'wrap',
              flex: personal ? '1 0 100%' : 1,
              ...(personal && !campaign.next_session && !subtitle ? { display: 'none' } : {}),
              minWidth: 0,
            }}
          >
            {subtitle && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <LuUser size={12} aria-hidden="true" />
                {subtitle}
              </span>
            )}
            {isOwner && campaign.is_gm_campaign && (
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <LuUsers size={12} aria-hidden="true" />
                {t('campaigns.players', { count: acceptedCount })}
              </span>
            )}
            {campaign.next_session && (
              <span
                style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--gold)' }}
                title={t('campaigns.nextSession')}
              >
                <LuCalendar size={12} aria-hidden="true" />
                {/* The tooltip names the date; a screen reader needs it said. */}
                <span className="sr-only">{t('campaigns.nextSession')}: </span>
                {formatSessionDate(campaign.next_session, i18n.resolvedLanguage || i18n.language)}
              </span>
            )}
          </div>

          {personal && (
            <Link
              to={`/campaigns/${campaign.id}/overview`}
              aria-label={t('entryLink.enter') + ' · ' + accessibleName}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                minHeight: 44,
                padding: '0 14px',
                background: 'var(--gold)',
                borderRadius: 8,
                color: 'var(--on-accent)',
                fontSize: 14,
                fontWeight: 600,
                textDecoration: 'none',
                position: 'relative',
              }}
            >
              {t('entryLink.enter')} <LuArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
          <Link
            to={`/campaigns/${campaign.id}/notes`}
            // One per card: say whose notes.
            aria-label={t('a11y.campaign.openNotesFor', { name: accessibleName })}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: personal ? '0 4px' : '7px 14px',
              minHeight: personal ? 44 : undefined,
              background: personal ? 'transparent' : 'var(--gold)',
              borderRadius: 8,
              color: personal ? 'var(--text-dim)' : 'var(--on-accent)',
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: personal ? 500 : 600,
              flexShrink: 0,
              textDecoration: 'none',
              position: 'relative',
            }}
          >
            <LuNotebook size={15} aria-hidden="true" /> {t('campaigns.openNotes')}
          </Link>
        </div>
      </div>
    </div>
  )
}
