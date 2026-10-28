'use client';

import { Check } from 'lucide-react';

/** One answer in the donor match quiz. Wrap a group in role="radiogroup". */
export interface QuizOptionProps {
  label: string;
  description?: string;
  selected?: boolean;
  onSelect?: () => void;
  name?: string;
  value?: string;
}

export function QuizOption({
  label,
  description,
  selected,
  onSelect,
  name,
  value,
}: QuizOptionProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected ? 'true' : 'false'}
      className="vcn-opt"
      onClick={onSelect}
      name={name}
      value={value}
    >
      <span className="vcn-opt-radio" aria-hidden="true">
        <Check size={14} strokeWidth={2.5} focusable="false" />
      </span>
      <span className="vcn-opt-text">
        <span className="vcn-opt-label">{label}</span>
        {description ? <span className="vcn-opt-desc">{description}</span> : null}
      </span>
    </button>
  );
}
