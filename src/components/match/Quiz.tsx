'use client';

// The Donor Match quiz (SPEC 5.2, 6.5, 10): one question per screen, driven by the question bank.
// The first screen asks every donor their city (a native select, version 2 of the bank); the rest
// are radio groups. Answers live in state until the last Next, which posts them to /api/match and
// opens the saved results. Scoring never runs here.

import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';

import { Notice, SelectField } from '@/components/form';
import { Button, QuizOption } from '@/components/ui';
import { visibleQuestions, type Question } from '@/lib/match/questions';
import type { Answers } from '@/lib/match/types';

const ARROW_STEPS: Readonly<Record<string, number>> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};

export const QUIZ_ERROR_MESSAGES = {
  invalid:
    'Some of your answers did not come through. Go back through the questions and try again.',
  rateLimited:
    'You have taken the quiz many times in the last minute. Wait a minute and try again.',
  failed: 'We could not find your matches just now. Try again in a minute.',
} as const;

type Status = { state: 'idle' } | { state: 'pending' } | { state: 'error'; message: string };

function radiosIn(group: HTMLElement | null): HTMLElement[] {
  return Array.from(group?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
}

function isAnswered(question: Question, answers: Answers): boolean {
  const answer = answers[question.id];
  return answer !== undefined && question.options.some((option) => option.id === answer);
}

/**
 * The answers to the bank's visible questions, in bank order. Every question is visible since
 * version 2, so the city goes with every set; scoring uses it only after "Near where I live".
 */
export function answersToSubmit(answers: Answers): Answers {
  const submitted: Answers = {};
  for (const question of visibleQuestions(answers)) {
    const answer = answers[question.id];
    if (answer !== undefined) submitted[question.id] = answer;
  }
  return submitted;
}

function messageFor(status: number): string {
  if (status === 400) return QUIZ_ERROR_MESSAGES.invalid;
  if (status === 429) return QUIZ_ERROR_MESSAGES.rateLimited;
  return QUIZ_ERROR_MESSAGES.failed;
}

export function Quiz() {
  const router = useRouter();
  const baseId = useId();
  const [answers, setAnswers] = useState<Answers>({});
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<Status>({ state: 'idle' });

  const visible = useMemo(() => visibleQuestions(answers), [answers]);
  const total = visible.length;
  const index = Math.min(step, total - 1);
  const question = visible[index] as Question;
  const position = index + 1;
  const answered = isAnswered(question, answers);
  const isFirst = index === 0;
  const isLast = index === total - 1;
  const pending = status.state === 'pending';

  const headingId = `${baseId}-question`;
  const progressId = `${baseId}-progress`;
  const selectId = `${baseId}-city`;

  const headingRef = useRef<HTMLHeadingElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const shownQuestionId = useRef(question.id);

  // A new screen: move focus to its question so it is announced and the next Tab enters the
  // answers. Not on first load, where focus belongs to the page.
  useEffect(() => {
    if (shownQuestionId.current === question.id) return;
    shownQuestionId.current = question.id;
    headingRef.current?.focus();
  }, [question.id]);

  // Roving tabindex: one tab stop for the group, on the chosen option or else the first.
  const chosen = answers[question.id];
  useEffect(() => {
    const radios = radiosIn(groupRef.current);
    const selectedIndex = question.options.findIndex((option) => option.id === chosen);
    radios.forEach((radio, i) => {
      radio.tabIndex = i === (selectedIndex === -1 ? 0 : selectedIndex) ? 0 : -1;
    });
  }, [question, chosen]);

  function choose(optionId: string) {
    if (pending) return;
    setAnswers((current) => ({ ...current, [question.id]: optionId }));
    if (status.state === 'error') setStatus({ state: 'idle' });
  }

  function onRadioKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const stepBy = ARROW_STEPS[event.key];
    if (stepBy === undefined) return;
    event.preventDefault();
    if (pending) return;
    const radios = radiosIn(groupRef.current);
    const count = question.options.length;
    const focused = radios.indexOf(document.activeElement as HTMLElement);
    const from =
      focused !== -1 ? focused : question.options.findIndex((option) => option.id === chosen);
    const next = from === -1 ? (stepBy > 0 ? 0 : count - 1) : (from + stepBy + count) % count;
    const option = question.options[next];
    if (!option) return;
    choose(option.id);
    radios[next]?.focus();
  }

  function onCityChange(event: ChangeEvent<HTMLSelectElement>) {
    if (event.target.value) choose(event.target.value);
  }

  function back() {
    if (isFirst || pending) return;
    setStatus({ state: 'idle' });
    setStep(index - 1);
  }

  async function submit() {
    setStatus({ state: 'pending' });
    try {
      const response = await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers: answersToSubmit(answers) }),
      });
      if (!response.ok) {
        setStatus({ state: 'error', message: messageFor(response.status) });
        return;
      }
      const body: unknown = await response.json();
      const id =
        body && typeof body === 'object' && 'id' in body && typeof body.id === 'string'
          ? body.id
          : null;
      if (!id) {
        setStatus({ state: 'error', message: QUIZ_ERROR_MESSAGES.failed });
        return;
      }
      // Stay pending while the results page loads.
      router.push(`/match/results/${encodeURIComponent(id)}`);
    } catch {
      setStatus({ state: 'error', message: QUIZ_ERROR_MESSAGES.failed });
    }
  }

  function next() {
    if (!answered || pending) return;
    if (isLast) {
      void submit();
      return;
    }
    setStep(index + 1);
  }

  const nextLabel = pending ? 'Finding your matches' : isLast ? 'See your matches' : 'Next';

  // The quiz container (tokens.json radius-lg): a surface-raised panel on the page's surface-sunken
  // band. Pacific text holds 4.5:1 on surface, surface-raised and pacific-soft only, and in light
  // the quiet Back button's pacific label falls just short of it on surface-sunken, so every
  // control sits on the raised panel. The progress track steps down to sunken to stay visible.
  return (
    <div className="flex flex-col gap-space-6 rounded-lg border border-line bg-surface-raised p-space-5 md:p-space-6">
      <div className="flex flex-col gap-space-2">
        <p id={progressId} className="t-body-sm text-ink-muted">
          Question {position} of {total}
        </p>
        <div
          role="progressbar"
          aria-labelledby={progressId}
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={position}
          aria-valuetext={`Question ${position} of ${total}`}
          className="h-space-2 w-full overflow-hidden rounded-pill bg-surface-sunken"
        >
          <div
            className="h-full rounded-pill bg-pacific"
            style={{ width: `${(position / total) * 100}%` }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-space-5">
        <h2 id={headingId} ref={headingRef} tabIndex={-1} className="t-heading-1">
          {question.prompt}
        </h2>

        {question.kind === 'city-select' ? (
          // Named by the question heading, as the radio groups are. The visible City label stays,
          // and the name contains it.
          <SelectField
            id={selectId}
            label="City"
            placeholder="Choose a city"
            options={question.options.map((option) => ({ value: option.id, label: option.label }))}
            value={chosen ?? ''}
            onChange={onCityChange}
            aria-labelledby={headingId}
            disabled={pending}
          />
        ) : (
          <div
            ref={groupRef}
            role="radiogroup"
            aria-labelledby={headingId}
            onKeyDown={onRadioKeyDown}
            className="flex flex-col gap-space-3"
          >
            {question.options.map((option) => (
              <QuizOption
                key={option.id}
                label={option.label}
                selected={chosen === option.id}
                onSelect={() => choose(option.id)}
                name={question.id}
                value={option.id}
              />
            ))}
          </div>
        )}
      </div>

      {status.state === 'error' ? <Notice tone="alert" title={status.message} /> : null}
      <p role="status" className="sr-only">
        {pending ? 'Finding your matches.' : ''}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-space-3">
        <Button
          variant="quiet"
          onClick={back}
          aria-disabled={isFirst || pending ? 'true' : undefined}
        >
          Back
        </Button>
        <Button
          variant="primary"
          icon={pending ? undefined : 'arrow'}
          onClick={next}
          aria-disabled={!answered || pending ? 'true' : undefined}
          aria-busy={pending || undefined}
        >
          {nextLabel}
        </Button>
      </div>
    </div>
  );
}
