import type * as React from 'react';

/** Primary at most once per view. `href` renders an anchor. */
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'quiet';
  size?: 'md' | 'lg';
  /** Trailing arrow or leading check. */
  icon?: 'arrow' | 'check';
  href?: string;
}
export declare function Button(props: ButtonProps): React.ReactElement;

/** Cause areas, cities, status. A Tag with onClick is a filter chip (button, aria-pressed). */
export interface TagProps {
  tone?: 'neutral' | 'pacific' | 'gold' | 'kelp' | 'alert';
  icon?: 'check';
  onClick?: () => void;
  pressed?: boolean;
  children?: React.ReactNode;
}
export declare function Tag(props: TagProps): React.ReactElement;

/** The directory search box. Consumer owns the value. */
export interface SearchFieldProps {
  id?: string;
  label?: string;
  placeholder?: string;
  hint?: string;
  value?: string;
  defaultValue?: string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
}
export declare function SearchField(props: SearchFieldProps): React.ReactElement;

/** One nonprofit in the directory grid. Consumer passes data from the organizations table. */
export interface OrgCardProps {
  name: string;
  city?: string;
  /** e.g. "Revenue $1M to $5M" */
  revenueBand?: string;
  /** Up to three shown. */
  causes?: string[];
  mission?: string;
  verified?: boolean;
  href?: string;
  cta?: string;
}
export declare function OrgCard(props: OrgCardProps): React.ReactElement;

/** One row of the news feed. Row by default; `card` for the home page. */
export interface NewsItemProps {
  source: string;
  date?: string;
  headline: string;
  excerpt?: string;
  href?: string;
  external?: boolean;
  category?: string;
  featured?: boolean;
  card?: boolean;
}
export declare function NewsItem(props: NewsItemProps): React.ReactElement;

/** One answer in the donor match quiz. Wrap a group in role="radiogroup". */
export interface QuizOptionProps {
  label: string;
  description?: string;
  selected?: boolean;
  onSelect?: () => void;
  name?: string;
  value?: string;
}
export declare function QuizOption(props: QuizOptionProps): React.ReactElement;

/** A sourced number. Never ship one without `source`. */
export interface StatProps {
  value: string;
  label: string;
  source?: string;
}
export declare function Stat(props: StatProps): React.ReactElement;

declare global {
  interface Window {
    VCN: {
      Button: typeof Button; Tag: typeof Tag; SearchField: typeof SearchField; OrgCard: typeof OrgCard;
      NewsItem: typeof NewsItem; QuizOption: typeof QuizOption; Stat: typeof Stat;
    };
  }
}
