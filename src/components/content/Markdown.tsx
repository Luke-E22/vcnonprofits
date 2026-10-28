import type { ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cx } from '../ui/shared';

/**
 * Markdown written by members and in policy positions. GitHub flavored, no raw HTML. Headings
 * drop one level so the page keeps its one h1, external links open in a new tab and say so to
 * screen readers, and images are dropped unless the page allows them.
 */
export interface MarkdownProps {
  children: string;
  allowImages?: boolean;
  className?: string;
}

/** An absolute http(s) or protocol-relative address. Paths, hashes and mailto links are not. */
export function isExternalHref(href: string): boolean {
  return /^(?:https?:)?\/\//i.test(href);
}

type WithChildren = { children?: ReactNode };

function Heading1({ children }: WithChildren) {
  return <h2 className="t-heading-2">{children}</h2>;
}
function Heading2({ children }: WithChildren) {
  return <h3 className="t-heading-3">{children}</h3>;
}
function Heading3({ children }: WithChildren) {
  return <h4 className="t-body-strong">{children}</h4>;
}
function Heading4({ children }: WithChildren) {
  return <h5 className="t-body-strong">{children}</h5>;
}
function Heading5({ children }: WithChildren) {
  return <h6 className="t-body-strong">{children}</h6>;
}
function Anchor({ href, children }: WithChildren & { href?: string }) {
  if (href && isExternalHref(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return <a href={href}>{children}</a>;
}

const components: Components = {
  h1: Heading1,
  h2: Heading2,
  h3: Heading3,
  h4: Heading4,
  h5: Heading5,
  h6: Heading5,
  a: Anchor,
};

export function Markdown({ children, allowImages = false, className }: MarkdownProps) {
  return (
    <div className={cx('vcn-prose vcn-markdown', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        skipHtml
        disallowedElements={allowImages ? undefined : ['img']}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
