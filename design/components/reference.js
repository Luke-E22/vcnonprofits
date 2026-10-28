/* @ds-bundle: {"format":4,"namespace":"VCN","components":[{"name":"Button"},{"name":"Tag"},{"name":"SearchField"},{"name":"OrgCard"},{"name":"NewsItem"},{"name":"QuizOption"},{"name":"Stat"}]} */
(function () {
  var R = window.React, h = R.createElement;
  function cx() { return Array.prototype.slice.call(arguments).filter(Boolean).join(' '); }
  function icon(d, extra) {
    return h('svg', Object.assign({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' }, extra || {}), h('path', { d: d }));
  }
  var Icons = {
    check: function () { return icon('M20 6 9 17l-5-5', { strokeWidth: 2.5 }); },
    arrow: function () { return icon('M5 12h14M13 6l6 6-6 6'); },
    search: function () { return icon('M21 21l-4.3-4.3M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14z'); }
  };

  function Button(props) {
    var variant = props.variant || 'primary', size = props.size || 'md', as = props.href ? 'a' : 'button';
    var rest = Object.assign({}, props); delete rest.variant; delete rest.size; delete rest.icon; delete rest.children; delete rest.className;
    if (as === 'button' && !rest.type) rest.type = 'button';
    var kids = [props.children];
    if (props.icon === 'arrow') kids.push(Icons.arrow());
    if (props.icon === 'check') kids.unshift(Icons.check());
    return h(as, Object.assign(rest, { className: cx('vcn-btn', 'vcn-btn-' + variant, size === 'lg' && 'vcn-btn-lg', props.className) }), kids);
  }

  function Tag(props) {
    var tone = props.tone || 'neutral', as = props.onClick ? 'button' : 'span';
    var rest = { className: cx('vcn-tag', tone !== 'neutral' && 'vcn-tag-' + tone, props.className) };
    if (as === 'button') { rest.type = 'button'; rest.onClick = props.onClick; if (props.pressed != null) rest['aria-pressed'] = props.pressed; }
    return h(as, rest, props.icon === 'check' ? Icons.check() : null, props.children);
  }

  function SearchField(props) {
    var id = props.id || 'vcn-search';
    return h('div', { className: 'vcn-field' },
      props.label ? h('label', { className: 'vcn-field-label', htmlFor: id }, props.label) : null,
      h('div', { className: 'vcn-field-wrap' }, Icons.search(),
        h('input', { id: id, className: 'vcn-field-input', type: 'search', placeholder: props.placeholder || 'Search nonprofits', value: props.value, defaultValue: props.defaultValue, onChange: props.onChange, 'aria-describedby': props.hint ? id + '-hint' : undefined })),
      props.hint ? h('div', { className: 'vcn-field-hint', id: id + '-hint' }, props.hint) : null);
  }

  function OrgCard(props) {
    var meta = [props.city, props.revenueBand].filter(Boolean).join(' · ');
    var causes = props.causes || [];
    return h(props.href ? 'a' : 'div', { className: 'vcn-org', href: props.href },
      h('div', { className: 'vcn-org-head' },
        h('div', null, h('h3', { className: 'vcn-org-name' }, props.name), meta ? h('div', { className: 'vcn-org-meta' }, meta) : null),
        props.verified ? h(Tag, { tone: 'kelp', icon: 'check' }, 'Verified') : null),
      props.mission ? h('p', { className: 'vcn-org-mission' }, props.mission) : null,
      causes.length ? h('div', { className: 'vcn-org-tags' }, causes.slice(0, 3).map(function (c) { return h(Tag, { key: c }, c); })) : null,
      props.href ? h('span', { className: 'vcn-org-cta' }, props.cta || 'View profile', Icons.arrow()) : null);
  }

  function NewsItem(props) {
    var cls = cx('vcn-news', props.card && 'vcn-news-card', props.featured && 'vcn-news-featured');
    return h(props.href ? 'a' : 'article', { className: cls, href: props.href, target: props.external ? '_blank' : undefined, rel: props.external ? 'noopener' : undefined },
      h('div', { className: 'vcn-news-source' },
        h('b', null, props.source), props.date ? h('span', null, props.date) : null,
        props.featured ? h(Tag, { tone: 'gold' }, 'Featured') : null,
        props.category ? h(Tag, null, props.category) : null),
      h('h3', { className: 'vcn-news-headline' }, props.headline),
      props.excerpt ? h('p', { className: 'vcn-news-excerpt' }, props.excerpt) : null);
  }

  function QuizOption(props) {
    return h('button', { type: 'button', role: 'radio', 'aria-checked': props.selected ? 'true' : 'false', className: 'vcn-opt', onClick: props.onSelect, name: props.name, value: props.value },
      h('span', { className: 'vcn-opt-radio', 'aria-hidden': 'true' }, Icons.check()),
      h('span', { className: 'vcn-opt-text' },
        h('span', { className: 'vcn-opt-label' }, props.label),
        props.description ? h('span', { className: 'vcn-opt-desc' }, props.description) : null));
  }

  function Stat(props) {
    return h('div', { className: 'vcn-stat' },
      h('div', { className: 'vcn-stat-value' }, props.value),
      h('div', { className: 'vcn-stat-label' }, props.label),
      props.source ? h('div', { className: 'vcn-stat-source' }, props.source) : null);
  }

  var W = window; W.VCN = W.VCN || {};
  Object.assign(W.VCN, { Button: Button, Tag: Tag, SearchField: SearchField, OrgCard: OrgCard, NewsItem: NewsItem, QuizOption: QuizOption, Stat: Stat, Icons: Icons });
})();
