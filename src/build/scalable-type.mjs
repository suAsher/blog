// The stylesheets state type in pixels, which ignore the font size a reader
// chose in the browser. This converts them at build time: 16px becomes 1rem, so
// the default looks the same and a larger choice enlarges the text. Nothing
// drops below 12px when the choice is smaller than usual.
const SMALLEST = 12;
const PIXELS = /(?<![\w.#-])(\d*\.?\d+)px\b/g;

/** @param {number} size */
const rem = (size) => `${Number((size / 16).toFixed(4))}rem`;

/** @param {string} value */
export function scaleFontSize(value) {
  return value.replace(PIXELS, (_, digits) => {
    const size = Number(digits);
    return size > 0 ? `max(${Math.min(size, SMALLEST)}px, ${rem(size)})` : '0';
  });
}

/** @returns {import('postcss').Plugin} */
export const scalableType = () => ({
  postcssPlugin: 'scalable-type',
  Declaration(declaration) {
    if (!/^font(-size)?$/i.test(declaration.prop) || !declaration.value.includes('px')) return;
    const value = scaleFontSize(declaration.value);
    if (value !== declaration.value && !/max\(\d+px, /.test(declaration.value)) declaration.value = value;
  },
});
