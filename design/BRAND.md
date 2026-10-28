Ventura County Nonprofits is the coalition of every nonprofit in Ventura County, California: a lobbying body that speaks for the sector to city councils, the Board of Supervisors and state agencies, a database and directory of the county's nonprofits, a news feed of what those organizations publish, and a quiz that matches donors to the organizations that fit them. This system is for anyone building vcnonprofits.com or VCN materials. It reads as a credible regional institution, not a startup and not a charity gala: navy ink on sand, an editorial serif for headlines, the US government's own web face for everything else.

## Content fundamentals

- **We** is the coalition. **You** is whoever is reading: a nonprofit leader, a donor, a council member. Never "users."
- Confident, plain, civic. Short sentences. No exclamation marks, no emoji, no "amazing", "unlock", "empower", "game-changing", "ecosystem."
- Sentence case everywhere, including buttons and headings. The only uppercase is the `label` style (eyebrows, Tags, the VENTURA COUNTY line of the lockup).
- Every number names its source and date, in `caption` beneath it: "Source: IRS Exempt Organizations Business Master File, September 2026." No number without a source. No rounded-up claims.
- Write "nonprofit," never "non-profit" or "NPO." Write "Ventura County Nonprofits" on first mention and in titles; "VCN" is fine after that in long copy, never in a headline. Name all ten cities the same way: Camarillo, Fillmore, Moorpark, Ojai, Oxnard, Port Hueneme, Santa Paula, Simi Valley, Thousand Oaks, Ventura. "The county" means Ventura County; don't abbreviate it to "VC" in prose.
- The four pillars have fixed names and are always capitalized as products: **Policy Agenda**, **Directory**, **News**, **Donor Match**. Not "our advocacy work," not "the quiz tool."
- Lead with the ask. "Claim your profile" before "why claim your profile." "Sign the letter" before the letter.
- Example copy, in voice: "One voice for 2,000 nonprofits." / "Every nonprofit in the county, in one place." / "Eight questions. Three organizations that fit you." / "The county adopted the indirect cost policy member organizations asked for in March."
- Policy positions state the position, the evidence and the ask in that order, each under a `heading-2`. They are signed by the coalition, never by a person.
- Dates: "Oct 24, 2026" on cards, "October 24, 2026" in running text. Money: "$2.1B", "$49,500", never "49.5K".

## Audiences

Officials read for jobs, dollars, the number of organizations behind a position, and low risk; give them `Stat` blocks with sources and the sign-on count. Donors read for who matches them and where money goes; give them Donor Match first and the Directory second. Nonprofit leaders read for what they get: a verified profile, their news amplified, a seat in the room; speak to them in the second person. Press reads the News feed and the policy positions; keep both quotable.

## Color

- Page ground is `surface` (sand), content sits on `surface-raised` with a `line` border. `surface-sunken` steps a section back: the quiz, the footer, table headers. `sand-deep` is decoration only.
- `ink` for headlines and body, `ink-muted` for metadata. In light, `ink` is the brand navy, so the words and the mark are one color.
- `navy` is the brand fill and the primary action. The home hero and the footer are navy bands with `on-navy` text and `on-navy-muted` secondary text; every navy fill carries a 1px `navy-edge` border. Inside a navy band, buttons invert (see Button) and focus uses `focus-ring-on-navy`.
- `pacific` is the interactive color: links (`link`, underlined in running text), the secondary button, the active filter Tag, the selected QuizOption, the quiz progress bar. `pacific-soft` is the ground behind pacific text.
- `gold` means attention without alarm: Featured, deadlines, Action needed on a claim. `kelp` means confirmed: Verified, success. `alert` means error or destructive, nowhere else. Each status always carries its word or icon; kelp and alert differ in lightness, not only hue.
- Dark theme is the same tokens; never hard-code a hex. Text on a lightened accent in dark is the matching `on-` token, never white.
- Charts use `navy`, `pacific`, `gold`, `kelp` in that order, on `surface-raised`, with a `caption` source line. No gradients anywhere.

## Typography

- `serif` (Newsreader) for headlines, pull quotes and big numerals: `display-xl` (home hero only), `display` (page titles), `heading-1` to `heading-3`, `stat`, `quote`. Weight 600 for headings, 500 for numerals. Newsreader's optical size follows the font size, so headlines gain contrast and small sizes stay sturdy.
- `sans` (Public Sans) for everything else: `lead` once per page under the title, `body` for running text at a maximum of `prose-max`, `body-strong` for emphasis and source names, `body-sm` for metadata, `label` for eyebrows and Tags, `button`, `caption` for sources.
- Nothing below 12px. Below 640px, `display-xl` drops to 40px and `display` to 32px; everything else holds.
- Numbers in tables and Stats use tabular figures (`font-variant-numeric: tabular-nums`).
- Both faces ship as variable fonts in `fonts/`; load only those two files and no Google Fonts request.

## Spacing and layout

- 4px base. Components use `space-1` to `space-6`; pages use `space-6` to `space-10`.
- One container, `container-max` wide, centered, `space-6` gutters below 768px and `space-8` above. Sections are `space-8` tall on mobile and `space-9` on desktop; the hero is `space-10`.
- The directory is a grid of `OrgCard`: `repeat(auto-fill, minmax(card-min, 1fr))` with `space-5` gaps. The news feed is a single column of `NewsItem` rows at `prose-max`. The quiz is one column at 560px, centered, on `surface-sunken`.
- Running text never exceeds `prose-max`.

## Borders, radii, shadows, motion

- Cards rest on a `line` border, not a shadow. `shadow-card` appears on hover of a linked card; `shadow-raised` only on things that float (menus, dialogs, the sticky quiz footer).
- `radius-sm` on inputs, `radius-md` on buttons and cards, `radius-lg` on feature panels and images, `radius-pill` only on Tags and the progress bar. Containers are never pills.
- Meaningful borders (inputs, the unselected radio, the quiz option) use `line-strong`, which meets 3:1 in both themes. Decorative dividers use `line`.
- Motion is 150ms ease-out on color and shadow, nothing else. No parallax, no scroll-triggered animation, no auto-advancing carousels. Honor `prefers-reduced-motion` by removing transitions.

## States

- Hover: a surface step (`surface-sunken` on quiet things, `pacific` on the primary button) or `shadow-card` on cards.
- Focus: a 2px gap in the ground color, then a solid 2px `focus-ring` (or `focus-ring-on-navy` on navy). Never remove it.
- Selected: `pacific-soft` ground with a `pacific` border. Verified: `kelp` Tag with the check. Featured: `gold` Tag and a `gold` top rule. Disabled: 50% opacity, `not-allowed` cursor. Error: `alert` text under the field, `alert` border on the field, the field's label unchanged.

## Logo

The mark is a ring of ten letters, one per incorporated city, set in Newsreader 700 and converted to outlines. Reading clockwise from twelve o'clock, the letters sit in the order the cities sit around the county, Ventura first: V Ventura, O Ojai, S Santa Paula, F Fillmore, M Moorpark, S Simi Valley, T Thousand Oaks, C Camarillo, P Port Hueneme, O Oxnard. The tops of the letters point outward, like a seal. The ring is open in the middle on purpose: the coalition is the circle, not a center.

- Files are in `assets/Logos/`, single ink. Use `vcn-mark` (navy) on `surface` and `surface-raised`; `vcn-mark-reverse` (white) on `navy` or a photograph behind a navy plate. The lockups pair the mark with "VENTURA COUNTY" in `label` style and "Nonprofits" in Newsreader 600: `vcn-lockup-horizontal` in the site header and documents, `vcn-lockup-stacked` on covers and social avatars, `vcn-wordmark` where the ring already appears nearby.
- Clear space on every side equals the height of one ring letter (one-fifth of the mark's height). Minimum size for the full ring is 32px; from 24px down use `vcn-mark-micro`, ten dots on the same ring. `vcn-favicon` is the micro mark in sand on a navy tile; `vcn-app-icon` is the full ring in sand on a navy tile with `radius-lg` corners scaled.
- Never: change the letter order, rotate the ring, set the mark in another typeface, recolor it outside `navy`, `ink`, `on-navy` and `sand`, add a drop shadow, place it on a busy photo without a plate, or stretch a lockup. Don't reconstruct the mark from a font; always use the files.
- The tagline, when one is used under a lockup, is "One voice for every nonprofit in Ventura County." in `body-sm` muted.

## Iconography

Lucide (`lucide-react`), 20px at 1.75 stroke, `currentColor`, with a text label beside it wherever it carries meaning; 16px inside Tags and buttons. Icons are never decoration and never replace a word in navigation. No emoji anywhere, including social posts. The three icons the components need (check, arrow-right, search) are inlined in the bundle so they match Lucide's geometry.

## Imagery

Photographs are of real places and people in Ventura County: the Channel Islands from the harbor, the Santa Clara River valley, a food bank floor, a council chamber. No stock handshakes, no clip art, no AI-generated scenes, no duotones. Images get `radius-lg` and a `caption` credit. The hero never puts text over a photo; it is a navy band with the words in `on-navy`.

## Components

`Button`, `Tag`, `SearchField`, `OrgCard`, `NewsItem`, `QuizOption`, `Stat` live in `components/bundle.js` as `window.VCN` and expect React 18 on the page; `components/bundle.css` styles them with tokens only. The site itself is built in Next.js and Tailwind with the same class names and tokens, so a component here is the reference for its counterpart there, not a dependency. Each component's README says what the consumer provides and the do's and don'ts.

## Accessibility

Every text and ground pair named above holds 4.5:1 in both themes (3:1 for `display` sizes and for `line-strong`, focus rings and icons). Color never carries a state alone. Touch targets are 44px. Heading levels follow document order; every page has one `h1`. Forms have visible labels, errors in text, and hints linked by `aria-describedby`. The quiz is fully keyboard operable as radio groups. Images have alt text that says what is in them, or `alt=""` when decorative.
