/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CITY_OPTIONS } from '@/data/cities';
import { QUESTION_BANK, type Question } from '@/lib/match/questions';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import { Quiz, QUIZ_ERROR_MESSAGES } from './Quiz';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  push.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  return () => vi.unstubAllGlobals();
});

function bankQuestion(id: string): Question {
  const question = QUESTION_BANK.find((q) => q.id === id);
  if (!question) throw new Error(`No question ${id}`);
  return question;
}

function optionLabel(questionId: string, optionId: string): string {
  const option = bankQuestion(questionId).options.find((o) => o.id === optionId);
  if (!option) throw new Error(`No option ${optionId} on ${questionId}`);
  return option.label;
}

function nextButton() {
  return screen.getByRole('button', { name: /^(Next|See your matches|Finding your matches)/ });
}

function backButton() {
  return screen.getByRole('button', { name: 'Back' });
}

function questionHeading() {
  return screen.getByRole('heading', { level: 2 });
}

/** The first surface ground class on the element or an ancestor: what its text is painted on. */
function nearestGround(element: Element): string | null {
  for (let node: Element | null = element; node; node = node.parentElement) {
    const ground = Array.from(node.classList).find((name) =>
      /^bg-surface(-raised|-sunken)?$/.test(name),
    );
    if (ground) return ground;
  }
  return null;
}

async function answer(user: UserEvent, questionId: string, optionId: string) {
  const prompt = bankQuestion(questionId).prompt;
  expect(questionHeading()).toHaveTextContent(prompt);
  if (bankQuestion(questionId).kind === 'city-select') {
    await user.selectOptions(screen.getByRole('combobox', { name: prompt }), optionId);
  } else {
    const group = screen.getByRole('radiogroup', { name: prompt });
    await user.click(within(group).getByRole('radio', { name: optionLabel(questionId, optionId) }));
  }
  await user.click(nextButton());
}

const CITY_PROMPT = 'Which city are you in?';

/** A complete answer set in bank order (version 2): the city question first. */
const ARTS_ANSWERS = {
  q2: 'ventura',
  q1: 'across_county',
  q3: 'culture',
  q4: 'children_teens',
  q5: 'kid_learns_instrument',
  q6: 'events',
  q7: 'established',
  q8: 'county_plan',
  q9: 'volunteer_events',
  q10: 'youth_orchestra',
  q11: 'not_enough_for_kids',
  q12: 'over_years',
} as const;

describe('Quiz', () => {
  it('opens on the city question, a native select labeled by its prompt, as question 1 of 12', () => {
    render(<Quiz />);
    expect(QUESTION_BANK[0]?.id).toBe('q2');
    expect(questionHeading()).toHaveTextContent(CITY_PROMPT);
    expect(questionHeading()).toHaveClass('t-heading-1');
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    const select = screen.getByRole('combobox', { name: CITY_PROMPT });
    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveAttribute('aria-labelledby', questionHeading().id);
    expect(select).toHaveClass('vcn-form-select');
    expect(select).toHaveValue('');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Choose a city', ...CITY_OPTIONS, 'Outside the county']);
    // The visible label stays, and the accessible name contains it.
    expect(screen.getByText('City', { selector: 'label' })).toHaveAttribute('for', select.id);

    // Every question is visible from the start, so there are twelve throughout.
    expect(screen.getByText('Question 1 of 12')).toBeInTheDocument();
    const progress = screen.getByRole('progressbar');
    expect(progress).toHaveAttribute('aria-valuenow', '1');
    expect(progress).toHaveAttribute('aria-valuemax', '12');
  });

  it('keeps Back disabled on the first question and Next disabled until a city is chosen', async () => {
    const user = userEvent.setup();
    render(<Quiz />);
    expect(backButton()).toHaveAttribute('aria-disabled', 'true');
    expect(nextButton()).toHaveAttribute('aria-disabled', 'true');

    await user.click(nextButton());
    expect(questionHeading()).toHaveTextContent(CITY_PROMPT);
    await user.click(backButton());
    expect(questionHeading()).toHaveTextContent(CITY_PROMPT);

    await user.selectOptions(screen.getByRole('combobox', { name: CITY_PROMPT }), 'outside_county');
    expect(nextButton()).not.toHaveAttribute('aria-disabled');
    expect(backButton()).toHaveAttribute('aria-disabled', 'true');
    // Choosing never advances.
    expect(questionHeading()).toHaveTextContent(CITY_PROMPT);
  });

  it('sets Back and Next on the raised quiz container, never on the sunken page band', async () => {
    // Light pacific on surface-sunken is 4.47:1, short of 4.5:1 for the quiet Back label, so the
    // nearest painted ground of every control must be surface-raised (tokens.json, pacific usage).
    const user = userEvent.setup();
    render(<Quiz />);
    await answer(user, 'q2', 'ojai');
    expect(backButton()).not.toHaveAttribute('aria-disabled');
    for (const control of [backButton(), nextButton()]) {
      expect(nearestGround(control)).toBe('bg-surface-raised');
    }
    const container = backButton().closest('.bg-surface-raised');
    expect(container).toHaveClass('rounded-lg', 'border', 'border-line');
    // The track steps down so the progress bar stays visible on the raised panel.
    expect(screen.getByRole('progressbar')).toHaveClass('bg-surface-sunken');
  });

  it('moves selection and focus with the arrow keys, wraps, and selects with space', async () => {
    const user = userEvent.setup();
    render(<Quiz />);
    await answer(user, 'q2', 'ventura');
    expect(questionHeading()).toHaveTextContent(bankQuestion('q1').prompt);
    const radios = screen.getAllByRole('radio');
    // One tab stop: the first option while nothing is chosen.
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1, -1]);

    // Focus is on the question heading; the next Tab enters the answers.
    await user.tab();
    expect(radios[0]).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    expect(radios[1]).toHaveFocus();
    expect(radios[1]).toHaveAttribute('aria-checked', 'true');
    expect(radios[0]).toHaveAttribute('aria-checked', 'false');
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, 0, -1, -1]);

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(radios[3]).toHaveFocus();
    expect(radios[3]).toHaveAttribute('aria-checked', 'true');

    await user.keyboard('{ArrowDown}');
    expect(radios[0]).toHaveFocus();
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');

    await user.keyboard('{ArrowUp}');
    expect(radios[3]).toHaveFocus();

    await user.keyboard('{ArrowLeft}');
    expect(radios[2]).toHaveAttribute('aria-checked', 'true');

    // Space on a focused option selects it.
    radios[0]?.focus();
    await user.keyboard(' ');
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    expect(radios[2]).toHaveAttribute('aria-checked', 'false');
    expect(questionHeading()).toHaveTextContent(bankQuestion('q1').prompt);
  });

  it('asks where giving should land second, and counts twelve whatever the answers', async () => {
    const user = userEvent.setup();
    render(<Quiz />);

    await answer(user, 'q2', 'oxnard');
    expect(questionHeading()).toHaveTextContent('Where should your giving land?');
    expect(screen.getByText('Question 2 of 12')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    // The new question takes focus so it is announced.
    expect(questionHeading()).toHaveFocus();
    const group = screen.getByRole('radiogroup', { name: bankQuestion('q1').prompt });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual([
      'Near where I live',
      'Across the county',
      'Wherever the need is greatest',
      'Not sure yet',
    ]);

    // Back returns to the city with the choice kept, and Back is disabled there again.
    await user.click(backButton());
    expect(questionHeading()).toHaveTextContent(CITY_PROMPT);
    expect(questionHeading()).toHaveFocus();
    expect(screen.getByRole('combobox', { name: CITY_PROMPT })).toHaveValue('oxnard');
    expect(backButton()).toHaveAttribute('aria-disabled', 'true');
    expect(nextButton()).not.toHaveAttribute('aria-disabled');
    await user.click(nextButton());

    for (const q1 of ['my_city', 'across_county', 'greatest_need', 'not_sure']) {
      await user.click(screen.getByRole('radio', { name: optionLabel('q1', q1) }));
      expect(screen.getByText('Question 2 of 12')).toBeInTheDocument();
    }
    await user.click(nextButton());
    expect(questionHeading()).toHaveTextContent(bankQuestion('q3').prompt);
    expect(screen.getByText('Question 3 of 12')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('posts the answers on the last Next and opens the saved results', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      Response.json({ id: '2ad0e2be-e217-4682-b031-145ac3fa2b41' }, { status: 201 }),
    );
    render(<Quiz />);

    let position = 0;
    for (const [questionId, optionId] of Object.entries(ARTS_ANSWERS)) {
      // "Question n of 12" from the city question to the last.
      position += 1;
      expect(screen.getByText(`Question ${position} of 12`)).toBeInTheDocument();
      if (questionId === 'q12') {
        expect(questionHeading()).toHaveTextContent(bankQuestion('q12').prompt);
        await user.click(screen.getByRole('radio', { name: optionLabel('q12', optionId) }));
        expect(nextButton()).toHaveTextContent('See your matches');
        await user.click(nextButton());
      } else {
        await answer(user, questionId, optionId);
      }
    }

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith('/match/results/2ad0e2be-e217-4682-b031-145ac3fa2b41'),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/match');
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({ answers: ARTS_ANSWERS });
    // Sent in bank order, the city first.
    expect(Object.keys(body.answers)).toEqual(QUESTION_BANK.map((question) => question.id));
  });

  it('sends the city with every answer set, Outside the county too, whatever q1 became', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(
      Response.json({ id: '00000000-0000-4000-8000-000000000001' }, { status: 201 }),
    );
    render(<Quiz />);

    await answer(user, 'q2', 'ojai');
    await answer(user, 'q1', 'my_city');
    // Back twice to the city: change it, then change q1 away from Near where I live.
    await user.click(backButton());
    await user.click(backButton());
    expect(questionHeading()).toHaveTextContent(CITY_PROMPT);
    await answer(user, 'q2', 'outside_county');
    expect(screen.getByRole('radio', { name: 'Near where I live' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await answer(user, 'q1', 'greatest_need');

    const sent = { ...ARTS_ANSWERS, q2: 'outside_county', q1: 'greatest_need' } as Record<
      string,
      string
    >;
    for (const questionId of ['q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q11', 'q12']) {
      await answer(user, questionId, sent[questionId] as string);
    }

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.answers).toEqual(sent);
    expect(body.answers.q2).toBe('outside_county');
  });

  it('shows a pending state, then an alert when the API fails, and lets the donor retry', async () => {
    const user = userEvent.setup();
    let resolve: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((done) => {
          resolve = done;
        }),
    );
    render(<Quiz />);

    for (const [questionId, optionId] of Object.entries(ARTS_ANSWERS)) {
      if (questionId === 'q12') {
        await user.click(screen.getByRole('radio', { name: optionLabel('q12', optionId) }));
        await user.click(nextButton());
      } else {
        await answer(user, questionId, optionId);
      }
    }

    expect(nextButton()).toHaveTextContent('Finding your matches');
    expect(nextButton()).toHaveAttribute('aria-busy', 'true');
    expect(nextButton()).toHaveAttribute('aria-disabled', 'true');
    expect(backButton()).toHaveAttribute('aria-disabled', 'true');

    resolve(Response.json({ error: 'nope' }, { status: 500 }));
    expect(await screen.findByRole('alert')).toHaveTextContent(QUIZ_ERROR_MESSAGES.failed);
    expect(push).not.toHaveBeenCalled();
    expect(nextButton()).toHaveTextContent('See your matches');

    fetchMock.mockResolvedValueOnce(
      Response.json({ id: '00000000-0000-4000-8000-000000000002' }, { status: 201 }),
    );
    await user.click(nextButton());
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith('/match/results/00000000-0000-4000-8000-000000000002'),
    );
  });

  it('says to wait when the API rate limits the quiz', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(Response.json({ error: 'slow down' }, { status: 429 }));
    render(<Quiz />);
    for (const [questionId, optionId] of Object.entries(ARTS_ANSWERS)) {
      if (questionId === 'q12') {
        await user.click(screen.getByRole('radio', { name: optionLabel('q12', optionId) }));
        await user.click(nextButton());
      } else {
        await answer(user, questionId, optionId);
      }
    }
    expect(await screen.findByRole('alert')).toHaveTextContent(QUIZ_ERROR_MESSAGES.rateLimited);
  });
});
