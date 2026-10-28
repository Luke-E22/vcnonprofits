/** First focusable thing on every page. Hidden above the viewport until it has focus. */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="vcn-btn vcn-btn-primary absolute top-0 left-0 z-50 m-space-2 -translate-y-[150%] focus:translate-y-0"
    >
      Skip to content
    </a>
  );
}
