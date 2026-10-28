# SearchField

The directory's search box: a labelled `type="search"` input with the search icon on the left, `line-strong` border, `pacific` border and `focus-ring` when focused. Consumer owns the value and runs the query (debounce 250ms, min 2 characters). Always give it a visible `label`; the `hint` names the kinds of queries that work and is linked with `aria-describedby`. One per page, full width up to 560px. Put the filter Tags directly beneath it, not inside it.
