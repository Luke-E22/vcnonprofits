// The gradients (tokens.json, gradient group) must keep every text color that sits on them at
// 4.5:1 or more. axe cannot judge text over a gradient, so this test measures the rendered pixels:
// it hides the text inside each gradient area, screenshots the background, and checks every pixel
// against each text color tokens.json lists for that gradient, in light and in dark, at desktop
// and phone widths.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

interface GradientToken {
  name: string;
  text: string[];
}
const tokens = JSON.parse(
  readFileSync(path.join(__dirname, '..', '..', 'src', 'design', 'tokens.json'), 'utf8'),
) as { gradient: { tokens: GradientToken[] } };
const TEXT_COLORS = new Map(tokens.gradient.tokens.map((t) => [t.name, t.text]));

const MIN_CONTRAST = 4.5;

/** Where each gradient shows: the page and the element that carries its class. */
const AREAS = [
  { gradient: 'gradient-hero', page: '/', selector: '.vcn-gradient-hero' },
  { gradient: 'gradient-band', page: '/', selector: 'footer.vcn-gradient-band' },
  { gradient: 'gradient-wash', page: '/directory', selector: '.vcn-page-header.vcn-gradient-wash' },
  { gradient: 'gradient-wash', page: '/', selector: 'section.vcn-gradient-wash' },
] as const;

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const;

/** The lowest contrast between any pixel of the element's background and each text color. */
async function lowestContrast(page: Page, selector: string, colors: string[]) {
  // The Next.js dev tools badge floats over the page under next dev; keep it out of the pixels.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  const area = page.locator(selector).first();
  await area.scrollIntoViewIfNeeded();
  // Hide the text and everything else inside, so only the gradient is left to measure.
  await area.evaluate((el) => {
    el.querySelectorAll('*').forEach((child) => {
      (child as HTMLElement).style.visibility = 'hidden';
    });
  });
  const png = (await area.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(
    async ({ png, colors }) => {
      const toLinear = (c: number) => {
        const s = c / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const luminance = (r: number, g: number, b: number) =>
        0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
      // Resolve a color token through the browser, which always reports rgb(r, g, b).
      const tokenLuminance = (name: string) => {
        const probe = document.createElement('span');
        probe.style.color = `var(--${name})`;
        document.body.append(probe);
        const rgb =
          getComputedStyle(probe)
            .color.match(/\d+(\.\d+)?/g)
            ?.map(Number) ?? [];
        probe.remove();
        if (rgb.length < 3) throw new Error(`Could not resolve --${name}`);
        return luminance(rgb[0] ?? 0, rgb[1] ?? 0, rgb[2] ?? 0);
      };
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('No 2d context');
      context.drawImage(image, 0, 0);
      // Skip a few pixels at every edge: the band borders (navy-edge, line) are not behind text.
      const inset = 3;
      const width = canvas.width - inset * 2;
      const height = canvas.height - inset * 2;
      const { data } = context.getImageData(inset, inset, width, height);
      let darkest = 1;
      let lightest = 0;
      for (let i = 0; i < data.length; i += 4) {
        const y = luminance(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0);
        if (y < darkest) darkest = y;
        if (y > lightest) lightest = y;
      }
      return colors.map((name) => {
        const text = tokenLuminance(name);
        // The worst pixel is the one closest in luminance to the text.
        const worst = text > lightest ? lightest : text < darkest ? darkest : text;
        const contrast = (Math.max(text, worst) + 0.05) / (Math.min(text, worst) + 0.05);
        return { name, contrast: Math.round(contrast * 100) / 100 };
      });
    },
    { png, colors },
  );
}

for (const scheme of ['light', 'dark'] as const) {
  for (const viewport of VIEWPORTS) {
    test.describe(`${scheme} theme, ${viewport.name}`, () => {
      test.use({
        colorScheme: scheme,
        viewport: { width: viewport.width, height: viewport.height },
      });

      for (const area of AREAS) {
        test(`${area.gradient} on ${area.page} keeps its text at ${MIN_CONTRAST}:1`, async ({
          page,
        }) => {
          await page.goto(area.page);
          const colors = TEXT_COLORS.get(area.gradient) ?? [];
          expect(colors.length, `${area.gradient} lists its text colors`).toBeGreaterThan(0);
          const results = await lowestContrast(page, area.selector, colors);
          console.log(
            `${area.gradient} on ${area.page}, ${scheme}, ${viewport.name}: ` +
              results.map((r) => `${r.name} ${r.contrast}:1`).join(', '),
          );
          for (const result of results) {
            expect(result.contrast, `${result.name} on ${area.gradient}`).toBeGreaterThanOrEqual(
              MIN_CONTRAST,
            );
          }
        });
      }
    });
  }
}
