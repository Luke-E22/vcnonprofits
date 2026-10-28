import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { homeAfterSignIn, nextPathOrNull } from '@/app/auth/next-path';
import { PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import { Container, Section } from '@/components/site';
import { getProfile, getUser } from '@/lib/auth/session';
import { isSupabaseConfigured } from '@/lib/supabase/env';

import { LoginForm } from './LoginForm';
import { LOGIN_COPY } from './state';

export const metadata: Metadata = {
  title: LOGIN_COPY.title,
  description: 'Sign in to Ventura County Nonprofits with a link we email you. No password.',
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  // The page that asked for the sign-in, if any. Without one, the person's role decides where
  // the link lands (homeAfterSignIn), so a donor is never sent to a dashboard that turns them away.
  const next = nextPathOrNull(first(params.next));
  const linkFailed = first(params.error) === 'link';
  const configured = isSupabaseConfigured();

  if (configured) {
    const user = await getUser();
    if (user) redirect(next ?? homeAfterSignIn(await getProfile()));
  }

  return (
    <>
      <PageHeader title={LOGIN_COPY.title} lead={LOGIN_COPY.lead} />
      <Section className="pt-0 md:pt-0">
        <Container>
          <div className="vcn-form">
            {!configured ? (
              <Notice tone="pacific" title={LOGIN_COPY.notSetUp}>
                <p>
                  This copy of the site runs without accounts. You can still use the Directory and
                  Donor Match.
                </p>
              </Notice>
            ) : (
              <>
                {linkFailed ? (
                  <Notice tone="alert" title={LOGIN_COPY.linkFailedTitle}>
                    <p>{LOGIN_COPY.linkFailedBody}</p>
                  </Notice>
                ) : null}
                <LoginForm next={next} />
              </>
            )}
          </div>
        </Container>
      </Section>
    </>
  );
}
