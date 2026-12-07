'use client';

/**
 * The first sign-in walkthrough: shown once, right after the session
 * that registered the key as a platform user (`firstSession`);
 * nothing is stored about whether it was finished. Five steps, each skippable: profile, name,
 * relay list, media servers, follows by hashtag. Steps the account has done already (here or in another client)
 * are marked done and passed over; the lookup and every write follow src/lib/onboarding/steps.ts.
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { NostrEvent } from 'nostr-tools';
import { CheckCircle2, Circle, MinusCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button/Button';
import { NameSettings } from '@/components/settings/NameSettings';
import { useRouter } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/authStore';
import { waitForIndex } from '@/lib/nostr/wait-for-index';
import { profileFieldsOf } from '@/lib/nostr/profile';
import { firstOpenStep, lookupAccount, nextStep, stepDone, STEPS, type AccountLookup, type StepId } from '@/lib/onboarding/steps';
import type { PopularTag } from '@/lib/db/queries/onboarding';
import { ProfileStep } from './ProfileStep';
import { RelayStep } from './RelayStep';
import { MediaStep } from './MediaStep';
import { FollowStep } from './FollowStep';
import { MissingNotice } from './MissingNotice';

type Mark = 'done' | 'skipped';
type NewKind = 'profile' | 'relays' | 'media' | 'follows';

export function Welcome({ tags }: { tags: PopularTag[] }) {
  const t = useTranslations('welcome');
  const router = useRouter();
  const pubkey = useAuthStore((s) => s.pubkey)!;
  const [lookup, setLookup] = useState<AccountLookup | null>(null);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  /** the step shown; 'end' after the last */
  const [step, setStep] = useState<StepId | 'end' | null>(null);
  const [marks, setMarks] = useState<Partial<Record<StepId, Mark>>>({});
  /** the user confirmed they have none of these, so a new one may be created */
  const [confirmedNew, setConfirmedNew] = useState<Partial<Record<NewKind, boolean>>>({});
  const [signed, setSigned] = useState<string[]>([]);
  const [finishing, setFinishing] = useState(false);
  const [leavingName, setLeavingName] = useState(false);

  const load = useCallback(async (first: boolean) => {
    if (!first) {
      setFailed(false);
      setRetrying(true);
    }
    try {
      const found = await lookupAccount(pubkey);
      setLookup(found);
      if (first) setStep(firstOpenStep(found) ?? 'end');
    } catch {
      setFailed(true);
    } finally {
      setRetrying(false);
    }
  }, [pubkey]);

  useEffect(() => {
    let cancelled = false;
    lookupAccount(pubkey).then(
      (found) => {
        if (cancelled) return;
        setLookup(found);
        setStep(firstOpenStep(found) ?? 'end');
      },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [pubkey]);

  if (failed && !lookup) {
    return (
      <div className="flex flex-col gap-3 text-sm text-text-secondary" role="alert" data-testid="welcome-failed">
        <p className="m-0">{t('lookupFailed')}</p>
        <div><Button size="sm" variant="secondary" onClick={() => { setFailed(false); void load(true); }}><RefreshCw size={14} aria-hidden="true" />{t('missing.retry')}</Button></div>
      </div>
    );
  }
  if (!lookup || step === null) return <p className="text-sm text-text-muted" role="status" data-testid="welcome-loading">{t('loading')}</p>;

  const isDone = (s: StepId) => marks[s] === 'done' || stepDone(s, lookup);
  const goNext = (from: StepId, mark: Mark) => {
    setMarks((m) => ({ ...m, [from]: mark }));
    setStep(nextStep(from) ?? 'end');
  };
  const confirm = (kind: NewKind) => () => setConfirmedNew((c) => ({ ...c, [kind]: true }));
  const retry = () => void load(false);
  const record = (id: string | null) => { if (id) setSigned((s) => [...s, id]); };

  const finish = async () => {
    setFinishing(true);
    // The feed is read from the read index: let it take in what was signed here first
    if (signed.length > 0) await waitForIndex(signed).catch(() => false);
    router.push('/feed');
  };

  const body = (s: StepId) => {
    switch (s) {
      case 'profile':
        return (
          <ProfileStep
            key={lookup.profile?.id ?? 'none'}
            pubkey={pubkey}
            current={lookup.profile}
            confirmedNew={Boolean(confirmedNew.profile)}
            retrying={retrying}
            onRetry={retry}
            onConfirmNew={confirm('profile')}
            onSaved={(event: NostrEvent) => { setLookup((l) => l && { ...l, profile: event }); record(event.id); goNext('profile', 'done'); }}
          />
        );
      case 'name':
        // Taking a name signs a new kind 0 with it: from nothing only once the user confirmed
        return lookup.profile === null && !confirmedNew.profile
          ? <MissingNotice what={t('missing.profile')} retrying={retrying} onRetry={retry} onConfirm={confirm('profile')} />
          : <NameSettings onProfileSigned={(id) => record(id)} />;
      case 'relays':
        return (
          <RelayStep
            pubkey={pubkey}
            confirmedNew={Boolean(confirmedNew.relays)}
            retrying={retrying}
            onRetry={retry}
            onConfirmNew={confirm('relays')}
            onSaved={(list, id) => { setLookup((l) => l && { ...l, relayList: list }); record(id); goNext('relays', 'done'); }}
          />
        );
      case 'media':
        return (
          <MediaStep
            pubkey={pubkey}
            confirmedNew={Boolean(confirmedNew.media)}
            retrying={retrying}
            onRetry={retry}
            onConfirmNew={confirm('media')}
            onSaved={(servers, id) => { setLookup((l) => l && { ...l, mediaServers: servers }); record(id); goNext('media', 'done'); }}
          />
        );
      case 'follows':
        return (
          <FollowStep
            pubkey={pubkey}
            tags={tags}
            current={lookup.follows}
            confirmedNew={Boolean(confirmedNew.follows)}
            retrying={retrying}
            onRetry={retry}
            onConfirmNew={confirm('follows')}
            onFollowed={(event) => { setLookup((l) => l && { ...l, follows: event }); record(event.id); setMarks((m) => ({ ...m, follows: 'done' })); }}
          />
        );
    }
  };

  const summary = (s: StepId) => {
    switch (s) {
      case 'profile': return t('done.profile', { name: profileFieldsOf(lookup.profile).displayName });
      case 'name': return lookup.name ? t('done.name', { name: lookup.name }) : t('done.nameHere');
      case 'relays': return t('done.relays', { count: lookup.relayList?.length ?? 0 });
      case 'media': return t('done.media', { count: lookup.mediaServers?.length ?? 0 });
      case 'follows': return t('done.follows');
    }
  };

  /** Name: whether the user now has one is read again when they move on */
  const leaveName = async () => {
    if (leavingName) return;
    setLeavingName(true);
    const again = await lookupAccount(pubkey, { relayList: async () => lookup.relayList }).catch(() => null);
    setLeavingName(false);
    if (again) setLookup((l) => l && { ...l, name: again.name, profile: again.profile ?? l.profile });
    setMarks((m) => ({ ...m, name: again?.name ? 'done' : 'skipped' }));
    // The user may have moved to another step meanwhile: stay there
    setStep((s) => (s === 'name' ? (nextStep('name') ?? 'end') : s));
  };

  return (
    <div className="flex flex-col gap-6" data-testid="welcome">
      <p className="m-0 text-sm text-text-secondary">{t('intro')}</p>
      <ol className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label={t('stepsLabel')}>
        {STEPS.map((s, i) => {
          const mark = isDone(s) ? 'done' : marks[s];
          const Icon = mark === 'done' ? CheckCircle2 : mark === 'skipped' ? MinusCircle : Circle;
          return (
            <li key={s}>
              <button
                type="button"
                onClick={() => setStep(s)}
                aria-current={step === s ? 'step' : undefined}
                data-testid={`welcome-step-${s}`}
                data-state={mark ?? 'open'}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${step === s ? 'border-primary text-text-primary' : 'border-border text-text-secondary hover:border-border-focus'}`}
              >
                <Icon size={14} aria-hidden="true" className={mark === 'done' ? 'text-success' : ''} />
                {i + 1}. {t(`steps.${s}`)}
              </button>
            </li>
          );
        })}
      </ol>

      {step === 'end' ? (
        <section className="flex flex-col gap-3" data-testid="welcome-end">
          <h2 className="m-0 text-lg font-semibold text-text-primary">{t('end.title')}</h2>
          <p className="m-0 text-sm text-text-secondary">{t('end.text')}</p>
          <div><Button onClick={finish} loading={finishing} data-testid="welcome-finish">{t('end.start')}</Button></div>
        </section>
      ) : (
        <section className="flex flex-col gap-4" aria-labelledby="welcome-step-title" data-testid={`welcome-body-${step}`}>
          <div>
            <h2 id="welcome-step-title" className="m-0 text-lg font-semibold text-text-primary">{t(`steps.${step}`)}</h2>
            <p className="m-0 mt-1 text-sm text-text-secondary">{t(`about.${step}`)}</p>
          </div>
          {failed && (
            <p role="alert" className="m-0 text-sm text-rose-500" data-testid="welcome-retry-failed">{t('lookupFailed')}</p>
          )}
          {isDone(step) && step !== 'follows' && step !== 'name' ? (
            <p className="m-0 flex items-center gap-2 text-sm text-text-secondary" data-testid="welcome-step-done">
              <CheckCircle2 size={16} aria-hidden="true" className="text-success" />
              {summary(step)}
            </p>
          ) : (
            body(step)
          )}
          {isDone(step) && step === 'follows' && (
            <p className="m-0 flex items-center gap-2 text-sm text-text-secondary" data-testid="welcome-step-done">
              <CheckCircle2 size={16} aria-hidden="true" className="text-success" />
              {t('done.follows')}
            </p>
          )}
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            {step === 'name' ? (
              <>
                <Button size="sm" onClick={leaveName} loading={leavingName} data-testid="welcome-next">{t('next')}</Button>
              </>
            ) : isDone(step) ? (
              <Button size="sm" onClick={() => goNext(step, 'done')} data-testid="welcome-next">{t('next')}</Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => goNext(step, 'skipped')} data-testid="welcome-skip">{t('skip')}</Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
