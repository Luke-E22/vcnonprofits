import type { Metadata } from 'next';
import { Notice, TextArea, TextField } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminCell, AdminRowHeader, AdminTable } from '@/components/admin/AdminTable';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { MatchSettingsForm } from '@/components/admin/MatchSettingsForm';
import { runMatch, type Answers, type MatchRun } from '@/lib/match';
import { getAdminContext } from '@/lib/admin/guard';
import {
  answersFrom,
  DISTRIBUTION_SAMPLE_SIZE,
  parseAnswersJson,
  scoreDistribution,
} from '@/lib/admin/distribution';
import {
  readAdminSettings,
  readCandidates,
  readQuizResult,
  readRecentResults,
} from '@/lib/admin/match';
import type { SearchParamsRecord } from '@/lib/admin/organizations';
import { param, percent } from '@/lib/admin/rows';
import { toMatchSettings } from '@/lib/admin/settings';
import { saveMatchSettings } from './actions';

export const metadata: Metadata = {
  title: 'Donor Match',
  description:
    'Tune Donor Match, preview the results for a saved answer set and see the score distribution.',
};

function score(value: number): string {
  return value.toFixed(3);
}

type Preview =
  | { kind: 'none' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; run: MatchRun; source: string };

function PreviewResults({ run, source }: { run: MatchRun; source: string }) {
  return (
    <div className="flex flex-col gap-space-4">
      <p className="t-body">
        {source} Scored {run.scoredCount.toLocaleString('en-US')} organizations.
        {run.donor.city ? ` City: ${run.donor.city}.` : ' No city chosen.'}
        {run.donor.countywideBonus > 0
          ? ` Countywide bonus ${run.donor.countywideBonus.toFixed(1)}.`
          : ''}
      </p>
      <AdminTable
        caption="Results as the donor would see them"
        showCaption
        columns={['Place', 'Organization', 'Placement', 'Score', 'Why this matched']}
      >
        {run.results.map((result, index) => (
          <tr key={result.org.id}>
            <AdminCell>{index + 1}</AdminCell>
            <AdminRowHeader>{result.org.name}</AdminRowHeader>
            <AdminCell>{result.featured ? 'Featured' : 'Organic'}</AdminCell>
            <AdminCell>{score(result.score)}</AdminCell>
            <AdminCell>{result.reason}</AdminCell>
          </tr>
        ))}
      </AdminTable>
      {run.more.length > 0 ? (
        <AdminTable
          caption="The next five organic matches"
          showCaption
          columns={['Place', 'Organization', 'Score', 'Why this matched']}
        >
          {run.more.map((entry, index) => (
            <tr key={entry.org.id}>
              <AdminCell>{run.results.length + index + 1}</AdminCell>
              <AdminRowHeader>{entry.org.name}</AdminRowHeader>
              <AdminCell>{score(entry.score)}</AdminCell>
              <AdminCell>{entry.reason}</AdminCell>
            </tr>
          ))}
        </AdminTable>
      ) : null}
    </div>
  );
}

export default async function AdminMatchPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const context = await getAdminContext('/admin/match');
  const heading = (
    <h2 id="match-heading" className="t-heading-1">
      Donor Match
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="match-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const query = await searchParams;
  const quizId = param(query.quiz);
  const answersText = param(query.answers);
  const { admin } = context;
  const [settings, candidates, recent] = await Promise.all([
    readAdminSettings(admin),
    readCandidates(admin),
    readRecentResults(admin),
  ]);
  const matchSettings = toMatchSettings(settings);

  let preview: Preview = { kind: 'none' };
  if (quizId || answersText) {
    try {
      let answers: Answers;
      let source: string;
      if (quizId) {
        const result = await readQuizResult(admin, quizId);
        if (!result) throw new Error('No saved quiz result has that id.');
        answers = answersFrom(result.answers);
        source = `Saved quiz ${result.id}, question bank version ${result.question_bank_version}, re-scored with today's settings.`;
      } else {
        answers = parseAnswersJson(answersText);
        source = 'Pasted answers.';
      }
      preview = { kind: 'ready', run: runMatch(answers, candidates, matchSettings), source };
    } catch (error) {
      preview = { kind: 'error', message: error instanceof Error ? error.message : String(error) };
    }
  }

  const distribution = scoreDistribution(candidates, recent, matchSettings);

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="match-heading" className="flex flex-col gap-space-5">
        {heading}
        <p className="t-body vcn-prose text-ink-muted">
          The settings Donor Match scores and assembles results with. A change applies to the next
          quiz; saved results keep the organizations they showed.
        </p>
        <MatchSettingsForm action={saveMatchSettings} settings={settings} />
      </section>

      <section aria-labelledby="preview-heading" className="flex flex-col gap-space-5">
        <h3 id="preview-heading" className="t-heading-2">
          Preview results
        </h3>
        <p className="t-body vcn-prose text-ink-muted">
          Enter a saved quiz result id, or paste an answer set as JSON, to see the results
          today&apos;s settings would assemble, with every score.
        </p>
        <form method="get" action="/admin/match" aria-label="Preview results" className="vcn-form">
          <TextField
            id="quiz"
            label="Saved quiz result id"
            autoComplete="off"
            defaultValue={quizId}
            hint="The id at the end of a /match/results/ address. Used instead of the answers when both are filled in."
          />
          <TextArea
            id="answers"
            label="Answers as JSON"
            defaultValue={answersText}
            hint='Question ids to option ids for all twelve questions, as the quiz sends them, such as {"q2": "outside_county", "q1": "across_county", "q3": "culture"} and the rest to q12.'
          />
          <div>
            <Button type="submit" variant="secondary">
              Preview results
            </Button>
          </div>
        </form>
        {preview.kind === 'error' ? <Notice tone="alert" title={preview.message} /> : null}
        {preview.kind === 'ready' ? (
          <PreviewResults run={preview.run} source={preview.source} />
        ) : null}
      </section>

      <section aria-labelledby="distribution-heading" className="flex flex-col gap-space-4">
        <h3 id="distribution-heading" className="t-heading-2">
          Score distribution
        </h3>
        <p className="t-body vcn-prose text-ink-muted">
          For each organization with a live Featured placement: how often it was shown as Featured,
          and how often its score, recomputed with today&apos;s settings, reaches the Featured
          minimum of {matchSettings.featured_min_score}.
        </p>
        {distribution.length === 0 ? (
          <p className="t-body">No organization has a live Featured placement.</p>
        ) : recent.length === 0 ? (
          <p className="t-body">No quizzes have been saved yet.</p>
        ) : (
          <AdminTable
            caption="Featured score distribution"
            columns={['Organization', 'Shown as Featured', 'Cleared the threshold']}
          >
            {distribution.map((row) => (
              <tr key={row.id}>
                <AdminRowHeader>{row.name}</AdminRowHeader>
                <AdminCell>
                  {percent(row.shownFeatured, row.sample)} (
                  {row.shownFeatured.toLocaleString('en-US')} of{' '}
                  {row.sample.toLocaleString('en-US')})
                </AdminCell>
                <AdminCell>
                  {percent(row.clearedThreshold, row.sample)} (
                  {row.clearedThreshold.toLocaleString('en-US')} of{' '}
                  {row.sample.toLocaleString('en-US')})
                </AdminCell>
              </tr>
            ))}
          </AdminTable>
        )}
        <p className="t-caption text-ink-muted">
          From the last {DISTRIBUTION_SAMPLE_SIZE} saved quizzes
          {recent.length < DISTRIBUTION_SAMPLE_SIZE
            ? `. ${recent.length.toLocaleString('en-US')} ${recent.length === 1 ? 'quiz is' : 'quizzes are'} saved so far.`
            : '.'}
        </p>
      </section>
    </div>
  );
}
