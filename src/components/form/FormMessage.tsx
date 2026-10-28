import { Notice } from './Notice';

/** The outcome of a submit: an alert Notice for an error, a kelp Notice for success, or nothing. */
export interface FormMessageProps {
  error?: string | null;
  success?: string | null;
}

export function FormMessage({ error, success }: FormMessageProps) {
  if (error) return <Notice tone="alert" title={error} />;
  if (success) return <Notice tone="kelp" title={success} />;
  return null;
}
